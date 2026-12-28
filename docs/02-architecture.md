# 02 — Architecture Technique

## 1. Vue d'ensemble et principes directeurs

L'architecture de **TheCmsProject** repose sur quatre piliers :

1. **Séparation stricte Front / Back** : le back-end est un service API indépendant (Headless). Le Back-office (React/Vite) et le Front public (Next.js) sont des consommateurs distincts qui n'accèdent jamais directement à la base de données.
2. **Sécurité par conception (Security by Design)** : surface d'attaque minimale, séparation physique des routes Admin et Delivery, validation stricte aux frontières (Zod), autorisations vérifiées systématiquement côté serveur.
3. **Modularité native** : noyau minimaliste enrichi par des modules/plugins découplés partageant un contrat TypeScript strict (`@cms/plugin-sdk`).
4. **Type-safety bout-en-bout** : un seul langage (**TypeScript en mode `strict`**) avec partage des types métiers et des schémas de validation entre API, Back-office, Front public et plugins.

---

## 2. Diagramme d'architecture globale

```mermaid
flowchart TB
    subgraph Clients["Couche Présentation (Front-end découplé)"]
        Admin["Back-office Admin\n(React + Vite + TanStack)"]
        Web["Front public de référence\n(Next.js App Router — SSR/ISR)"]
        Other["Autres canaux\n(Mobile, Astro, CLI...)"]
    end

    subgraph Edge["Périmètre & Sécurité"]
        Proxy["Reverse Proxy / WAF\n(TLS 1.3, Rate Limit global, Headers)"]
    end

    subgraph Backend["Couche API Core (Node.js + Fastify + TypeScript)"]
        AdminAPI["Admin Management API\n(/api/v1/admin/*)"]
        DeliveryAPI["Public Delivery API\n(/api/v1/delivery/*)"]
        AuthZ["Moteur AuthN + RBAC/ABAC\n(Policy Decision Point)"]
        Domain["Services Domaine\n(Content, Location Tree, Workflow, Media, Audit)"]
        PluginEngine["Plugin Runtime & Hook Registry"]
        Worker["Job Worker\n(Publication programmée, Variantes média, Webhooks)"]
    end

    subgraph Data["Couche Persistance & Infrastructure"]
        PG["PostgreSQL\n(Arbre Locations, Contents JSONB, RBAC, Audit)"]
        Valkey["Valkey\n(Rate limiting, Cache Delivery, Queues, Sessions)"]
        Storage["Stockage Objets\n(S3 / RustFS / FS hors webroot)"]
    end

    Admin --> Proxy
    Web --> Proxy
    Other --> Proxy

    Proxy --> AdminAPI
    Proxy --> DeliveryAPI

    AdminAPI --> AuthZ
    DeliveryAPI --> AuthZ
    AuthZ --> Domain
    Domain <--> PluginEngine
    Domain --> PG
    Domain --> Valkey
    Domain --> Storage
    Worker --> PG
    Worker --> Valkey
    Worker --> Storage
    Worker -. "Revalidation ISR" .-> Web
```

---

## 3. Choix de la stack technique

| Couche                     | Technologie                                        | Justification principale                                                                                                                                                                        |
| :------------------------- | :------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Langage**                | **TypeScript 5.x (`strict`)**                      | Sécurité de typage bout-en-bout, autocomplétion, contrats API/plugins robustes.                                                                                                                 |
| **Monorepo**               | **pnpm workspaces** (+ Turborepo)                  | Installation rapide, lockfile strict, gestion propre des dépendances internes entre packages.                                                                                                   |
| **API Back-end**           | **Fastify 5**                                      | Très hautes performances, système natif de plugins encapsulés, sérialisation rapide, écosystème sécurité mature (`@fastify/helmet`, `@fastify/cookie`, `@fastify/rate-limit`, `@fastify/cors`). |
| **Validation**             | **Zod** (`fastify-type-provider-zod`)              | Source unique de vérité pour la validation runtime, l'inférence TypeScript et la génération OpenAPI 3.1.                                                                                        |
| **Base de données**        | **PostgreSQL 16+**                                 | Transactions ACID, requêtes récursives (`WITH RECURSIVE`), Materialized Path / `ltree` pour l'arbre de `Locations`, `JSONB` indexé (GIN) pour les champs dynamiques.                            |
| **Accès données**          | **Drizzle ORM**                                    | Proche du SQL pur (idéal pour les opérations d'arbre complexes et verrous), typage strict, migrations SQL versionnées et auditables.                                                            |
| **Cache & Queues**         | **Valkey 9+** (compatible Redis / BullMQ)          | Rate limiting distribué, invalidation de cache Delivery, file de tâches asynchrones (publication programmée, traitement d'images, webhooks).                                                    |
| **Back-office Admin**      | **React 19 + Vite + TypeScript**                   | Écosystème riche pour l'éditeur (CKEditor 5 extensible), vue arbre drag-and-drop, formulaires dynamiques et plugins UI.                                                                         |
| **Routing & Data (Admin)** | **TanStack Router + TanStack Query**               | Routing typé, gestion fine du cache serveur, optimistic updates maîtrisées, annulation de requêtes.                                                                                             |
| **UI / Styling**           | **Tailwind CSS + Radix UI**                        | Composants accessibles (WAI-ARIA), zéro style imposé, personnalisation propre et maintenable.                                                                                                   |
| **Front public**           | **Next.js (App Router)**                           | Cohérence 100 % React, SSR/ISR performant, gestion native du SEO (métadonnées dynamiques, sitemap, `hreflang`), revalidation à la demande.                                                      |
| **Traitement Médias**      | **Sharp** + `file-type`                            | Détection des _magic bytes_ réels, ré-encodage sécurisé (suppression EXIF), génération WebP/AVIF.                                                                                               |
| **Logging**                | **Pino**                                           | Logs structurés JSON très performants, redaction automatique des champs sensibles (mots de passe, tokens, cookies).                                                                             |
| **Tests**                  | **Vitest + Supertest/Fastify inject + Playwright** | Tests unitaires rapides, tests d'intégration sur PostgreSQL réel, tests de sécurité dédiés et E2E.                                                                                              |

---

## 4. Structure du monorepo

```text
theCmsProject/
├── apps/
│   ├── api/                      # Cœur Back-end Fastify (Admin API + Delivery API + Worker)
│   │   ├── src/
│   │   │   ├── config/           # Chargement et validation Zod des variables d'env
│   │   │   ├── db/               # Schémas Drizzle, migrations SQL, seeds
│   │   │   ├── security/         # Auth, JWT/Cookies, TOTP, moteur RBAC/ABAC, sanitizer
│   │   │   ├── modules/          # Modules métier (content, location, content-type, workflow, media, site, audit, user)
│   │   │   ├── plugins/          # Chargeur de plugins, registre de hooks & FieldTypes
│   │   │   ├── routes/           # Montage isolé /api/v1/admin et /api/v1/delivery
│   │   │   └── worker/           # Tâches asynchrones BullMQ
│   │   └── tests/                # Tests unitaires, intégration et sécurité
│   │
│   ├── admin/                    # Back-office Administration (React + Vite)
│   │   ├── src/
│   │   │   ├── app/              # Providers, router, auth guard
│   │   │   ├── features/         # Arbre Locations, Éditeur Content, ContentTypes, Médias, RBAC, Audit
│   │   │   ├── plugin-registry/  # Registre dynamique des FieldTypes & extensions UI
│   │   │   └── api/              # Client API typé + gestion refresh/CSRF
│   │   └── tests/
│   │
│   └── web/                      # Front public de référence (Next.js App Router)
│       ├── src/
│       │   ├── app/              # Catch-all route [[...slug]], route /api/revalidate, /api/preview
│       │   ├── components/       # Rendu par ContentType (mappage modulaire)
│       │   └── lib/              # Client Delivery API, résolution SiteAccess & i18n
│       └── tests/
│
├── packages/
│   ├── shared-types/             # Types métier partagés (Content, Location, Policy, Site, Design, API DTOs)
│   ├── validation/               # Schémas Zod réutilisés Front & Back
│   ├── plugin-sdk/               # Interfaces, helpers et contrats pour auteurs de plugins
│   ├── field-types/              # FieldTypes officiels (implémentés via @cms/plugin-sdk)
│   ├── richtext-ckeditor/        # Adaptateur CKEditor 5 extensible + validateur HTML serveur synchronisé
│   ├── theme-engine/             # Moteur hiérarchique de Designs & Thèmes (résolution + tokens + fallback)
│   ├── theme-default/            # Thème universel `core.default` (vues génériques, templates de champs, UI)
│   ├── theme-admin/              # Thème Back-office `core.admin` (étend `core.default`)
│   └── ui/                       # Design system partagé (Radix + Tailwind)
│
├── plugins/                      # Plugins officiels optionnels (ex: seo-meta, audit-exporter)
├── docs/                         # Documentation fonctionnelle, technique, sécurité, ADRs, backlog
├── docker/                       # Dockerfiles multi-stage non-root & configs locales
├── docker-compose.yml            # PostgreSQL, Valkey, RustFS (S3 local) pour le développement
├── pnpm-workspace.yaml
└── package.json
```

---

## 5. Architecture interne du Back-end (`apps/api`)

Le back-end suit une **architecture modulaire en couches légères** (inspirée de l'architecture hexagonale sans sur-ingénierie) :

```mermaid
flowchart LR
    Route["Route Fastify\n(Validation Zod + AuthN)"] --> Guard["Guard AuthZ\n(Policy Decision Point)"]
    Guard --> Service["Service Domaine\n(Règles métier + Transactions + Hooks)"]
    Service --> Repo["Repository Drizzle\n(Requêtes paramétrées PostgreSQL)"]
    Service --> Audit["Service Audit\n(Journal append-only)"]
    Service --> Events["Event / Hook Bus\n(Plugins + Webhooks)"]
```

### Principes de séparation des routes

| Caractéristique             | Admin Management API (`/api/v1/admin/*`)                                                | Public Delivery API (`/api/v1/delivery/*`)                                                                   |
| :-------------------------- | :-------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| **Public cible**            | Back-office Admin & intégrations privilégiées                                           | Front Next.js, clients publics, apps mobiles                                                                 |
| **Authentification**        | Obligatoire (Session cookie HttpOnly + CSRF, ou API Token scopé)                        | Anonyme par défaut (ou token de prévisualisation signé / session extranet)                                   |
| **Visibilité des contenus** | Tous statuts (`DRAFT`, `IN_REVIEW`, `PUBLISHED`, `ARCHIVED`) selon politiques RBAC/ABAC | Uniquement `PUBLISHED` + `Location` visible (`hidden=false`, `invisible=false`) dans le sous-arbre du `Site` |
| **Mutations**               | `POST`, `PUT`, `PATCH`, `DELETE`                                                        | Strictement `GET` (lecture seule)                                                                            |
| **Cache HTTP**              | `Cache-Control: no-store`                                                               | `ETag`, `Cache-Control` configurable, revalidation par tags                                                  |
| **CORS**                    | Restreint strictement à l'origine du Back-office                                        | Configurable par `Site`                                                                                      |

---

## 6. Architecture du Front public (`apps/web` — Next.js)

Le front public de référence résout dynamiquement n'importe quelle URL à partir de l'arbre de `Locations` :

```mermaid
sequenceDiagram
    participant Browser as Visiteur
    participant Next as Next.js (App Router)
    participant Delivery as Delivery API
    participant PG as PostgreSQL

    Browser->>Next: GET https://site-a.example/fr/actualites/article-1
    Next->>Delivery: GET /api/v1/delivery/resolve?host=site-a.example&path=/fr/actualites/article-1
    Delivery->>PG: Résout Site -> UrlAlias -> Location (visible) -> Content (PUBLISHED, fr)
    alt Alias historique (ancien slug)
        Delivery-->>Next: 301 Redirect target="/fr/actualites/nouveau-slug"
        Next-->>Browser: HTTP 301 Permanent Redirect
    else Location trouvée
        Delivery-->>Next: 200 OK (Content + Location + Breadcrumb + SiteConfig)
        Next->>Next: Sélectionne le composant React via ContentType Registry
        Next-->>Browser: HTML SSR/ISR + Headers sécurité (CSP, etc.)
    else Introuvable ou hors sous-arbre du site
        Delivery-->>Next: 404 Not Found
        Next-->>Browser: Page 404
    end
```

- **Invalidation de cache (ISR)** : lorsqu'un contenu est publié, dépublié ou qu'une `Location` est déplacée/masquée, le worker envoie un webhook signé HMAC-SHA256 à `/api/revalidate` sur Next.js avec les tags de cache concernés (`location:{id}`, `content:{id}`, `site:{id}`).
- **Prévisualisation sécurisée** : le Back-office demande un jeton de preview à usage limité (durée courte, signé, lié à `(contentId, versionNo, languageCode, userId)`), ouvrant le mode Draft de Next.js sans jamais exposer les brouillons publiquement.

---

## 7. Stratégie d'évolution et scalabilité

- **Stateless API** : aucune session en mémoire processus (état partagé dans PostgreSQL/Valkey) permettant la montée en charge horizontale de `apps/api`.
- **Recherche plein texte** : PostgreSQL Full-Text Search (`tsvector` + index GIN) en v1, avec interface `SearchEngineAdapter` permettant de brancher Meilisearch ou OpenSearch ultérieurement sans modifier les services métier.
- **Observabilité** : corrélation de requêtes (`X-Request-Id`), logs JSON structurés Pino, endpoint `/health` (liveness) et `/ready` (readiness vérifiant PostgreSQL et Valkey, protégé/interne).
