import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

/** Résultat d'une requête benchmarkée avec son plan `EXPLAIN (ANALYZE, BUFFERS)`. */
export interface BenchmarkQueryResult {
  readonly name: string;
  readonly executionTimeMs: number;
  readonly usesIndexScan: boolean;
  readonly planLines: readonly string[];
}

/**
 * Exécute un benchmark reproductible sur un schéma temporaire isolé (`bench_tree_50k`)
 * peuplé de `nodeCount` (défaut 50 000) `Locations` avec exactement les index de production
 * (`varchar_pattern_ops`, `(parent_id, priority)`, `public_id` UUID).
 *
 * Nettoie intégralement le schéma temporaire dans un bloc `finally`.
 *
 * @param databaseUrl - URL PostgreSQL cible.
 * @param nodeCount - Nombre de nœuds à générer (défaut `50_000`).
 * @returns Métriques d'exécution et plans `EXPLAIN ANALYZE`.
 */
export async function runTree50kBenchmark(
  databaseUrl: string,
  nodeCount = 50_000,
): Promise<{
  readonly nodeCount: number;
  readonly insertDurationMs: number;
  readonly queries: readonly BenchmarkQueryResult[];
}> {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const client = await pool.connect();

  try {
    await client.query('DROP SCHEMA IF EXISTS bench_tree_50k CASCADE');
    await client.query('CREATE SCHEMA bench_tree_50k');
    await client.query(`
      CREATE TABLE bench_tree_50k.locations (
        id BIGINT PRIMARY KEY,
        public_id UUID NOT NULL,
        parent_id BIGINT,
        path_string VARCHAR(1024) NOT NULL,
        depth INTEGER NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        hidden BOOLEAN NOT NULL DEFAULT FALSE,
        invisible BOOLEAN NOT NULL DEFAULT FALSE
      );
      CREATE UNIQUE INDEX uq_bench_locations_public_id ON bench_tree_50k.locations (public_id);
      CREATE INDEX idx_bench_locations_parent_priority ON bench_tree_50k.locations (parent_id, priority);
      CREATE INDEX idx_bench_locations_path_pattern ON bench_tree_50k.locations (path_string varchar_pattern_ops);
    `);

    const t0 = performance.now();
    // Arbre équilibré de 50 000 nœuds : 1 racine -> 50 branches -> 500 sous-dossiers -> ~49 449 feuilles
    await client.query(
      `
      WITH RECURSIVE params AS (SELECT $1::int AS total)
      INSERT INTO bench_tree_50k.locations (id, public_id, parent_id, path_string, depth, priority)
      SELECT
        g AS id,
        gen_random_uuid() AS public_id,
        CASE
          WHEN g = 1 THEN NULL
          WHEN g <= 51 THEN 1
          WHEN g <= 551 THEN 2 + ((g - 52) % 50)
          ELSE 52 + ((g - 552) % 500)
        END AS parent_id,
        CASE
          WHEN g = 1 THEN '/1/'
          WHEN g <= 51 THEN '/1/' || g || '/'
          WHEN g <= 551 THEN '/1/' || (2 + ((g - 52) % 50)) || '/' || g || '/'
          ELSE '/1/' || (2 + (((52 + ((g - 552) % 500)) - 52) % 50)) || '/' || (52 + ((g - 552) % 500)) || '/' || g || '/'
        END AS path_string,
        CASE
          WHEN g = 1 THEN 0
          WHEN g <= 51 THEN 1
          WHEN g <= 551 THEN 2
          ELSE 3
        END AS depth,
        (g % 100) AS priority
      FROM generate_series(1, (SELECT total FROM params)) AS g;
      `,
      [nodeCount],
    );
    await client.query('ANALYZE bench_tree_50k.locations');
    const insertDurationMs = Math.round((performance.now() - t0) * 100) / 100;

    const sampleRes = await client.query<{ public_id: string }>(
      'SELECT public_id FROM bench_tree_50k.locations WHERE id = 25000',
    );
    const samplePublicId = sampleRes.rows[0]?.public_id ?? '';

    const runExplain = async (
      name: string,
      sql: string,
      params: unknown[] = [],
    ): Promise<BenchmarkQueryResult> => {
      const res = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (ANALYZE, BUFFERS) ${sql}`,
        params,
      );
      const planLines = res.rows.map((r) => r['QUERY PLAN']);
      const execLine = planLines.find((l) => l.startsWith('Execution Time:')) ?? '';
      const match = /Execution Time:\s*([0-9.]+)\s*ms/.exec(execLine);
      const executionTimeMs = match ? Number(match[1]) : 0;
      const usesIndexScan = planLines.some(
        (l) =>
          l.includes('Index Scan') ||
          l.includes('Index Only Scan') ||
          l.includes('Bitmap Index Scan'),
      );
      return { name, executionTimeMs, usesIndexScan, planLines };
    };

    const queries = [
      await runExplain(
        'Sous-arbre (varchar_pattern_ops LIKE /1/2/52/%)',
        `SELECT id, public_id, path_string FROM bench_tree_50k.locations WHERE path_string LIKE '/1/2/52/%'`,
      ),
      await runExplain(
        'Enfants directs triés/paginés (parent_id=52 LIMIT 50)',
        `SELECT id, public_id, priority FROM bench_tree_50k.locations WHERE parent_id = 52 ORDER BY priority ASC LIMIT 50`,
      ),
      await runExplain(
        'Fil d’Ariane O(1) (PK ANY ARRAY[1,2,52,25000])',
        `SELECT id, public_id, depth FROM bench_tree_50k.locations WHERE id = ANY($1::bigint[]) ORDER BY depth ASC`,
        [[1, 2, 52, 25000]],
      ),
      await runExplain(
        'Résolution publique UUID (uq_locations_public_id)',
        `SELECT id, path_string, depth FROM bench_tree_50k.locations WHERE public_id = $1::uuid`,
        [samplePublicId],
      ),
    ];

    return { nodeCount, insertDurationMs, queries };
  } finally {
    await client.query('DROP SCHEMA IF EXISTS bench_tree_50k CASCADE').catch(() => undefined);
    client.release();
    await pool.end();
  }
}

/** Exécution CLI directe : `pnpm --filter @cms/api db:benchmark-tree`. */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL est requis pour exécuter le benchmark 50k nœuds.');
    process.exit(1);
  }
  runTree50kBenchmark(databaseUrl, 50_000)
    .then((report) => {
      console.log(
        `Benchmark Arbre ${report.nodeCount} nœuds (insertion + ANALYZE : ${report.insertDurationMs} ms)`,
      );
      for (const q of report.queries) {
        console.log(
          `- ${q.name} => ${q.executionTimeMs} ms (IndexScan=${q.usesIndexScan ? 'OUI' : 'NON'})`,
        );
      }
    })
    .catch((err: unknown) => {
      console.error('Échec benchmark :', err);
      process.exit(1);
    });
}
