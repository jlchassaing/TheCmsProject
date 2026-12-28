import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Valkey from 'ioredis';
import type { Pool } from 'pg';
import {
  buildApp,
  resolveAllowedAdminOrigins,
  type BuildAppOptions,
  type CmsPluginRegistration,
  type ReadinessChecks,
  type RouteExtensionContext,
} from '@cms/api/app';
import { apiEnvSchema, loadApiEnv, toValkeyClientUrl, type ApiEnv } from '@cms/api/config/env';
import {
  checkDatabaseHealth,
  createDatabase,
  type CmsDatabase,
  type DatabaseConnection,
} from '@cms/api/db/client';
import { runMigrations } from '@cms/api/db/migrate';

export {
  apiEnvSchema,
  buildApp,
  checkDatabaseHealth,
  createDatabase,
  loadApiEnv,
  resolveAllowedAdminOrigins,
  toValkeyClientUrl,
  type ApiEnv,
  type BuildAppOptions,
  type CmsDatabase,
  type CmsPluginRegistration,
  type DatabaseConnection,
  type ReadinessChecks,
  type RouteExtensionContext,
};

export * from '@cms/api/errors';
export {
  buildNavigationTree,
  isWithinSiteSubtree,
  signPreviewToken,
  verifyPreviewToken,
  type DeliveryResolveResult,
  type FlatNavigationNodeInput,
  type PreviewTokenPayload,
} from '@cms/api/delivery';

export {
  createDefaultFieldTypeRegistry,
  definePlugin,
  PluginCapabilityError,
  PluginManager,
  seoMetaPlugin,
  webhookRevalidatorPlugin,
  type CmsPlugin,
  type FieldTypeDefinition,
} from './sdk';

export type * from './types';

/**
 * Exécute les migrations SQL embarquées dans `@jlchassaing/cms-backend` sur le pool PostgreSQL cible.
 */
export async function runCmsMigrations(
  pool: Pool,
  customMigrationsDir?: string,
): Promise<string[]> {
  const defaultDir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
  return runMigrations(pool, customMigrationsDir ?? defaultDir);
}

/** Options de haut niveau pour instancier un serveur CMS complet et extensible. */
export interface CreateCmsServerOptions extends Omit<BuildAppOptions, 'db' | 'readinessChecks'> {
  /** Dictionnaire d'environnement (par défaut `process.env`) ou configuration déjà validée. */
  readonly env?: ApiEnv | Record<string, string | undefined>;
  /** Applique automatiquement les migrations SQL embarquées avant le démarrage (`false` par défaut). */
  readonly autoMigrate?: boolean;
}

/**
 * Fabrique clé en main d'un serveur TheCmsProject prêt à être étendu dans un projet hôte
 * (plugins, `FieldTypes`, routes Admin/Delivery personnalisées).
 */
export async function createCmsServer(options: CreateCmsServerOptions = {}) {
  const env =
    options.env && 'DATABASE_URL' in options.env && typeof options.env.API_PORT === 'number'
      ? (options.env as ApiEnv)
      : loadApiEnv((options.env as Record<string, string | undefined> | undefined) ?? process.env);

  const { pool, db } = createDatabase(env.DATABASE_URL);
  if (options.autoMigrate) {
    await runCmsMigrations(pool);
  }

  const valkey = new Valkey(toValkeyClientUrl(env.VALKEY_URL), {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
  });

  const app = await buildApp(env, {
    db,
    ...(options.disableLogging !== undefined ? { disableLogging: options.disableLogging } : {}),
    ...(options.plugins ? { plugins: options.plugins } : {}),
    ...(options.fieldTypes ? { fieldTypes: options.fieldTypes } : {}),
    ...(options.extendAdminApp ? { extendAdminApp: options.extendAdminApp } : {}),
    ...(options.extendDeliveryApp ? { extendDeliveryApp: options.extendDeliveryApp } : {}),
    readinessChecks: {
      checkDatabase: () => checkDatabaseHealth(pool),
      checkValkey: async () => {
        try {
          if (valkey.status === 'wait') {
            await valkey.connect();
          }
          return (await valkey.ping()) === 'PONG';
        } catch {
          return false;
        }
      },
    },
  });

  return {
    env,
    app,
    db,
    pool,
    valkey,
    start: () => app.listen({ host: env.API_HOST, port: env.API_PORT }),
    close: async () => {
      await app.close();
      await Promise.allSettled([pool.end(), valkey.quit()]);
    },
  };
}
