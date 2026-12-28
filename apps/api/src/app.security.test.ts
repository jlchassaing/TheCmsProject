import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadApiEnv, toValkeyClientUrl, type ApiEnv } from './config/env';
import { ForbiddenError } from './errors/domain-errors';
import { PINO_REDACT_PATHS } from './logger';

/** Jeu de variables d'environnement valides pour les tests unitaires et sécurité. */
const VALID_TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  API_HOST: '127.0.0.1',
  API_PORT: '4000',
  ADMIN_ORIGIN: 'http://localhost:5173',
  DELIVERY_ALLOWED_ORIGINS: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://cms_dev:secret@127.0.0.1:5432/cms_dev',
  VALKEY_URL: 'valkey://:secret@127.0.0.1:6379/0',
  JWT_SIGNING_SECRET: 'a'.repeat(32),
  COOKIE_SECRET: 'b'.repeat(32),
  DATA_ENCRYPTION_KEY_HEX: '0123456789abcdef'.repeat(4),
  REVALIDATION_WEBHOOK_SECRET: 'c'.repeat(32),
};

describe('SECURITY — @cms/api bootstrap, headers, isolation & error handling', () => {
  it('fails fast when cryptographic secrets are missing or too weak', () => {
    expect(() =>
      loadApiEnv({
        ...VALID_TEST_ENV,
        JWT_SIGNING_SECRET: 'too_short',
      }),
    ).toThrow(/JWT_SIGNING_SECRET/);

    expect(() =>
      loadApiEnv({
        ...VALID_TEST_ENV,
        DATA_ENCRYPTION_KEY_HEX: 'not-a-valid-hex-key',
      }),
    ).toThrow(/DATA_ENCRYPTION_KEY_HEX/);
  });

  it('redacts sensitive fields in Pino logger configuration', () => {
    expect(PINO_REDACT_PATHS).toContain('req.headers.authorization');
    expect(PINO_REDACT_PATHS).toContain('req.headers.cookie');
    expect(PINO_REDACT_PATHS).toContain('*.password');
    expect(PINO_REDACT_PATHS).toContain('*.token');
  });

  it('applies strict Helmet security headers and X-Request-Id on responses', async () => {
    const env: ApiEnv = loadApiEnv(VALID_TEST_ENV);
    const app = await buildApp(env, { disableLogging: true });

    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-request-id']).toBeTruthy();

    await app.close();
  });

  it('enforces Cache-Control: no-store on Admin API and read-only (405) on Delivery API', async () => {
    const env: ApiEnv = loadApiEnv(VALID_TEST_ENV);
    const app = await buildApp(env, { disableLogging: true });

    const adminRes = await app.inject({ method: 'GET', url: '/api/v1/admin/status' });
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.headers['cache-control']).toBe('no-store');

    const deliveryGet = await app.inject({ method: 'GET', url: '/api/v1/delivery/status' });
    expect(deliveryGet.statusCode).toBe(200);

    // SECURITY : toute mutation HTTP sur la Delivery API doit être rejetée en 405
    const deliveryPost = await app.inject({ method: 'POST', url: '/api/v1/delivery/status' });
    expect(deliveryPost.statusCode).toBe(405);
    expect(deliveryPost.headers['content-type']).toContain('application/problem+json');

    await app.close();
  });

  it('returns RFC 9457 Problem Details without leaking internal stack traces on 500', async () => {
    const env: ApiEnv = loadApiEnv({ ...VALID_TEST_ENV, NODE_ENV: 'production' });
    const app = await buildApp(env, { disableLogging: true });

    app.get('/__test-boom', async () => {
      throw new Error('SENSITIVE_DB_CONNECTION_STRING_LEAK');
    });
    app.get('/__test-forbidden', async () => {
      throw new ForbiddenError('Sous-arbre non autorisé.');
    });

    const boomRes = await app.inject({ method: 'GET', url: '/__test-boom' });
    expect(boomRes.statusCode).toBe(500);
    expect(boomRes.headers['content-type']).toContain('application/problem+json');
    expect(boomRes.body).not.toContain('SENSITIVE_DB_CONNECTION_STRING_LEAK');

    const forbiddenRes = await app.inject({ method: 'GET', url: '/__test-forbidden' });
    expect(forbiddenRes.statusCode).toBe(403);
    expect(forbiddenRes.json()).toMatchObject({
      status: 403,
      title: 'Forbidden',
      detail: 'Sous-arbre non autorisé.',
    });

    // SECURITY : OpenAPI ne doit pas être exposé publiquement en production
    const openapiProd = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(openapiProd.statusCode).toBe(404);

    await app.close();
  });

  it('normalizes valkey:// and valkeys:// URLs for ioredis and supports legacy REDIS_URL fallback', () => {
    expect(toValkeyClientUrl('valkey://:secret@127.0.0.1:6379/0')).toBe(
      'redis://:secret@127.0.0.1:6379/0',
    );
    expect(toValkeyClientUrl('valkeys://:secret@valkey.example:6380/0')).toBe(
      'rediss://:secret@valkey.example:6380/0',
    );
    const { VALKEY_URL: _ignored, ...withoutValkey } = VALID_TEST_ENV;
    const legacy = loadApiEnv({
      ...withoutValkey,
      REDIS_URL: 'redis://:legacy@127.0.0.1:6379/0',
    });
    expect(legacy.VALKEY_URL).toBe('redis://:legacy@127.0.0.1:6379/0');
    expect(() =>
      loadApiEnv({
        ...VALID_TEST_ENV,
        VALKEY_URL: 'http://127.0.0.1:6379',
      }),
    ).toThrow(/VALKEY_URL/);
  });

  it('reports 503 degraded on /ready when database or valkey check fails', async () => {
    const env: ApiEnv = loadApiEnv(VALID_TEST_ENV);
    const app = await buildApp(env, {
      disableLogging: true,
      readinessChecks: {
        checkDatabase: async () => true,
        checkValkey: async () => false,
      },
    });

    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'degraded',
      checks: { database: true, valkey: false },
    });

    await app.close();
  });

  it('mounts developer extensions via extendAdminApp & extendDeliveryApp while keeping security guards', async () => {
    const env: ApiEnv = loadApiEnv(VALID_TEST_ENV);
    const app = await buildApp(env, {
      disableLogging: true,
      extendAdminApp(adminApp) {
        adminApp.get('/custom-extension', async () => ({ extended: 'admin' }));
      },
      extendDeliveryApp(deliveryApp) {
        deliveryApp.get('/custom-feed', async () => ({ extended: 'delivery' }));
      },
    });

    const adminRes = await app.inject({ method: 'GET', url: '/api/v1/admin/custom-extension' });
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.headers['cache-control']).toBe('no-store');
    expect(adminRes.json()).toEqual({ extended: 'admin' });

    const deliveryGet = await app.inject({ method: 'GET', url: '/api/v1/delivery/custom-feed' });
    expect(deliveryGet.statusCode).toBe(200);
    expect(deliveryGet.json()).toEqual({ extended: 'delivery' });

    // SECURITY : les extensions Delivery restent strictement en lecture seule (405 sur POST)
    const deliveryPost = await app.inject({ method: 'POST', url: '/api/v1/delivery/custom-feed' });
    expect(deliveryPost.statusCode).toBe(405);

    await app.close();
  });
});
