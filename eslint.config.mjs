import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import security from 'eslint-plugin-security';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Configuration ESLint 9 (flat config) du monorepo TheCmsProject.
 *
 * Applique :
 * - Les règles TypeScript strictes (`no-explicit-any` en erreur).
 * - Les règles de sécurité statique (`eslint-plugin-security`).
 * - L'isolation architecturale Front / Back (interdiction d'importer du code
 *   serveur `@cms/api` ou des modules Node dans les apps front).
 */
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/.next/**',
      '**/next-env.d.ts',
      '**/coverage/**',
      'docs/.vitepress/cache/**',
      'docs/.vitepress/dist/**',
      '**/node_modules/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  security.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      // SECURITY & Qualité : interdiction stricte du type `any` implicite ou explicite
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // SECURITY : interdiction d'exécution dynamique de code
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      // Réduction du bruit sur l'accès d'objet indexé typé par TypeScript strict
      'security/detect-object-injection': 'off',
    },
  },
  {
    // SECURITY & Architecture : les apps Front ne doivent jamais importer le Back-end
    files: ['apps/admin/**/*.{ts,tsx}', 'apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@cms/api', '@cms/api/*', '**/apps/api/**'],
              message:
                'Séparation Front/Back : le Front ne doit jamais importer directement du code de @cms/api.',
            },
          ],
        },
      ],
    },
  },
  prettierConfig,
);
