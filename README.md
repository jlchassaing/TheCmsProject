# TheCmsProject

Un **CMS Headless modulaire en TypeScript**, conçu avec une **séparation stricte Front / Back**, la **sécurité en priorité (Security by Design)**, et un modèle de données en **arbre de nœuds découplé (`Content` / `Location`)**.

> **Statut du projet** : Jalons **M0 (Fondations, Monorepo, Docker Compose)**, **M1 (PostgreSQL/Drizzle, Auth/2FA, RBAC/ABAC par sous-arbre, Audit Log, 20 FieldTypes, Arbre Content/Location)**, **M2 (Moteur hiérarchique de Thèmes `@cms/theme-engine`, `core.default` & `core.admin`, CKEditor 5 extensible + validateur HTML5 serveur `parse5`, Back-office Admin React complet)**, **M3 (Versioning/Diff/Restauration, Multi-langue i18n & URL Aliases 301 sans boucle, Médiathèque sécurisée magic bytes + `sharp` + RustFS/Local, Workflow éditorial multi-étapes & publication programmée)** et **M4 (Multi-sites & Public Delivery API avec acteur Anonyme sans session `site:login`, Plugin SDK + plugins `seo-meta` & `webhook-revalidator` HMAC/anti-SSRF, Front public Next.js `[[...slug]]` SSR/ISR/301/Preview, Designs hiérarchiques & thème enfant `acme.corporate`)** terminés et validés. Prêt pour le jalon **M5 — Hardening, Tests Sécurité OWASP ASVS, Perf 50k nœuds & Guide Production**.

---

## Démarrage rapide en local

### Prérequis

- **Node.js >= 22**, **pnpm >= 10** et **Docker + Docker Compose**

### 1. Configuration, infrastructure Docker et base de données

```bash
cp .env.example .env
pnpm install
pnpm dev:infra   # Démarre PostgreSQL 16, Redis 7 et RustFS (stockage S3 local) sur 127.0.0.1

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
pnpm test           # Tests unitaires et suite sécurité (*.security.test.ts)
pnpm build          # Build de production API, Admin et Web
```

---

## Principes fondateurs

- **Arbre de nœuds `Location` vs `Content`** : une `Location` représente un nœud dans l'arborescence ; un `Content` (typé, versionné, multi-langue) peut être rattaché à **une ou plusieurs `Locations`** (multi-placement sans duplication, `mainLocation` canonique, redirections 301 automatiques).
- **Séparation stricte Front / Back** :
  - **Back-end Core (`apps/api`)** : API Headless Fastify 5 + TypeScript + Drizzle ORM + PostgreSQL + Redis, divisée en **Admin Management API** (`/api/v1/admin/*`) et **Public Delivery API** (`/api/v1/delivery/*`).
  - **Back-office Admin (`apps/admin`)** : SPA React + Vite (explorateur d'arbre, éditeur dynamique, médiathèque, workflow, RBAC, journal d'audit).
  - **Front public de référence (`apps/web`)** : Next.js App Router (SSR/ISR, multi-sites, multi-langue, prévisualisation sécurisée).
- **Modularité native** : les `FieldTypes`, hooks métier, routes et extensions UI reposent sur un `@cms/plugin-sdk` unifié à capacités déclaratives.
- **Sécurité par conception** : Argon2id, sessions par cookies `HttpOnly`/`SameSite=Strict` avec rotation et détection de vol, 2FA TOTP, moteur d'autorisation RBAC/ABAC par sous-arbre, sanitization serveur, médiathèque sécurisée (magic bytes + ré-encodage `sharp`), journal d'audit append-only, protection CSRF/XSS/SSRF/IDOR.
- **Code commenté et documenté** : TSDoc obligatoire sur toute API publique, ADRs pour chaque décision structurante, OpenAPI 3.1 généré depuis Zod.

---

## Documentation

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
