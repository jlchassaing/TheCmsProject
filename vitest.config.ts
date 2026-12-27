import { defineConfig } from 'vitest/config';

/**
 * Configuration Vitest racine du monorepo TheCmsProject.
 * Exécute les tests unitaires, d'intégration et les suites `*.security.test.ts`,
 * avec mesure de couverture V8 sur les packages cœur, plugins et services métier.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'packages/**/*.test.{ts,tsx}',
      'apps/**/*.test.{ts,tsx}',
      'plugins/**/*.test.{ts,tsx}',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.next/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      include: [
        'packages/field-types/src/**/*.ts',
        'packages/plugin-sdk/src/**/*.ts',
        'packages/richtext-ckeditor/src/**/*.ts',
        'packages/theme-engine/src/**/*.{ts,tsx}',
        'packages/validation/src/**/*.ts',
        'packages/cms-frontend/src/**/*.ts',
        'plugins/*/src/**/*.ts',
        'apps/api/src/config/**/*.ts',
        'apps/api/src/errors/**/*.ts',
        'apps/api/src/security/**/*.ts',
        'apps/api/src/modules/content-types/**/*.ts',
      ],
      exclude: ['**/*.test.{ts,tsx}', '**/types.ts', '**/index.ts', '**/CkEditorField.tsx'],
      thresholds: {
        lines: 85,
        statements: 85,
        functions: 85,
        branches: 70,
      },
    },
  },
});
