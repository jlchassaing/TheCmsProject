import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { uuidSchema } from '@cms/validation';
import type { ApiEnv } from '../config/env';
import type { CmsDatabase } from '../db/client';
import { AuthService } from '../modules/auth/auth.service';
import { DeliveryService } from '../modules/delivery/delivery.service';
import { createStorageAdapter } from '../modules/media/storage.adapter';
import { AuditService } from '../security/audit';
import { PolicyDecisionPoint } from '../security/pdp';

/**
 * Enregistre l'ensemble des routes publiques en lecture seule de la **Delivery API**
 * (`/api/v1/delivery/*`, `#18`).
 *
 * @security
 * - Toutes les routes sont strictement `GET`/`HEAD` (toute autre méthode renvoie `405`).
 * - L'accès public est évalué via l'utilisateur système `Anonyme` sans session (`site:login`
 *   limité à la section `content` par défaut).
 * - Les réponses publiées portent un `ETag` et `Cache-Control: public, max-age=60, stale-while-revalidate=300` ;
 *   la route `/preview` force `Cache-Control: no-store`.
 */
export async function registerDeliveryRoutes(
  rawApp: FastifyInstance,
  deps: { readonly db: CmsDatabase; readonly env: ApiEnv },
): Promise<void> {
  const app = rawApp.withTypeProvider<ZodTypeProvider>();
  const audit = new AuditService(deps.db);
  const pdp = new PolicyDecisionPoint();
  const authService = new AuthService(deps.db, deps.env, audit);
  const storage = createStorageAdapter(deps.env);
  const deliveryService = new DeliveryService(
    deps.db,
    authService,
    pdp,
    storage,
    deps.env.JWT_SIGNING_SECRET,
  );

  app.get(
    '/sites/:identifier/config',
    {
      schema: {
        tags: ['Delivery'],
        summary: 'Retourne la configuration publique et le Design hiérarchique d’un Site',
        params: z.object({ identifier: z.string().min(1).max(64) }),
      },
    },
    async (request, reply) => {
      const config = await deliveryService.getSiteConfig(request.params.identifier);
      reply.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return config;
    },
  );

  app.get(
    '/navigation',
    {
      schema: {
        tags: ['Delivery'],
        summary: 'Retourne le chemin de fer hiérarchique et toutes les routes publiées d’un Site',
        querystring: z.object({
          site: z.string().min(1).max(128).optional(),
          lang: z.string().min(2).max(16).optional(),
          maxDepth: z.coerce.number().int().min(0).max(12).optional(),
        }),
      },
    },
    async (request, reply) => {
      const siteOrHost = request.query.site ?? request.headers.host;
      const nav = await deliveryService.getSiteNavigation({
        ...(siteOrHost ? { siteOrHost } : {}),
        ...(request.query.lang ? { language: request.query.lang } : {}),
        ...(request.query.maxDepth !== undefined ? { maxDepth: request.query.maxDepth } : {}),
      });
      reply.header('ETag', nav.etag);
      reply.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      if (request.headers['if-none-match'] === nav.etag) {
        return reply.status(304).send();
      }
      return nav;
    },
  );

  app.get(
    '/resolve',
    {
      schema: {
        tags: ['Delivery'],
        summary: 'Résout un chemin URL public (contenu publié ou redirection 301)',
        querystring: z.object({
          path: z.string().min(1).max(1024).default('/'),
          site: z.string().min(1).max(128).optional(),
          lang: z.string().min(2).max(16).optional(),
        }),
      },
    },
    async (request, reply) => {
      const siteOrHost = request.query.site ?? request.headers.host;
      const result = await deliveryService.resolveByPath({
        ...(siteOrHost ? { siteOrHost } : {}),
        path: request.query.path,
        ...(request.query.lang ? { language: request.query.lang } : {}),
      });

      if (result.kind === 'content') {
        reply.header('ETag', result.etag);
        reply.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
        if (request.headers['if-none-match'] === result.etag) {
          return reply.status(304).send();
        }
      } else {
        reply.header('Cache-Control', 'public, max-age=300');
      }

      return result;
    },
  );

  app.get(
    '/locations/:publicId',
    {
      schema: {
        tags: ['Delivery'],
        summary: 'Retourne une Location publiée et ses enfants visibles dans le périmètre du Site',
        params: z.object({ publicId: uuidSchema }),
        querystring: z.object({
          site: z.string().min(1).max(128).optional(),
          lang: z.string().min(2).max(16).optional(),
        }),
      },
    },
    async (request, reply) => {
      const siteOrHost = request.query.site ?? request.headers.host;
      const result = await deliveryService.getLocationByPublicId({
        ...(siteOrHost ? { siteOrHost } : {}),
        publicId: request.params.publicId,
        ...(request.query.lang ? { language: request.query.lang } : {}),
      });
      if (result.kind === 'content') {
        reply.header('ETag', result.etag);
        reply.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      }
      return result;
    },
  );

  app.get(
    '/preview',
    {
      schema: {
        tags: ['Delivery'],
        summary: 'Résout un brouillon via un jeton signé HMAC-SHA256 à durée de vie courte',
        querystring: z.object({
          token: z.string().min(20).max(2048),
        }),
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return deliveryService.resolvePreview(request.query.token);
    },
  );

  app.get(
    '/media/:assetId',
    {
      schema: {
        tags: ['Delivery'],
        summary: 'Télécharge un média public (ou variante WebP) avec en-têtes défensifs',
        params: z.object({ assetId: uuidSchema }),
        querystring: z.object({ variant: z.string().max(64).optional() }),
      },
    },
    async (request, reply) => {
      const file = await deliveryService.getPublicMedia(
        request.params.assetId,
        request.query.variant,
      );
      return reply
        .header('Content-Type', file.mimeType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', 'sandbox')
        .header('Cache-Control', 'public, max-age=86400, immutable')
        .header('Content-Disposition', `inline; filename="${file.filename}"`)
        .send(file.buffer);
    },
  );
}
