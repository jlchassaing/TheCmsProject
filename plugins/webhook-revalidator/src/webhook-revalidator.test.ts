import { describe, expect, it, vi } from 'vitest';
import { PluginManager } from '@cms/plugin-sdk';
import {
  dispatchSignedRevalidationWebhook,
  signWebhookPayload,
  verifyWebhookSignature,
  webhookRevalidatorPlugin,
} from './index.ts';

const SECRET = 'a'.repeat(40);

describe('SECURITY — @cms/plugin-webhook-revalidator', () => {
  it('signs and verifies HMAC-SHA256 webhook payloads and rejects replay/tampering', () => {
    const now = 1_700_000_000_000;
    const ts = String(now);
    const body = JSON.stringify({ paths: ['/fr/home'] });
    const sig = signWebhookPayload(body, ts, SECRET);

    expect(
      verifyWebhookSignature({
        rawBody: body,
        timestamp: ts,
        signature: sig,
        signingSecret: SECRET,
        nowMs: now,
      }),
    ).toBe(true);

    // Horodatage non numérique ou expiré (> 300s)
    expect(
      verifyWebhookSignature({
        rawBody: body,
        timestamp: 'not-a-num',
        signature: sig,
        signingSecret: SECRET,
        nowMs: now,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        rawBody: body,
        timestamp: ts,
        signature: sig,
        signingSecret: SECRET,
        nowMs: now + 301_000,
      }),
    ).toBe(false);

    // Signature altérée / longueur différente
    expect(
      verifyWebhookSignature({
        rawBody: body,
        timestamp: ts,
        signature: 'sha256=short',
        signingSecret: SECRET,
        nowMs: now,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        rawBody: '{"paths":["/hack"]}',
        timestamp: ts,
        signature: sig,
        signingSecret: SECRET,
        nowMs: now,
      }),
    ).toBe(false);
  });

  it('blocks private SSRF URLs and dispatches signed POST webhooks on public HTTPS URLs', async () => {
    await expect(
      dispatchSignedRevalidationWebhook(
        { endpointUrl: 'http://169.254.169.254/latest/meta-data', signingSecret: SECRET },
        { event: 'content:afterPublish', paths: ['/'] },
      ),
    ).rejects.toThrow(/anti-SSRF/);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue({ ok: true, status: 200 } as Response);
    const res = await dispatchSignedRevalidationWebhook(
      {
        endpointUrl: 'https://site.example.com/api/revalidate',
        signingSecret: SECRET,
        fetchImpl: fetchMock,
      },
      { event: 'content:afterPublish', contentId: 'c1', paths: ['/blog'] },
    );

    expect(res).toEqual({ ok: true, status: 200 });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.redirect).toBe('error');
  });

  it('registers hooks via PluginManager and rejects SSRF config at setup', async () => {
    const manager = new PluginManager();
    await expect(
      manager.register(webhookRevalidatorPlugin, {
        endpointUrl: 'http://127.0.0.1:8080/internal',
        signingSecret: SECRET,
      }),
    ).rejects.toThrow(/anti-SSRF/);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue({ ok: true, status: 200 } as Response);
    await manager.register(webhookRevalidatorPlugin, {
      endpointUrl: 'https://front.example.com/api/revalidate',
      signingSecret: SECRET,
      fetchImpl: fetchMock,
    });

    await manager.emitHook('content:afterPublish', { contentId: 'c1', paths: ['/a'] });
    await manager.emitHook('location:afterMove', { contentId: 'c1', paths: ['/b'] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
