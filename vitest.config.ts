import { defineConfig } from 'vitest/config';

/**
 * Configuration Vitest racine du monorepo TheCmsProject.
 * Exécute les tests unitaires, d'intégration et les suites `*.security.test.ts`.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'plugins/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.next/**'],
  },
});
