import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { CmsPlugin } from '@cms/plugin-sdk';
import { isSafeWebhookUrl } from '@cms/validation';

/** Configuration validée du plugin `@cms/plugin-webhook-revalidator`. */
export interface WebhookRevalidatorConfig {
  /** URL du endpoint de revalidation Front (ex. `https://site.example/api/revalidate`). */
  readonly endpointUrl: string;
  /** Secret partagé (>= 32 caractères) pour la signature HMAC-SHA256. */
  readonly signingSecret: string;
  /** Autorise `http://` uniquement en environnement de test contrôlé (défaut `false`). */
  readonly allowInsecureHttp?: boolean;
  /** Timeout maximal en millisecondes par appel sortant (défaut `5000`). */
  readonly timeoutMs?: number;
  /** Fonction `fetch` injectable pour les tests unitaires. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Calcule la signature HMAC-SHA256 canonique (`sha256=<hex>`) d'un payload Webhook horodaté.
 *
 * @security Inclut l'horodatage `timestamp` dans le message signé pour empêcher les attaques par rejeu.
 */
export function signWebhookPayload(
  rawBody: string,
  timestamp: string,
  signingSecret: string,
): string {
  const mac = createHmac('sha256', signingSecret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${mac}`;
}

/**
 * Vérifie en temps constant (`timingSafeEqual`) une signature Webhook entrante + fraîcheur de l'horodatage.
 *
 * @security Rejette les requêtes de plus de `maxSkewSeconds` (défaut 300 s) contre le rejeu.
 */
export function verifyWebhookSignature(params: {
  readonly rawBody: string;
  readonly timestamp: string;
  readonly signature: string;
  readonly signingSecret: string;
  readonly maxSkewSeconds?: number;
  readonly nowMs?: number;
}): boolean {
  const tsNum = Number(params.timestamp);
  if (!Number.isFinite(tsNum)) {
    return false;
  }
  const maxSkewMs = (params.maxSkewSeconds ?? 300) * 1000;
  const now = params.nowMs ?? Date.now();
  if (Math.abs(now - tsNum) > maxSkewMs) {
    return false;
  }

  const expected = signWebhookPayload(params.rawBody, params.timestamp, params.signingSecret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(params.signature, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Envoie un événement de revalidation ISR signé HMAC-SHA256 avec protection anti-SSRF stricte.
 *
 * @security Vérifie `isSafeWebhookUrl` avant chaque appel sortant pour bloquer tout accès
 *           aux IP privées, loopback ou endpoints metadata cloud (`169.254.169.254`).
 */
export async function dispatchSignedRevalidationWebhook(
  config: WebhookRevalidatorConfig,
  payload: {
    readonly event: string;
    readonly contentId?: string;
    readonly paths: readonly string[];
  },
): Promise<{ readonly ok: boolean; readonly status: number }> {
  if (!isSafeWebhookUrl(config.endpointUrl, config.allowInsecureHttp ?? false)) {
    throw new Error('URL Webhook bloquée par la protection anti-SSRF.');
  }

  const rawBody = JSON.stringify(payload);
  const timestamp = Date.now().toString();
  const signature = signWebhookPayload(rawBody, timestamp, config.signingSecret);
  const fetchFn = config.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 5_000);
  try {
    const response = await fetchFn(config.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cms-Timestamp': timestamp,
        'X-Cms-Signature': signature,
      },
      body: rawBody,
      signal: controller.signal,
      redirect: 'error', // SECURITY : interdit les redirections 30x vers des IP internes (anti-SSRF)
    });
    return { ok: response.ok, status: response.status };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Plugin de référence **`core.webhook-revalidator`** (`#19`) :
 * déclenche une revalidation ISR signée HMAC-SHA256 et protégée contre le SSRF
 * après chaque publication de contenu ou déplacement de sous-arbre.
 */
export const webhookRevalidatorPlugin: CmsPlugin<WebhookRevalidatorConfig> = {
  manifest: {
    id: 'core.webhook-revalidator',
    name: 'Webhook ISR Revalidator (HMAC + Anti-SSRF)',
    version: '0.1.0',
    cmsVersionRange: '>=0.1.0 <1.0.0',
    capabilities: ['hook:content:afterPublish', 'hook:location:afterMove'],
    configSchema: z
      .object({
        endpointUrl: z.string().min(8).max(2048),
        signingSecret: z.string().min(32),
        allowInsecureHttp: z.boolean().optional(),
        timeoutMs: z.number().int().min(500).max(15_000).optional(),
        fetchImpl: z.unknown().optional(),
      })
      .strict(),
  },
  setup(ctx, config) {
    if (!isSafeWebhookUrl(config.endpointUrl, config.allowInsecureHttp ?? false)) {
      throw new Error('Configuration Webhook rejetée : URL bloquée par la protection anti-SSRF.');
    }

    ctx.registerHook('content:afterPublish', async (event) => {
      await dispatchSignedRevalidationWebhook(config, {
        event: 'content:afterPublish',
        ...(event.contentId ? { contentId: event.contentId } : {}),
        paths: event.paths ?? ['/'],
      });
    });

    ctx.registerHook('location:afterMove', async (event) => {
      await dispatchSignedRevalidationWebhook(config, {
        event: 'location:afterMove',
        ...(event.contentId ? { contentId: event.contentId } : {}),
        paths: event.paths ?? ['/'],
      });
    });
  },
};
