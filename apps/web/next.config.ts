import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * Configuration Next.js du Front public de référence (`@cms/web`).
 *
 * @security Applique les en-têtes HTTP de sécurité de base et désactive `X-Powered-By`.
 */
const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  serverExternalPackages: ['zod'],
  transpilePackages: [
    '@cms/shared-types',
    '@cms/validation',
    '@cms/theme-engine',
    '@cms/theme-default',
    '@cms/plugin-webhook-revalidator',
  ],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
