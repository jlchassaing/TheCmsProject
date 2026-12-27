# Changelog

Toutes les évolutions notables de **TheCmsProject** sont documentées ici (format [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versionnement [SemVer](https://semver.org/)).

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
