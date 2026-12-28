import { z } from 'zod';

/**
 * Schéma Zod strict validant la configuration d'environnement de `@cms/api`.
 *
 * @security Applique le principe `fail-fast` : l'API refuse de démarrer si une clé
 *           cryptographique est absente ou trop courte, ou si une origine est invalide.
 */
export const apiEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  ADMIN_ORIGIN: z.string().url(),
  DELIVERY_ALLOWED_ORIGINS: z
    .string()
    .default('')
    .transform((raw) =>
      raw
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    ),
  DATABASE_URL: z.string().url(),
  VALKEY_URL: z
    .string()
    .url()
    .refine(
      (value) => /^(valkeys?|rediss?):\/\//i.test(value),
      'VALKEY_URL doit utiliser le protocole valkey://, valkeys://, redis:// ou rediss://.',
    ),
  // SECURITY : secrets cryptographiques d'entropie minimale (32 caractères / 256 bits)
  JWT_SIGNING_SECRET: z
    .string()
    .min(32, 'JWT_SIGNING_SECRET doit contenir au moins 32 caractères.'),
  COOKIE_SECRET: z.string().min(32, 'COOKIE_SECRET doit contenir au moins 32 caractères.'),
  DATA_ENCRYPTION_KEY_HEX: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      'DATA_ENCRYPTION_KEY_HEX doit contenir exactement 64 caractères hexadécimaux (32 octets AES-256).',
    ),
  REVALIDATION_WEBHOOK_SECRET: z
    .string()
    .min(32, 'REVALIDATION_WEBHOOK_SECRET doit contenir au moins 32 caractères.'),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  // --- Stockage Médiathèque (S3/RustFS ou Local hors webroot) ---
  STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().min(1).default('./storage'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().min(1).default('eu-west-1'),
  S3_BUCKET: z.string().min(1).default('cms-media'),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
});

/** Type inféré de la configuration validée de `@cms/api`. */
export type ApiEnv = z.infer<typeof apiEnvSchema>;

/**
 * Normalise une URL `valkey://` / `valkeys://` vers le schéma attendu par `ioredis` (`redis://` / `rediss://`).
 */
export function toValkeyClientUrl(url: string): string {
  return url.replace(/^valkey(s?):\/\//i, 'redis$1://');
}

/**
 * Charge et valide les variables d'environnement de l'API.
 *
 * Accepte `REDIS_URL` en repli si `VALKEY_URL` n'est pas défini (compatibilité ascendante).
 *
 * @security Ne jamais afficher les valeurs brutes des variables secrètes dans le message d'erreur.
 * @param source - Dictionnaire de variables d'environnement (par défaut `process.env`).
 * @returns La configuration validée et typée.
 * @throws {Error} Si une ou plusieurs variables requises sont invalides ou manquantes.
 */
export function loadApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const normalizedSource =
    source.VALKEY_URL || !source.REDIS_URL ? source : { ...source, VALKEY_URL: source.REDIS_URL };
  const parsed = apiEnvSchema.safeParse(normalizedSource);
  if (!parsed.success) {
    const failedKeys = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Configuration d'environnement invalide (${failedKeys})`);
  }
  return parsed.data;
}
