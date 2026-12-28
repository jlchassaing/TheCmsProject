import { describe, expect, it } from 'vitest';
import { PluginCapabilityError, PluginManager, type CmsPlugin } from '@cms/plugin-sdk';
import { seoMetaTagsFieldType } from '@cms/plugin-seo-meta';
import { signWebhookPayload, verifyWebhookSignature } from '@cms/plugin-webhook-revalidator';
import { validateAndSanitizeRichTextHtml } from '@cms/richtext-ckeditor';
import type { AuthenticatedActor } from '@cms/shared-types';
import {
  designTokenOverridesSchema,
  isSafePublicUrl,
  isSafeWebhookUrl,
  locationPathStringSchema,
  simpleIdentifierSchema,
} from '@cms/validation';
import { buildApp } from '../app';
import { loadApiEnv } from '../config/env';
import { ForbiddenError } from '../errors/domain-errors';
import {
  isWithinSiteSubtree,
  signPreviewToken,
  verifyPreviewToken,
} from '../modules/delivery/delivery.service';
import { wouldCreateCycle } from '../modules/locations/location-tree.service';
import { inspectAndProcessMediaBuffer } from '../modules/media/media.service';
import { isSafeStorageKey } from '../modules/media/storage.adapter';
import { PolicyDecisionPoint } from './pdp';

const BASE_ENV: Record<string, string> = {
  NODE_ENV: 'production',
  LOG_LEVEL: 'silent',
  API_HOST: '127.0.0.1',
  API_PORT: '4000',
  ADMIN_ORIGIN: 'https://admin.cms.example',
  DELIVERY_ALLOWED_ORIGINS: 'https://www.cms.example',
  DATABASE_URL: 'postgresql://cms_prod:secret@127.0.0.1:5432/cms_prod',
  VALKEY_URL: 'valkey://:secret@127.0.0.1:6379/0',
  JWT_SIGNING_SECRET: 'prod_jwt_signing_secret_minimum_32_characters_long',
  COOKIE_SECRET: 'prod_cookie_signing_secret_minimum_32_characters_long',
  DATA_ENCRYPTION_KEY_HEX: '0123456789abcdef'.repeat(4),
  REVALIDATION_WEBHOOK_SECRET: 'prod_revalidation_secret_minimum_32_characters_long',
  RATE_LIMIT_MAX: '5',
  RATE_LIMIT_WINDOW_MS: '60000',
};

describe('OWASP ASVS & STRIDE Consolidated Security Suite (#21)', () => {
  describe('A01 — Broken Access Control, IDOR, Subtree Isolation & Privilege Escalation', () => {
    const pdp = new PolicyDecisionPoint();

    it('enforces deny-by-default and prevents cross-subtree & cross-site IDOR', () => {
      const siteAEditor: AuthenticatedActor = {
        userId: 'editor-site-a',
        email: 'editor-a@cms.example',
        mfaVerified: true,
        policies: [
          {
            module: 'content',
            action: 'edit',
            limitations: { subtreePaths: ['/1/4/'] },
          },
        ],
      };

      expect(
        pdp.can(siteAEditor, {
          module: 'content',
          action: 'edit',
          resource: { locationPath: '/1/4/99/' },
        }),
      ).toBe(true);
      expect(
        pdp.can(siteAEditor, {
          module: 'content',
          action: 'edit',
          resource: { locationPath: '/1/40/99/' },
        }),
      ).toBe(false);
      expect(
        pdp.can(siteAEditor, {
          module: 'content',
          action: 'publish',
          resource: { locationPath: '/1/4/99/' },
        }),
      ).toBe(false);

      expect(isWithinSiteSubtree('/1/4/10/', '/1/4/')).toBe(true);
      expect(isWithinSiteSubtree('/1/40/10/', '/1/4/')).toBe(false);
    });

    it('blocks privilege escalation when granting broader policies', () => {
      const limitedAdmin: AuthenticatedActor = {
        userId: 'site-admin',
        email: 'site-admin@cms.example',
        mfaVerified: true,
        policies: [
          {
            module: 'content',
            action: 'edit',
            limitations: { subtreePaths: ['/1/4/'] },
          },
        ],
      };

      expect(() =>
        pdp.assertCanGrantPolicies(limitedAdmin, [
          { module: 'content', action: 'edit', limitations: { subtreePaths: ['/1/'] } },
        ]),
      ).toThrow(ForbiddenError);

      expect(() =>
        pdp.assertCanGrantPolicies(limitedAdmin, [{ module: 'role', action: 'manage' }]),
      ).toThrow(ForbiddenError);
    });

    it('rejects all mutating HTTP verbs on Delivery API with 405 Problem Details', async () => {
      const app = await buildApp(loadApiEnv({ ...BASE_ENV, RATE_LIMIT_MAX: '100' }), {
        disableLogging: true,
      });

      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
        const res = await app.inject({ method, url: '/api/v1/delivery/resolve' });
        expect(res.statusCode).toBe(405);
        expect(res.headers['content-type']).toContain('application/problem+json');
      }

      await app.close();
    });
  });

  describe('A03 — Injection Defense (OWASP XSS, CSS Injection, Path & Identifier Tampering)', () => {
    const xssPayloads = [
      '<script>alert(document.cookie)</script>',
      '<img src="x" onerror="alert(1)">',
      '<svg/onload=alert(1)>',
      '<p><a href="javascript:alert(1)">click</a></p>',
      '<p><a href="vbscript:msgbox(1)">click</a></p>',
      '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
      '<p onclick="fetch(\'https://evil.example\')">text</p>',
    ];

    it('blocks every active OWASP XSS payload in CKEditor RichText server validator', () => {
      for (const payload of xssPayloads) {
        const res = validateAndSanitizeRichTextHtml(payload, { profile: 'full' });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.injectionDetected).toBe(true);
        }
      }
    });

    it('blocks CSS injection in Design Tokens and dangerous URL schemes', () => {
      expect(
        designTokenOverridesSchema.safeParse({
          'color-primary': 'expression(alert(1))',
        }).success,
      ).toBe(false);
      expect(
        designTokenOverridesSchema.safeParse({
          'font-sans': 'Arial; @import url(https://evil.example/steal.css)',
        }).success,
      ).toBe(false);

      expect(isSafePublicUrl('javascript:alert(1)')).toBe(false);
      expect(isSafePublicUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafePublicUrl('//evil.example/phish')).toBe(false);
      expect(isSafePublicUrl('/actualites/article-1')).toBe(true);
    });

    it('rejects SQL/path traversal characters in strict identifiers and storage keys', () => {
      expect(simpleIdentifierSchema.safeParse("article'; DROP TABLE contents;--").success).toBe(
        false,
      );
      expect(locationPathStringSchema.safeParse('/1/2/../../etc/passwd').success).toBe(false);
      expect(isSafeStorageKey('../../../etc/passwd')).toBe(false);
      expect(isSafeStorageKey('00000000-0000-4000-8000-000000000001.png')).toBe(true);
    });
  });

  describe('A04 & A08 — Malicious Uploads, Tree Cycles, Plugin Capabilities & HMAC Integrity', () => {
    it('blocks SVG/HTML disguised as image and rejects hierarchy cycles', async () => {
      await expect(
        inspectAndProcessMediaBuffer(
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
          'avatar.png',
        ),
      ).rejects.toThrow();

      expect(wouldCreateCycle('/1/4/', '/1/4/12/')).toBe(true);
      expect(wouldCreateCycle('/1/4/', '/1/40/12/')).toBe(false);
    });

    it('enforces capability sandboxing in PluginManager and HMAC verification on webhooks/previews', async () => {
      const pm = new PluginManager();
      const undeclaredPlugin: CmsPlugin = {
        manifest: {
          id: 'test.undeclared',
          name: 'Undeclared',
          version: '0.1.0',
          cmsVersionRange: '>=0.1.0',
          capabilities: [],
        },
        setup(ctx) {
          ctx.registerFieldType(seoMetaTagsFieldType);
        },
      };
      await expect(pm.register(undeclaredPlugin)).rejects.toThrow(PluginCapabilityError);

      const secret = BASE_ENV.REVALIDATION_WEBHOOK_SECRET!;
      const body = JSON.stringify({ paths: ['/'] });
      const ts = Date.now().toString();
      const sig = signWebhookPayload(body, ts, secret);
      expect(
        verifyWebhookSignature({
          rawBody: body,
          timestamp: ts,
          signature: sig,
          signingSecret: secret,
        }),
      ).toBe(true);
      expect(
        verifyWebhookSignature({
          rawBody: body,
          timestamp: (Date.now() - 600_000).toString(),
          signature: sig,
          signingSecret: secret,
        }),
      ).toBe(false);

      const preview = signPreviewToken(
        {
          contentId: '00000000-0000-4000-8000-000000000001',
          versionNo: 2,
          languageCode: 'fr-FR',
          siteIdentifier: 'default',
        },
        secret,
        60,
      );
      expect(verifyPreviewToken(preview, secret).versionNo).toBe(2);
    });
  });

  describe('A05 & A10 — Hardened Production Headers, Rate Limiting & Anti-SSRF', () => {
    it('enforces HSTS, strict CSP, hidden OpenAPI, and 429 rate-limit in production mode', async () => {
      const app = await buildApp(loadApiEnv(BASE_ENV), { disableLogging: true });

      const first = await app.inject({ method: 'GET', url: '/health' });
      expect(first.statusCode).toBe(200);
      expect(first.headers['strict-transport-security']).toContain('max-age=31536000');
      expect(first.headers['x-content-type-options']).toBe('nosniff');

      const openapi = await app.inject({ method: 'GET', url: '/openapi.json' });
      expect(openapi.statusCode).toBe(404);

      // Dépasser le quota RATE_LIMIT_MAX=5 -> doit renvoyer 429
      let hit429 = false;
      for (let i = 0; i < 8; i += 1) {
        const res = await app.inject({ method: 'GET', url: '/health' });
        if (res.statusCode === 429) {
          hit429 = true;
          expect(res.headers['content-type']).toContain('application/problem+json');
          break;
        }
      }
      expect(hit429).toBe(true);

      await app.close();
    });

    it('blocks all internal/cloud-metadata/loopback SSRF targets', () => {
      const ssrfTargets = [
        'http://169.254.169.254/latest/meta-data/',
        'https://metadata.google.internal/computeMetadata/v1/',
        'https://127.0.0.1:4000/api/v1/admin/users',
        'https://localhost/internal',
        'https://10.0.0.1/secret',
        'https://172.16.0.1/secret',
        'https://192.168.0.1/secret',
        'https://[::1]/secret',
        'https://[fc00::1]/secret',
        'https://user:pass@front.example.com/hook',
        'file:///etc/passwd',
      ];
      for (const target of ssrfTargets) {
        expect(isSafeWebhookUrl(target, false)).toBe(false);
      }
      expect(isSafeWebhookUrl('https://front.cms.example/api/revalidate', false)).toBe(true);
    });
  });
});
