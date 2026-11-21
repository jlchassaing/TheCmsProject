import { defineConfig } from 'drizzle-kit';

/**
 * Configuration Drizzle Kit pour l'inspection et la génération des migrations PostgreSQL.
 */
export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://cms_dev:dev@127.0.0.1:5432/cms_dev',
  },
  strict: true,
  verbose: true,
});
