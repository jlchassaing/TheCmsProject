import Valkey from 'ioredis';
import { buildApp } from './app';
import { loadApiEnv, toValkeyClientUrl } from './config/env';
import { checkDatabaseHealth, createDatabase } from './db/client';

/**
 * Point d'entrée exécutable du serveur `@cms/api`.
 *
 * Valide l'environnement en mode `fail-fast`, ouvre le pool PostgreSQL et le client
 * Valkey, monte les routes métier Admin & Delivery, et installe les gestionnaires
 * d'arrêt gracieux (`SIGINT`, `SIGTERM`).
 */
async function main(): Promise<void> {
  const env = loadApiEnv(process.env);
  const { pool, db } = createDatabase(env.DATABASE_URL);
  const valkey = new Valkey(toValkeyClientUrl(env.VALKEY_URL), {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
  });

  const app = await buildApp(env, {
    db,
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

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'Graceful shutdown initiated');
    await app.close();
    await Promise.allSettled([pool.end(), valkey.quit()]);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ host: env.API_HOST, port: env.API_PORT });
}

main().catch((err: unknown) => {
  console.error('Fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
