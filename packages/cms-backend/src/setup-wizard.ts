import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as defaultInput, stdout as defaultOutput } from 'node:process';

export type DatabasePreset = 'docker' | 'local' | 'managed';
export type StoragePreset = 'local' | 's3';
export type InstallMode = 'packages' | 'monorepo';

export interface SetupConfigInput {
  readonly mode: InstallMode;
  readonly dbPreset: DatabasePreset;
  readonly dbHost?: string;
  readonly dbPort?: number;
  readonly dbUser?: string;
  readonly dbPassword?: string;
  readonly dbName?: string;
  readonly databaseUrl?: string;
  readonly requireSsl?: boolean;
  readonly storage: StoragePreset;
  readonly valkeyUrl?: string;
  readonly adminOrigin?: string;
  readonly deliveryOrigins?: string;
  readonly apiPort?: number;
  readonly seedAdminEmail?: string;
}

export interface GeneratedSetupEnv {
  readonly envContent: string;
  readonly envMap: Readonly<Record<string, string>>;
  readonly databaseUrl: string;
  readonly nextSteps: readonly string[];
}

export function generateHexSecret(bytes = 32): string {
  return randomBytes(bytes).toString('hex');
}

/**
 * Construit et valide une URL PostgreSQL (`postgresql://...`) selon le profil choisi.
 * Force `sslmode=require` pour les bases managées/distantes si non précisé.
 */
export function buildDatabaseUrl(input: SetupConfigInput): {
  readonly url: string;
  readonly user: string;
  readonly password: string;
  readonly database: string;
} {
  if (input.databaseUrl && input.databaseUrl.trim().length > 0) {
    let parsed: URL;
    try {
      parsed = new URL(input.databaseUrl.trim());
    } catch {
      throw new Error('DATABASE_URL invalide : format URL PostgreSQL attendu.');
    }
    if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
      throw new Error(
        `Protocole non supporté (${parsed.protocol}) : TheCmsProject utilise PostgreSQL (postgresql://).`,
      );
    }
    if ((input.dbPreset === 'managed' || input.requireSsl) && !parsed.searchParams.has('sslmode')) {
      parsed.searchParams.set('sslmode', 'require');
    }
    return {
      url: parsed.toString(),
      user: decodeURIComponent(parsed.username || 'cms_user'),
      password: decodeURIComponent(parsed.password || ''),
      database: parsed.pathname.replace(/^\//, '') || 'cms',
    };
  }

  const host = (input.dbHost ?? '127.0.0.1').trim();
  const port = input.dbPort ?? 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Port PostgreSQL invalide : ${String(port)}`);
  }
  const user = (input.dbUser ?? 'cms_dev').trim();
  const password = input.dbPassword?.trim() || generateHexSecret(16);
  const database = (input.dbName ?? 'cms_dev').trim();
  if (!host || !user || !database) {
    throw new Error('Hôte, utilisateur et nom de base PostgreSQL sont obligatoires.');
  }

  const sslSuffix = input.dbPreset === 'managed' || input.requireSsl ? '?sslmode=require' : '';
  const url = `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(database)}${sslSuffix}`;
  return { url, user, password, database };
}

/** Génère le contenu complet d'un fichier `.env` conforme au schéma strict `apiEnvSchema`. */
export function buildEnvFileContent(input: SetupConfigInput): GeneratedSetupEnv {
  const db = buildDatabaseUrl(input);
  const valkeyPassword = generateHexSecret(16);
  const valkeyUrl = input.valkeyUrl?.trim() || `valkey://:${valkeyPassword}@127.0.0.1:6379/0`;
  const s3Secret = generateHexSecret(16);
  const jwtSecret = generateHexSecret(32);
  const cookieSecret = generateHexSecret(32);
  const encryptionKeyHex = generateHexSecret(32);
  const webhookSecret = generateHexSecret(32);
  const seedPassword = `Admin-${generateHexSecret(8)}!`;

  const apiPort = input.apiPort ?? 4000;
  const adminOrigin = input.adminOrigin ?? 'http://127.0.0.1:5173';
  const deliveryOrigins = input.deliveryOrigins ?? 'http://127.0.0.1:3000';
  const seedEmail = input.seedAdminEmail ?? 'admin@cms.local';

  const envMap: Record<string, string> = {
    NODE_ENV: 'development',
    LOG_LEVEL: 'info',
    API_HOST: '127.0.0.1',
    API_PORT: String(apiPort),
    ADMIN_ORIGIN: adminOrigin,
    DELIVERY_ALLOWED_ORIGINS: deliveryOrigins,
    POSTGRES_USER: db.user,
    POSTGRES_PASSWORD: db.password,
    POSTGRES_DB: db.database,
    DATABASE_URL: db.url,
    VALKEY_PASSWORD: valkeyPassword,
    VALKEY_URL: valkeyUrl,
    STORAGE_PROVIDER: input.storage,
    LOCAL_STORAGE_DIR: './storage',
    ...(input.storage === 's3'
      ? {
          RUSTFS_ACCESS_KEY: 'cms_s3_admin',
          RUSTFS_SECRET_KEY: s3Secret,
          S3_ENDPOINT: 'http://127.0.0.1:9000',
          S3_REGION: 'eu-west-1',
          S3_BUCKET: 'cms-media',
          S3_ACCESS_KEY_ID: 'cms_s3_admin',
          S3_SECRET_ACCESS_KEY: s3Secret,
        }
      : {}),
    JWT_SIGNING_SECRET: jwtSecret,
    COOKIE_SECRET: cookieSecret,
    DATA_ENCRYPTION_KEY_HEX: encryptionKeyHex,
    REVALIDATION_WEBHOOK_SECRET: webhookSecret,
    RATE_LIMIT_MAX: '120',
    RATE_LIMIT_WINDOW_MS: '60000',
    SEED_ADMIN_EMAIL: seedEmail,
    SEED_ADMIN_PASSWORD: seedPassword,
    VITE_API_BASE_URL: `http://127.0.0.1:${apiPort}`,
    NEXT_PUBLIC_SITE_NAME: 'TheCmsProject',
    CMS_API_URL: `http://127.0.0.1:${apiPort}`,
    CMS_DELIVERY_API_URL: `http://127.0.0.1:${apiPort}/api/v1/delivery`,
  };

  const lines = [
    '# =============================================================================',
    `# TheCmsProject — .env généré (mode: ${input.mode}, db: ${input.dbPreset}, storage: ${input.storage})`,
    '# Ne jamais committer ce fichier dans Git.',
    '# =============================================================================',
    '',
    ...Object.entries(envMap).map(([key, value]) => `${key}=${value}`),
    '',
  ];

  const nextSteps: string[] = [];
  if (input.dbPreset === 'docker') {
    nextSteps.push(
      input.mode === 'monorepo'
        ? 'pnpm dev:infra'
        : 'docker compose -f docker-compose.cms.yml up -d',
    );
  }
  if (input.mode === 'monorepo') {
    nextSteps.push(
      'set -a && source .env && set +a',
      'pnpm --filter @cms/api db:migrate && pnpm --filter @cms/api db:seed',
      'pnpm dev:api   # puis pnpm dev:admin et pnpm dev:web',
    );
  } else {
    nextSteps.push(
      'set -a && source .env && set +a',
      'Démarrez votre serveur via createCmsServer({ autoMigrate: true }) depuis @jlchassaing/cms-backend',
    );
  }

  return {
    envContent: lines.join('\n'),
    envMap,
    databaseUrl: db.url,
    nextSteps,
  };
}

/** Génère un fichier `docker-compose.cms.yml` autonome (PostgreSQL 16 + Valkey 9 [+ RustFS]). */
export function buildStandaloneComposeFile(storage: StoragePreset): string {
  const rustfsBlock =
    storage === 's3'
      ? `
  rustfs:
    image: rustfs/rustfs:latest
    restart: unless-stopped
    environment:
      RUSTFS_ACCESS_KEY: \${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: \${RUSTFS_SECRET_KEY}
    ports:
      - '127.0.0.1:9000:9000'
      - '127.0.0.1:9001:9001'
    volumes:
      - cms_rustfs_data:/data
`
      : '';

  return `services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: \${POSTGRES_USER}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
      POSTGRES_DB: \${POSTGRES_DB}
    ports:
      - '127.0.0.1:5432:5432'
    volumes:
      - cms_pg_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U \${POSTGRES_USER} -d \${POSTGRES_DB}']
      interval: 5s
      timeout: 5s
      retries: 10

  valkey:
    image: valkey/valkey:9-alpine
    restart: unless-stopped
    command: ['valkey-server', '--requirepass', '\${VALKEY_PASSWORD}']
    ports:
      - '127.0.0.1:6379:6379'
    healthcheck:
      test: ['CMD', 'valkey-cli', '-a', '\${VALKEY_PASSWORD}', 'ping']
      interval: 5s
      timeout: 5s
      retries: 10
${rustfsBlock}
volumes:
  cms_pg_data:
${storage === 's3' ? '  cms_rustfs_data:\n' : ''}`;
}

export interface ParsedCliArgs {
  readonly help: boolean;
  readonly nonInteractive: boolean;
  readonly force: boolean;
  readonly writeCompose: boolean;
  readonly outPath: string;
  readonly mode?: InstallMode;
  readonly dbPreset?: DatabasePreset;
  readonly databaseUrl?: string;
  readonly storage?: StoragePreset;
}

export function parseSetupArgs(argv: readonly string[]): ParsedCliArgs {
  let help = false;
  let force = false;
  let writeCompose = false;
  let outPath = '.env';
  let mode: InstallMode | undefined;
  let dbPreset: DatabasePreset | undefined;
  let databaseUrl: string | undefined;
  let storage: StoragePreset | undefined;

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--force' || arg === '-f') force = true;
    else if (arg === '--write-compose') writeCompose = true;
    else if (arg.startsWith('--out=')) outPath = arg.slice('--out='.length);
    else if (arg.startsWith('--mode=')) {
      const val = arg.slice('--mode='.length);
      if (val !== 'packages' && val !== 'monorepo') {
        throw new Error(`--mode invalide : "${val}" (attendu : packages | monorepo)`);
      }
      mode = val;
    } else if (arg.startsWith('--db=')) {
      const val = arg.slice('--db='.length);
      if (val !== 'docker' && val !== 'local' && val !== 'managed') {
        throw new Error(`--db invalide : "${val}" (attendu : docker | local | managed)`);
      }
      dbPreset = val;
    } else if (arg.startsWith('--db-url=')) {
      databaseUrl = arg.slice('--db-url='.length);
    } else if (arg.startsWith('--storage=')) {
      const val = arg.slice('--storage='.length);
      if (val !== 'local' && val !== 's3') {
        throw new Error(`--storage invalide : "${val}" (attendu : local | s3)`);
      }
      storage = val;
    }
  }

  return {
    help,
    nonInteractive: dbPreset !== undefined,
    force,
    writeCompose,
    outPath,
    ...(mode ? { mode } : {}),
    ...(dbPreset ? { dbPreset } : {}),
    ...(databaseUrl ? { databaseUrl } : {}),
    ...(storage ? { storage } : {}),
  };
}

export async function runSetupWizard(
  argv: readonly string[] = process.argv.slice(2),
  cwd: string = process.cwd(),
): Promise<void> {
  const args = parseSetupArgs(argv);

  if (args.help) {
    console.log(`TheCmsProject — Assistant d'installation et de sélection de base de données

Usage :
  pnpm setup:install                  (mode interactif — monorepo)
  pnpm exec cms-setup                 (mode interactif — projet npm)
  cms-setup --db=docker|local|managed [--db-url=postgresql://...] [--storage=local|s3]
            [--mode=packages|monorepo] [--out=.env] [--write-compose] [--force]`);
    return;
  }

  const targetEnvPath = resolve(cwd, args.outPath);
  const isMonorepo = existsSync(resolve(cwd, 'apps/api/package.json'));

  let mode: InstallMode = args.mode ?? (isMonorepo ? 'monorepo' : 'packages');
  let dbPreset: DatabasePreset = args.dbPreset ?? 'docker';
  let databaseUrl = args.databaseUrl;
  let dbHost: string | undefined;
  let dbPort: number | undefined;
  let dbUser: string | undefined;
  let dbPassword: string | undefined;
  let dbName: string | undefined;
  let storage: StoragePreset = args.storage ?? (isMonorepo ? 's3' : 'local');
  let writeCompose = args.writeCompose;

  let allowOverwrite = args.force;
  if (!args.nonInteractive) {
    const rl = createInterface({ input: defaultInput, output: defaultOutput });
    try {
      console.log('\n=== Assistant d’installation TheCmsProject ===\n');

      if (existsSync(targetEnvPath) && !allowOverwrite) {
        const overwrite = (
          await rl.question(`Le fichier ${args.outPath} existe déjà. L'écraser ? (o/N) : `)
        )
          .trim()
          .toLowerCase();
        if (overwrite !== 'o' && overwrite !== 'y' && overwrite !== 'oui') {
          console.log('Installation annulée — fichier .env conservé.');
          return;
        }
        allowOverwrite = true;
      }

      if (!args.mode) {
        console.log('Type d’installation :');
        console.log('  1) Projet applicatif via paquets npm (@jlchassaing/cms-backend / frontend)');
        console.log('  2) Développement contributeur (monorepo TheCmsProject)');
        const modeChoice = (await rl.question(`Choix [${isMonorepo ? '2' : '1'}] : `)).trim();
        mode = modeChoice === '2' || (!modeChoice && isMonorepo) ? 'monorepo' : 'packages';
      }

      console.log('\nBase de données PostgreSQL :');
      console.log('  1) PostgreSQL 16 local via Docker Compose (recommandé en développement)');
      console.log('  2) PostgreSQL local déjà installé sur la machine (système)');
      console.log('  3) PostgreSQL distant / managé avec TLS (Neon, Supabase, RDS, Scaleway…)');
      const dbChoice = (await rl.question('Choix [1] : ')).trim();
      dbPreset = dbChoice === '2' ? 'local' : dbChoice === '3' ? 'managed' : 'docker';

      if (dbPreset === 'local') {
        dbHost = (await rl.question('Hôte PostgreSQL [127.0.0.1] : ')).trim() || '127.0.0.1';
        dbPort = Number((await rl.question('Port PostgreSQL [5432] : ')).trim() || '5432');
        dbUser = (await rl.question('Utilisateur PostgreSQL [cms_dev] : ')).trim() || 'cms_dev';
        dbPassword = (await rl.question('Mot de passe PostgreSQL : ')).trim();
        dbName = (await rl.question('Nom de la base [cms_dev] : ')).trim() || 'cms_dev';
      } else if (dbPreset === 'managed') {
        databaseUrl = (
          await rl.question('URL PostgreSQL (ex. postgresql://user:pass@host:5432/db) : ')
        ).trim();
      } else if (mode === 'packages' && !existsSync(resolve(cwd, 'docker-compose.cms.yml'))) {
        const composeAns = (
          await rl.question('Générer docker-compose.cms.yml (PostgreSQL 16 + Valkey 9) ? (O/n) : ')
        )
          .trim()
          .toLowerCase();
        writeCompose = composeAns !== 'n' && composeAns !== 'non';
      }

      if (!args.storage) {
        console.log('\nStockage des médias :');
        console.log('  1) Local hors webroot (./storage — idéal pour démarrer vite)');
        console.log('  2) S3 / RustFS (recommandé en production ou stack Docker complète)');
        const storageChoice = (
          await rl.question(`Choix [${storage === 's3' ? '2' : '1'}] : `)
        ).trim();
        storage = storageChoice === '2' || (!storageChoice && storage === 's3') ? 's3' : 'local';
      }
    } finally {
      rl.close();
    }
  }

  const generated = buildEnvFileContent({
    mode,
    dbPreset,
    storage,
    ...(databaseUrl ? { databaseUrl } : {}),
    ...(dbHost ? { dbHost } : {}),
    ...(dbPort !== undefined ? { dbPort } : {}),
    ...(dbUser ? { dbUser } : {}),
    ...(dbPassword ? { dbPassword } : {}),
    ...(dbName ? { dbName } : {}),
  });

  // SECURITY : écriture atomique ('wx' empêche tout TOCTOU) + permissions 0600
  try {
    writeFileSync(targetEnvPath, generated.envContent, {
      encoding: 'utf8',
      mode: 0o600,
      flag: allowOverwrite ? 'w' : 'wx',
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw new Error(
        `Le fichier ${args.outPath} existe déjà. Utilisez --force pour autoriser l'écrasement.`,
        { cause: err },
      );
    }
    throw err;
  }
  console.log(`\n✓ Configuration générée : ${targetEnvPath} (chmod 600)`);

  if (writeCompose && dbPreset === 'docker') {
    const composePath = resolve(cwd, 'docker-compose.cms.yml');
    writeFileSync(composePath, buildStandaloneComposeFile(storage), { encoding: 'utf8' });
    console.log(`✓ Infrastructure Docker générée : ${composePath}`);
  }

  console.log('\nProchaines étapes :');
  for (const step of generated.nextSteps) {
    console.log(`  ${step}`);
  }
}
