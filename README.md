# TheCmsProject

[![CI & Security Checks](https://github.com/jlchassaing/TheCmsProject/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jlchassaing/TheCmsProject/actions/workflows/ci.yml)
[![CodeQL SAST & Code Quality](https://github.com/jlchassaing/TheCmsProject/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/jlchassaing/TheCmsProject/actions/workflows/codeql.yml)
[![Security & Supply-Chain Checks](https://github.com/jlchassaing/TheCmsProject/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/jlchassaing/TheCmsProject/actions/workflows/security.yml)
[![Validate Documentation Build](https://github.com/jlchassaing/TheCmsProject/actions/workflows/docs.yml/badge.svg?branch=main)](https://github.com/jlchassaing/TheCmsProject/actions/workflows/docs.yml)

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-12.31.0-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Fastify](https://img.shields.io/badge/Fastify-5.12.10-000000?logo=fastify&logoColor=white)](https://fastify.dev/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-0.45.4-C5F74F?logo=drizzle&logoColor=black)](https://orm.drizzle.team/)
[![Zod](https://img.shields.io/badge/Zod-4.6.7-3E67B1?logo=zod&logoColor=white)](https://zod.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Valkey](https://img.shields.io/badge/Valkey-9-4B55D1?logo=valkey&logoColor=white)](https://valkey.io/)
[![React](https://img.shields.io/badge/React-19.3.1-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Next.js](https://img.shields.io/badge/Next.js-16.5.3-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![Vite](https://img.shields.io/badge/Vite-8.4.6-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![CKEditor 5](https://img.shields.io/badge/CKEditor_5-49.3.2-0287D0)](https://ckeditor.com/)
[![Vitest](https://img.shields.io/badge/Vitest-5.1.2-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![ESLint](https://img.shields.io/badge/ESLint-9.39.5-4B32C3?logo=eslint&logoColor=white)](https://eslint.org/)
[![Prettier](https://img.shields.io/badge/Prettier-3.10.3-F7B93E?logo=prettier&logoColor=black)](https://prettier.io/)
[![VitePress](https://img.shields.io/badge/VitePress-1.6.4-5C73E7?logo=vitepress&logoColor=white)](https://vitepress.dev/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)

Un **CMS Headless modulaire en TypeScript**, conçu avec une **séparation stricte Front / Back**, la **sécurité en priorité (Security by Design)**, et un modèle de données en **arbre de nœuds découplé (`Content` / `Location`)**.

> **Statut du projet** : **v1.0 complète (Jalons M0 à M5 terminés et validés)** — Monorepo strict, PostgreSQL/Drizzle + topologie canonique 1/2/3/4, Auth Argon2id/2FA + utilisateur `Anonyme` sans session (`site:login`), RBAC/ABAC par sous-arbre & groupes, Audit append-only, 20 `FieldTypes` + CKEditor 5 + `parse5`, Moteur hiérarchique de Thèmes (`@cms/theme-engine`, `core.default`, `core.admin`, `acme.corporate`), Versioning/Diff/i18n/301, Médiathèque sécurisée (`sharp` + RustFS/S3/Local), Workflow éditorial, Multi-sites & Public Delivery API, Plugin SDK (`seo-meta`, `webhook-revalidator` HMAC/anti-SSRF), Front public Next.js (`[[...slug]]` SSR/ISR/Preview), suite de tests **OWASP ASVS**, benchmark **50 000 nœuds (< 0,1 ms)** et guide de déploiement production ([docs/10-deployment-hardening.md](docs/10-deployment-hardening.md)).

---

## Deux modes d'installation

1. **Utiliser TheCmsProject dans votre propre projet (paquets npm)** → [docs/guide/install-packages.md](./docs/guide/install-packages.md)
   - Installez séparément `@jlchassaing/cms-backend` et/ou `@jlchassaing/cms-frontend`, puis lancez `pnpm exec cms-setup` pour sélectionner votre base de données PostgreSQL.
2. **Développer / contribuer sur le monorepo complet** → [docs/guide/installation.md](./docs/guide/installation.md)

### Démarrage rapide contributeurs (Monorepo)

#### Prérequis

- **Node.js >= 22**, **pnpm >= 12.10** et **Docker + Docker Compose**

#### 1. Configuration (assistant BDD), infrastructure Docker et base de données

```bash
pnpm install
pnpm setup:install # Assistant interactif : sélection BDD (Docker / local / managée TLS) + secrets .env
pnpm dev:infra     # Démarre PostgreSQL 16, Valkey 9 et RustFS (stockage S3 local) sur 127.0.0.1

# Charger .env puis exécuter les migrations SQL et le seed idempotent (racine /1/, Sites, Médias, Super Admin)
set -a && source .env && set +a
pnpm --filter @cms/api db:migrate
pnpm --filter @cms/api db:seed
```

> Pour lancer l'ensemble de la stack (infra + API + Admin + Web) en conteneurs non-root :
>
> ```bash
> docker compose --profile full up -d --build
> ```

### 2. Lancer les applications en développement

```bash
pnpm dev:api     # API Core Fastify sur http://127.0.0.1:4000 (OpenAPI: /openapi.json)
pnpm dev:admin   # Back-office React (Vite) sur http://127.0.0.1:5173
pnpm dev:web     # Front public Next.js sur http://127.0.0.1:3000
```

### 3. Vérifications qualité, sécurité et tests

```bash
pnpm typecheck      # TypeScript strict sur tous les workspaces
pnpm lint           # ESLint + règles sécurité + séparation Front/Back
pnpm test:coverage  # Tests unitaires + couverture V8
pnpm test:security  # Suite sécurité OWASP ASVS (*.security.test.ts)
pnpm security:docker # Audit Hadolint + Trivy des images Docker (api/admin/web)
pnpm build          # Build de production API, Admin et Web
pnpm pkg:build && pnpm pkg:pack # Compile et génère les paquets npm v1.0.0 (.tgz)
```

---

## Principes fondateurs

- **Arbre de nœuds `Location` vs `Content`** : une `Location` représente un nœud dans l'arborescence ; un `Content` (typé, versionné, multi-langue) peut être rattaché à **une ou plusieurs `Locations`** (multi-placement sans duplication, `mainLocation` canonique, redirections 301 automatiques).
- **Séparation stricte Front / Back** :
  - **Back-end Core (`apps/api`)** : API Headless Fastify 5 + TypeScript + Drizzle ORM + PostgreSQL + Valkey, divisée en **Admin Management API** (`/api/v1/admin/*`) et **Public Delivery API** (`/api/v1/delivery/*`).
  - **Back-office Admin (`apps/admin`)** : SPA React + Vite (explorateur d'arbre, éditeur dynamique, médiathèque, workflow, RBAC, journal d'audit).
  - **Front public de référence (`apps/web`)** : Next.js App Router (SSR/ISR, multi-sites, multi-langue, prévisualisation sécurisée).
- **Modularité native** : les `FieldTypes`, hooks métier, routes et extensions UI reposent sur un `@cms/plugin-sdk` unifié à capacités déclaratives.
- **Sécurité par conception** : Argon2id, sessions par cookies `HttpOnly`/`SameSite=Strict` avec rotation et détection de vol, 2FA TOTP, moteur d'autorisation RBAC/ABAC par sous-arbre, sanitization serveur, médiathèque sécurisée (magic bytes + ré-encodage `sharp`), journal d'audit append-only, protection CSRF/XSS/SSRF/IDOR.
- **Code commenté et documenté** : TSDoc obligatoire sur toute API publique, ADRs pour chaque décision structurante, OpenAPI 3.1 généré depuis Zod.

---

## Documentation (Portail VitePress & Cloudflare Pages)

La documentation complète (VitePress) est prête pour un déploiement **100 % gratuit sur Cloudflare Pages** (même avec un dépôt GitHub privé) : `pnpm docs:build` → `docs/.vitepress/dist` (`NODE_VERSION=22`, en-têtes sécurité inclus via `docs/public/_headers`), et vérifiée en CI par [`.github/workflows/docs.yml`](./.github/workflows/docs.yml). En local : `pnpm docs:dev`.

### Guides d'installation, de prise en main et d'utilisation

| Guide                                                                          | Contenu                                                                                                                            |
| :----------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| [Installation via paquets npm](./docs/guide/install-packages.md)               | Installer `@jlchassaing/cms-backend` / `@jlchassaing/cms-frontend` dans un projet externe + assistant BDD `cms-setup`.             |
| [Installation & Démarrage Dev (Monorepo)](./docs/guide/installation.md)        | Cloner le monorepo, assistant `pnpm setup:install`, Docker Compose, migrations, seed et lancement des 3 apps.                      |
| [Prise en main rapide (10 min)](./docs/guide/getting-started.md)               | Parcours guidé : site public, connexion Admin, création/publication d'un article, changement de Design, 2FA.                       |
| [Guide Back-office Admin](./docs/guide/user-guide.md)                          | Arbre Content/Location, Conteneurs/Feuilles, Versioning/Workflow/i18n/301, Médiathèque, Sites/Designs, RGAA AA & Dark Mode.        |
| [Droits, Groupes & Utilisateur Anonyme](./docs/guide/permissions-and-users.md) | Modules/fonctions RBAC+ABAC, héritage par groupes sous `/1/2/` et accès public sans session (`site:login`).                        |
| [Personnalisation & Paquets npm](./docs/guide/customization.md)                | Installer `@jlchassaing/cms-backend` & `@jlchassaing/cms-frontend`, créer un thème personnalisé, étendre le backend via plugins.   |
| [Guide Développeur](./docs/guide/developer-guide.md)                           | Créer un plugin (`@cms/plugin-sdk`), un thème enfant (`@cms/theme-engine`), consommer la Delivery API et publier sur GitHub Pages. |
| [Changelog (v1.0.0)](./CHANGELOG.md)                                           | Notes de version de la première release stable `v1.0.0`.                                                                           |
| [Dépannage & FAQ](./docs/guide/troubleshooting.md)                             | Solutions rapides aux erreurs courantes (ports, CORS, Docker, Next.js, GitHub Pages).                                              |

### Documentation d'architecture & sécurité

| Document                                                                            | Contenu                                                                                                                                                               |
| :---------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [01 — Spécifications Fonctionnelles](./docs/01-functional-specs.md)                 | Vision, personas, modèle métier Content/Location, périmètre v1 (versioning, i18n, workflow, médiathèque, multi-sites, RBAC, audit) et roadmap.                        |
| [02 — Architecture Technique](./docs/02-architecture.md)                            | Diagramme global, stack détaillée, structure du monorepo, séparation Admin vs Delivery API, rendu Next.js SSR/ISR.                                                    |
| [03 — Modèle de Données & Arbre](./docs/03-data-model.md)                           | Diagramme ER, schéma PostgreSQL/Drizzle, Materialized Path (`path_string`), opérations atomiques d'arbre (`moveSubtree`, propagation `invisible`).                    |
| [04 — Modularité & Plugins](./docs/04-modularity-plugins.md)                        | Plugin SDK, manifestes & capacités, `FieldTypeRegistry`, hooks `before*`/`after*`, extensions Admin UI et gouvernance sécurité.                                       |
| [05 — Sécurité (Security by Design)](./docs/05-security.md)                         | Modèle de menaces STRIDE, Auth/2FA, moteur RBAC/ABAC, anti-XSS/CSRF/SSRF/SQLi/IDOR, pipeline média sécurisé, headers HTTP, CI sécurité.                               |
| [06 — Conventions & Qualité](./docs/06-conventions.md)                              | Politique TSDoc & commentaires, TypeScript strict, Conventional Commits, PR Security Checklist, stratégie de tests.                                                   |
| [07 — Backlog Produit & Technique](./docs/07-backlog.md)                            | Découpage complet par jalons (M0 à M5) synchronisé avec les Issues GitHub et le Project #3.                                                                           |
| [08 — Designs & Thèmes Hiérarchiques](./docs/08-design-and-themes.md)               | Moteur `@cms/theme-engine`, thème universel `core.default`, thème Back-office `core.admin`, résolution hiérarchique par `Design` et sécurité anti-CSS-injection/SSTI. |
| [09 — FieldTypes & Texte Riche (CKEditor 5)](./docs/09-field-types-and-richtext.md) | Catalogue complet des types de champs, CKEditor 5 extensible (boutons, tableaux, profils) et validateur HTML serveur liste blanche.                                   |
| [10 — Déploiement & Durcissement Production](./docs/10-deployment-hardening.md)     | Reverse proxy TLS, rotation des secrets, sauvegardes PITR, observabilité, benchmark 50 000 nœuds (`< 0,1 ms`) et checklist OWASP ASVS.                                |

### Architecture Decision Records (ADRs)

- [ADR-0001 : Stack technique et monorepo](./docs/adr/0001-tech-stack-and-monorepo.md)
- [ADR-0002 : Modèle découplé Content / Location en arbre](./docs/adr/0002-content-location-tree-model.md)
- [ADR-0003 : Architecture de sécurité par conception](./docs/adr/0003-security-architecture.md)
- [ADR-0004 : Moteur hiérarchique de Designs et Thèmes](./docs/adr/0004-hierarchical-design-and-theme-engine.md)
- [ADR-0005 : CKEditor 5 & validation HTML serveur synchronisée](./docs/adr/0005-ckeditor5-and-richtext-validation.md)

---

## Organisation & Suivi du projet

- **Dépôt GitHub** : `https://github.com/jlchassaing/TheCmsProject`
- **Tableau de bord (Backlog)** : `https://github.com/users/jlchassaing/projects/3`

### Feuille de route (Jalons)

1. **M0** — Fondations, Monorepo TypeScript strict, Docker local & Socle Sécurité
2. **M1** — Core Content/Location, Auth/2FA, Moteur RBAC/ABAC par sous-arbre & Audit Log
3. **M2** — Back-office Admin React (MVP : Arbre, Éditeur dynamique, Rôles & Audit)
4. **M3** — Versioning/Diff, Multi-langue (i18n) & Redirections 301, Médiathèque sécurisée, Workflow éditorial
5. **M4** — Multi-sites, Delivery API, Plugin SDK & Front public de référence Next.js
6. **M5** — Hardening OWASP ASVS, Suite de tests sécurité/E2E & Déploiement Production

---

## Licence

Distribué sous licence [MIT](./LICENSE).
