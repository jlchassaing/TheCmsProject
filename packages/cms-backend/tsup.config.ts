import { cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      sdk: 'src/sdk.ts',
      types: 'src/types.ts',
    },
    format: ['esm'],
    target: 'node22',
    dts: {
      resolve: [/^@cms\//],
    },
    clean: true,
    splitting: true,
    sourcemap: true,
    noExternal: [/^@cms\//],
    external: [
      'fastify',
      '@fastify/cookie',
      '@fastify/cors',
      '@fastify/helmet',
      '@fastify/multipart',
      '@fastify/rate-limit',
      '@fastify/swagger',
      'fastify-type-provider-zod',
      'drizzle-orm',
      /^drizzle-orm\//,
      'pg',
      'ioredis',
      'jose',
      'pino',
      'sharp',
      '@node-rs/argon2',
      '@aws-sdk/client-s3',
      'file-type',
      'parse5',
      'zod',
    ],
    onSuccess: async () => {
      const srcMigrations = resolve(currentDir, '../../apps/api/src/db/migrations');
      const dstMigrations = resolve(currentDir, 'dist/migrations');
      mkdirSync(dstMigrations, { recursive: true });
      cpSync(srcMigrations, dstMigrations, { recursive: true });
    },
  },
  {
    entry: {
      'cli-setup': 'src/cli-setup.ts',
    },
    format: ['esm'],
    target: 'node22',
    dts: false,
    clean: false,
    splitting: false,
    sourcemap: false,
    banner: {
      js: '#!/usr/bin/env node',
    },
  },
]);
