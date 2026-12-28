# Changelog

Toutes les évolutions notables de **TheCmsProject** sont documentées ici (format [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versionnement [SemVer](https://semver.org/)).

## [1.1.0] — 2026-12-28

### Ajouté

- **Assistant interactif d'installation et de sélection de base de données (`cms-setup` / `pnpm setup:install`)** :
  - Nouveau binaire CLI `cms-setup` publié dans `@jlchassaing/cms-backend` (et commande `pnpm setup:install` dans le monorepo).
  - Choix guidé entre **3 profils PostgreSQL 16** : Docker Compose local (avec génération optionnelle de `docker-compose.cms.yml`), PostgreSQL local système, ou PostgreSQL distant/managé avec ajout automatique de `sslmode=require`.
  - Choix du stockage média (`local` ou `s3`/RustFS), génération de secrets aléatoires 256 bits, écriture atomique anti-TOCTOU avec permissions `0600`, et mode non-interactif par flags CLI (`--mode`, `--db`, `--db-url`, `--storage`, `--write-compose`, `--force`, `--yes`).
- **Documentation séparée Intégrateurs npm vs Contributeurs monorepo** :
  - Nouveau guide dédié [`docs/guide/install-packages.md`](./docs/guide/install-packages.md) pour installer `@jlchassaing/cms-backend` et `@jlchassaing/cms-frontend` dans un projet externe.
  - Guide [`docs/guide/installation.md`](./docs/guide/installation.md) recentré sur l'installation développeur/contributeur du monorepo.
  - Badges des principaux outils de la stack et de leurs versions ajoutés dans `README.md`.

### Modifié

- **Migration Redis 7 → Valkey 9 (`valkey/valkey:9-alpine`, licence BSD-3-Clause)** :
  - Remplacement du service Docker `redis` par `valkey` (`cms-valkey`, `valkey-server`, `valkey-cli`, volume `cms_valkey_data`) dans `docker-compose.yml`, `package.json` (`dev:infra`) et `cms-setup`.
  - Validation stricte de `VALKEY_URL` (`valkey://`, `valkeys://`, `redis://`, `rediss://`) avec repli rétrocompatible sur `REDIS_URL`, export du helper `toValkeyClientUrl()` pour `ioredis`, sonde `/ready` exposant `checks.valkey`, et mise à jour de toute la documentation (guides, architecture, sécurité, ADRs).
  - _Note de migration depuis `v1.0.0`_ : `REDIS_URL` reste accepté en repli de `VALKEY_URL` ; les consommateurs qui inspectent `/ready` (`checks.valkey`), `ReadinessChecks.checkValkey` ou la propriété `valkey` retournée par `createCmsServer()` doivent utiliser le nom `valkey`.
- **Mises à jour dépendances & CI** : `ioredis` `6.2.0`, `pino` `10.4.0`, `@eslint/js` `10.0.1`, `actions/checkout` `v7`, `hadolint/hadolint-action` `3.5.0`.

### Corrigé

- Conformité ESLint 10 (`no-useless-assignment` dans `apps/api/src/db/seed.ts` et `preserve-caught-error` dans `packages/cms-backend/src/setup-wizard.ts`).

## [1.0.0] — 2026-12-27

Première version majeure stable de **TheCmsProject**, publiée sur **GitHub Packages** sous forme de deux paquets npm indépendants (`@jlchassaing/cms-backend` et `@jlchassaing/cms-frontend`).

### Ajouté

- **Paquets npm autonomes (`v1.0.0`)** :
  - `@jlchassaing/cms-backend` : serveur Fastify 5 sécurisé (`createCmsServer`, `buildApp`), migrations PostgreSQL embarquées (`runCmsMigrations`), SDK plugins/FieldTypes (`@jlchassaing/cms-backend/sdk`), extensions routes Admin/Delivery (`extendAdminApp`, `extendDeliveryApp`).
  - `@jlchassaing/cms-frontend` : client Delivery & orchestrateur Web BFF (`createDeliveryClient`, `createWebBff`), moteur de thèmes hiérarchiques React (`ThemeRegistry`, `ThemeProvider`, `ContentRenderer`, `SlotRenderer`, `FieldRenderer`, `coreDefaultTheme`, `coreAdminTheme`, `defineTheme`).
- **Modèle Content / Location & Types de contenu** :
  - Arbre multi-placement découplé (`Location` / `Content`), topologie canonique `/1/` (Contenus, Utilisateurs, Médias, Corbeille).
  - 20 `FieldTypes` natifs avec labels i18n (`fr-FR` / `en-US`), CKEditor 5 + validation serveur `parse5`, `nameSchema` avec combinaisons et conditionnels (`<name|short_name>`), édition/suppression protégée des `ContentTypes`.
- **Back-office Admin & Front public BFF** :
  - Navigation latérale rétractable, traduction FR/EN, pictogrammes SVG dark-mode, éditeur de types de contenu en tableau, arborescence RBAC des groupes d'utilisateurs.
  - Front Next.js 16 (Turbopack) en paradigme BFF avec menu horizontal de chemin de fer (`ui.sitemap`).
- **Sécurité & CI/CD** :
  - Argon2id, sessions `HttpOnly`/`SameSite=Strict`, 2FA TOTP, RBAC/ABAC par sous-arbre, utilisateur `Anonyme` sans session (`site:login`), médiathèque sécurisée (`sharp` + RustFS/S3), audit append-only, suite OWASP ASVS.
  - CI GitHub Actions : Prettier, ESLint sécurité, TypeScript strict, Vitest + seuils de couverture V8, `pnpm audit`, CodeQL SAST v4, Dependency Review v5, TruffleHog, Hadolint et scan Trivy (SARIF + gate `HIGH`/`CRITICAL`) sur les 3 images Docker durcies (`api`, `admin`, `web`).
  - Commande locale `pnpm security:docker [api|admin|web]` pour auditer les images Docker avec Hadolint + Trivy.
- **Documentation complète** : guides d'installation (monorepo & paquets npm), d'utilisation, de personnalisation (`docs/guide/customization.md`) et site démo autonome (`theCmsProjectDemo`).
