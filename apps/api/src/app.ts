import { randomUUID } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifySwagger from '@fastify/swagger';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { CmsPlugin, FieldTypeDefinition } from '@cms/plugin-sdk';
import type { ProblemDetails } from '@cms/shared-types';
import type { ApiEnv } from './config/env';
import type { CmsDatabase } from './db/client';
import { DomainError } from './errors/domain-errors';
import { createLoggerOptions } from './logger';
import { registerAdminRoutes } from './routes/admin.routes';
import { registerDeliveryRoutes } from './routes/delivery.routes';

/**
 * Sondes de disponibilité injectables pour l'endpoint `/ready` (facilite les tests unitaires).
 */
export interface ReadinessChecks {
  /** Vérifie la connectivité PostgreSQL. */
  readonly checkDatabase: () => Promise<boolean>;
  /** Vérifie la connectivité Valkey. */
  readonly checkValkey: () => Promise<boolean>;
}

/** Déclaration d'un plugin CMS avec sa configuration optionnelle à enregistrer au démarrage. */
export interface CmsPluginRegistration<TConfig = Record<string, unknown>> {
  readonly plugin: CmsPlugin<TConfig>;
  readonly config?: TConfig;
}

/** Contexte transmis aux hooks d'extension de routes Admin ou Delivery. */
export interface RouteExtensionContext {
  readonly env: ApiEnv;
  readonly db?: CmsDatabase;
}

/** Options facultatives de construction et d'extension de l'application Fastify. */
export interface BuildAppOptions {
  /** Instance Drizzle PostgreSQL (si fournie, monte toutes les routes métier Admin). */
  readonly db?: CmsDatabase;
  /** Sondes personnalisées de readiness (par défaut retourne `true` si non injectées). */
  readonly readinessChecks?: ReadinessChecks;
  /** Désactive les logs pendant les tests automatisés si `true`. */
  readonly disableLogging?: boolean;
  /** Plugins CMS additionnels enregistrés via `PluginManager` avec contrôle des capacités. */
  readonly plugins?: readonly CmsPluginRegistration[];
  /** `FieldTypes` personnalisés enregistrés en complément des 20 types cœur. */
  readonly fieldTypes?: readonly FieldTypeDefinition[];
  /** Hook développeur permettant de monter des routes Admin personnalisées sous `/api/v1/admin/*`. */
  readonly extendAdminApp?: (
    adminApp: FastifyInstance,
    ctx: RouteExtensionContext,
  ) => Promise<void> | void;
  /** Hook développeur permettant de monter des routes publiques lecture seule sous `/api/v1/delivery/*`. */
  readonly extendDeliveryApp?: (
    deliveryApp: FastifyInstance,
    ctx: RouteExtensionContext,
  ) => Promise<void> | void;
}

/**
 * Construit la liste stricte des origines autorisées pour l'Admin API.
 * En production : exclusivement `env.ADMIN_ORIGIN`.
 * En développement : accepte l'équivalent loopback `localhost` <-> `127.0.0.1` sur le même port.
 */
export function resolveAllowedAdminOrigins(env: ApiEnv): string[] {
  const origins = [env.ADMIN_ORIGIN];
  if (env.NODE_ENV === 'development') {
    const parsed = new URL(env.ADMIN_ORIGIN);
    if (parsed.hostname === '127.0.0.1') {
      origins.push(`${parsed.protocol}//localhost${parsed.port ? `:${parsed.port}` : ''}`);
    } else if (parsed.hostname === 'localhost') {
      origins.push(`${parsed.protocol}//127.0.0.1${parsed.port ? `:${parsed.port}` : ''}`);
    }
  }
  return origins;
}

/**
 * Construit et configure l'instance Fastify cœur de `@cms/api`.
 *
 * Met en place :
 * - Validation Zod stricte et sérialisation typée (`fastify-type-provider-zod`).
 * - En-têtes de sécurité (`@fastify/helmet` avec CSP stricte `default-src 'none'`).
 * - Rate-limiting global et gestion sécurisée des cookies signés.
 * - Gestionnaire d'erreurs centralisé RFC 9457 sans fuite de stack traces en production.
 * - Séparation par encapsulation Fastify des surfaces `/api/v1/admin/*` et `/api/v1/delivery/*`.
 * - Génération automatique de la spécification OpenAPI 3.1.
 *
 * @security Respecte les invariants de `docs/05-security.md` et `docs/adr/0003-security-architecture.md`.
 * @param env - Configuration d'environnement préalablement validée par `loadApiEnv()`.
 * @param options - Options facultatives (sondes `/ready`, logging).
 * @returns Instance Fastify prête à démarrer (`listen`) ou à tester (`inject`).
 */
export async function buildApp(
  env: ApiEnv,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.disableLogging ? false : createLoggerOptions(env),
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      if (typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incoming)) {
        return incoming;
      }
      return randomUUID();
    },
    trustProxy: env.NODE_ENV === 'production',
    // SECURITY : borne la taille des payloads JSON par défaut (1 MiB) contre les DoS
    bodyLimit: 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Propager l'identifiant de corrélation sur chaque réponse HTTP
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-Id', request.id);
    return payload;
  });

  // SECURITY : garde-fou global garantissant que la Delivery API reste strictement
  // en lecture seule (`GET`/`HEAD`/`OPTIONS`), même avant la résolution du routeur.
  app.addHook('onRequest', async (request, reply) => {
    const pathname = request.url.split('?')[0] ?? '';
    const isDeliveryPath =
      pathname === '/api/v1/delivery' || pathname.startsWith('/api/v1/delivery/');
    if (
      isDeliveryPath &&
      request.method !== 'GET' &&
      request.method !== 'HEAD' &&
      request.method !== 'OPTIONS'
    ) {
      const problem: ProblemDetails = {
        type: 'https://cms.local/errors/method-not-allowed',
        title: 'Method Not Allowed',
        status: 405,
        detail: 'La Delivery API est strictement en lecture seule.',
        instance: request.id,
      };
      return reply.status(405).type('application/problem+json').send(problem);
    }
    return undefined;
  });

  // SECURITY : en-têtes HTTP défensifs stricts adaptés à une API JSON pure
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts:
      env.NODE_ENV === 'production'
        ? { maxAge: 31536000, includeSubDomains: true, preload: false }
        : false,
  });

  await app.register(fastifyCookie, {
    secret: env.COOKIE_SECRET,
  });

  await app.register(fastifyRateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
  });

  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'TheCmsProject Core API',
        description:
          'API Headless modulaire séparant strictement Admin Management API et Public Delivery API.',
        version: '0.1.0',
      },
    },
    transform: jsonSchemaTransform,
  });

  // Gestionnaire d'erreurs centralisé au format RFC 9457 (Problem Details)
  app.setErrorHandler((error: FastifyError | DomainError | Error, request, reply) => {
    if (error instanceof DomainError) {
      const problem = error.toProblemDetails(request.id);
      return reply.status(error.statusCode).type('application/problem+json').send(problem);
    }

    // Erreurs de validation Fastify / Zod
    if ('validation' in error && Array.isArray(error.validation)) {
      const problem: ProblemDetails = {
        type: 'https://cms.local/errors/validation-failed',
        title: 'Validation Failed',
        status: 400,
        detail: 'La requête ne respecte pas le schéma attendu.',
        instance: request.id,
      };
      return reply.status(400).type('application/problem+json').send(problem);
    }

    // Rate-limit ou erreurs HTTP Fastify explicites (4xx)
    const statusCode =
      'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;

    if (statusCode >= 400 && statusCode < 500) {
      const problem: ProblemDetails = {
        type: 'https://cms.local/errors/client-error',
        title: 'Client Error',
        status: statusCode,
        detail: error.message,
        instance: request.id,
      };
      return reply.status(statusCode).type('application/problem+json').send(problem);
    }

    // SECURITY : journaliser l'erreur interne côté serveur sans jamais la divulguer au client
    request.log.error({ err: error }, 'Unhandled internal server error');
    const problem: ProblemDetails = {
      type: 'https://cms.local/errors/internal-server-error',
      title: 'Internal Server Error',
      status: 500,
      detail: 'Une erreur interne est survenue.',
      instance: request.id,
    };
    return reply.status(500).type('application/problem+json').send(problem);
  });

  // --- Sondes d'exploitation (Liveness & Readiness) ---
  app.get(
    '/health',
    {
      schema: {
        tags: ['Operations'],
        summary: 'Sonde liveness de processus',
        response: {
          200: z.object({
            status: z.literal('ok'),
            service: z.literal('@cms/api'),
            timestamp: z.string(),
          }),
        },
      },
    },
    async () => ({
      status: 'ok' as const,
      service: '@cms/api' as const,
      timestamp: new Date().toISOString(),
    }),
  );

  const readinessChecks: ReadinessChecks = options.readinessChecks ?? {
    checkDatabase: async () => true,
    checkValkey: async () => true,
  };

  app.get(
    '/ready',
    {
      schema: {
        tags: ['Operations'],
        summary: 'Sonde readiness vérifiant PostgreSQL et Valkey',
        response: {
          200: z.object({
            status: z.literal('ready'),
            checks: z.object({ database: z.boolean(), valkey: z.boolean() }),
          }),
          503: z.object({
            status: z.literal('degraded'),
            checks: z.object({ database: z.boolean(), valkey: z.boolean() }),
          }),
        },
      },
    },
    async (_request, reply) => {
      const [database, valkey] = await Promise.all([
        readinessChecks.checkDatabase().catch(() => false),
        readinessChecks.checkValkey().catch(() => false),
      ]);
      if (database && valkey) {
        return reply.status(200).send({ status: 'ready', checks: { database, valkey } });
      }
      return reply.status(503).send({ status: 'degraded', checks: { database, valkey } });
    },
  );

  // Spécification OpenAPI exposée uniquement hors production (ou derrière protection)
  if (env.NODE_ENV !== 'production') {
    app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());
  }

  // --- Surface 1 : Admin Management API (/api/v1/admin/*) ---
  await app.register(
    async function adminApiScope(adminApp) {
      // SECURITY : CORS strict limité à l'origine explicite du Back-office Admin
      await adminApp.register(fastifyCors, {
        origin: resolveAllowedAdminOrigins(env),
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      });

      // SECURITY : interdiction absolue de mise en cache des réponses Admin
      adminApp.addHook('onSend', async (_request, reply, payload) => {
        reply.header('Cache-Control', 'no-store');
        return payload;
      });

      adminApp.withTypeProvider<ZodTypeProvider>().get(
        '/status',
        {
          schema: {
            tags: ['Admin'],
            summary: 'Statut du contexte Admin Management API',
            response: {
              200: z.object({
                surface: z.literal('admin'),
                version: z.literal('v1'),
              }),
            },
          },
        },
        async () => ({ surface: 'admin' as const, version: 'v1' as const }),
      );

      if (options.db) {
        await registerAdminRoutes(adminApp, {
          db: options.db,
          env,
          ...(options.plugins ? { plugins: options.plugins } : {}),
          ...(options.fieldTypes ? { extraFieldTypes: options.fieldTypes } : {}),
        });
      }

      if (options.extendAdminApp) {
        await options.extendAdminApp(adminApp, {
          env,
          ...(options.db ? { db: options.db } : {}),
        });
      }
    },
    { prefix: '/api/v1/admin' },
  );

  // --- Surface 2 : Public Delivery API (/api/v1/delivery/*) ---
  await app.register(
    async function deliveryApiScope(deliveryApp) {
      // SECURITY : Delivery API strictement en lecture seule (`GET` / `HEAD`)
      await deliveryApp.register(fastifyCors, {
        origin: env.DELIVERY_ALLOWED_ORIGINS.length > 0 ? env.DELIVERY_ALLOWED_ORIGINS : false,
        credentials: false,
        methods: ['GET', 'HEAD'],
      });

      deliveryApp.addHook('onRequest', async (request, reply) => {
        if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
          const problem: ProblemDetails = {
            type: 'https://cms.local/errors/method-not-allowed',
            title: 'Method Not Allowed',
            status: 405,
            detail: 'La Delivery API est strictement en lecture seule.',
            instance: request.id,
          };
          return reply.status(405).type('application/problem+json').send(problem);
        }
        return undefined;
      });

      deliveryApp.withTypeProvider<ZodTypeProvider>().get(
        '/status',
        {
          schema: {
            tags: ['Delivery'],
            summary: 'Statut du contexte Public Delivery API',
            response: {
              200: z.object({
                surface: z.literal('delivery'),
                version: z.literal('v1'),
              }),
            },
          },
        },
        async () => ({ surface: 'delivery' as const, version: 'v1' as const }),
      );

      if (options.db) {
        await registerDeliveryRoutes(deliveryApp, { db: options.db, env });
      }

      if (options.extendDeliveryApp) {
        await options.extendDeliveryApp(deliveryApp, {
          env,
          ...(options.db ? { db: options.db } : {}),
        });
      }
    },
    { prefix: '/api/v1/delivery' },
  );

  return app;
}
