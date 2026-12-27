import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { createDatabase } from './client';

/**
 * Applique de manière idempotente et transactionnelle toutes les migrations SQL
 * présentes dans `src/db/migrations/`, en enregistrant leur état dans `schema_migrations`.
 *
 * @param pool - Pool PostgreSQL cible.
 * @returns Liste des noms de fichiers de migrations nouvellement appliquées.
 */
export async function runMigrations(pool: Pool, customMigrationsDir?: string): Promise<string[]> {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = customMigrationsDir ?? join(currentDir, 'migrations');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRes = await pool.query<{ filename: string }>(
    'SELECT filename FROM schema_migrations ORDER BY filename ASC',
  );
  const applied = new Set(appliedRes.rows.map((row) => row.filename));

  // eslint-disable-next-line security/detect-non-literal-fs-filename -- migrationsDir provient de la configuration serveur interne, jamais d'une entrée utilisateur
  const files = (await readdir(migrationsDir))
    // SECURITY : n'exécuter que des fichiers SQL conformes au nommage strict de migration
    .filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file))
    .sort((a, b) => a.localeCompare(b));

  const newlyApplied: string[] = [];

  for (const filename of files) {
    if (applied.has(filename)) {
      continue;
    }

    // eslint-disable-next-line security/detect-non-literal-fs-filename -- filename strictement filtré par regex /^\d{4}_[a-z0-9_]+\.sql$/
    const sqlContent = await readFile(join(migrationsDir, filename), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sqlContent);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      await client.query('COMMIT');
      newlyApplied.push(filename);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return newlyApplied;
}

/** Exécution CLI directe : `pnpm --filter @cms/api db:migrate`. */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL est requis pour exécuter les migrations.');
    process.exit(1);
  }
  const { pool } = createDatabase(databaseUrl);
  runMigrations(pool)
    .then((applied) => {
      console.log(
        applied.length > 0
          ? `Migrations appliquées : ${applied.join(', ')}`
          : 'Base de données déjà à jour.',
      );
      return pool.end();
    })
    .catch(async (error: unknown) => {
      console.error('Échec des migrations :', error);
      await pool.end();
      process.exit(1);
    });
}
