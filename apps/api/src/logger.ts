import type { LoggerOptions } from 'pino';
import type { ApiEnv } from './config/env';

/**
 * Chemins de champs obligatoirement masqués dans les logs Pino.
 *
 * @security Prévient toute fuite accidentelle d'en-têtes d'authentification,
 *           de cookies de session, de mots de passe ou de jetons dans les journaux.
 */
export const PINO_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  '*.accessToken',
  '*.secret',
  '*.mfaSecret',
];

/**
 * Construit les options de logger Pino sécurisées pour Fastify.
 *
 * @param env - Configuration validée de l'API.
 * @returns Options Pino avec redaction stricte des champs sensibles.
 */
export function createLoggerOptions(env: ApiEnv): LoggerOptions {
  return {
    level: env.LOG_LEVEL,
    redact: {
      paths: [...PINO_REDACT_PATHS],
      censor: '[REDACTED]',
    },
  };
}
