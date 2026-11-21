import { buildApp } from './app';
import { loadApiEnv } from './config/env';

/**
 * Point d'entrée exécutable du serveur `@cms/api`.
 *
 * Valide l'environnement en mode `fail-fast`, démarre le serveur HTTP Fastify
 * et installe les gestionnaires d'arrêt gracieux (`SIGINT`, `SIGTERM`).
 */
async function main(): Promise<void> {
  const env = loadApiEnv(process.env);
  const app = await buildApp(env);

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'Graceful shutdown initiated');
    await app.close();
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
