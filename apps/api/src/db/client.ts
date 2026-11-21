import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema/index';

/** Type typé de l'instance Drizzle PostgreSQL incluant l'ensemble du schéma CMS. */
export type CmsDatabase = NodePgDatabase<typeof schema>;

/** Conteneur regroupant le `Pool` PostgreSQL et l'instance Drizzle associée. */
export interface DatabaseConnection {
  readonly pool: Pool;
  readonly db: CmsDatabase;
}

/**
 * Crée un pool de connexions PostgreSQL et l'instance Drizzle correspondante.
 *
 * @param databaseUrl - Chaîne de connexion PostgreSQL validée par Zod.
 * @returns Objet contenant le pool natif et le client Drizzle typé.
 */
export function createDatabase(databaseUrl: string): DatabaseConnection {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = drizzle(pool, { schema });
  return { pool, db };
}

/**
 * Exécute une sonde légère (`SELECT 1`) vérifiant la disponibilité PostgreSQL.
 *
 * @param pool - Pool PostgreSQL à tester.
 * @returns `true` si la base répond correctement, `false` sinon.
 */
export async function checkDatabaseHealth(pool: Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
