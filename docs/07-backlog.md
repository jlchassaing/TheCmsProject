# 07 — Backlog Produit & Technique

Ce document constitue le référentiel du backlog initial de **TheCmsProject**, synchronisé avec les **Milestones**, **Issues** et le **GitHub Project #3** (`https://github.com/users/jlchassaing/projects/3`).

Chaque tâche hérite des exigences transverses définies dans [`docs/05-security.md`](./05-security.md) et [`docs/06-conventions.md`](./06-conventions.md) : **TSDoc obligatoire**, **tests unitaires/intégration/sécurité**, et **revue de sécurité**.

---

## Labels GitHub utilisés

| Label             | Description                                                                                  |
| :---------------- | :------------------------------------------------------------------------------------------- |
| `security`        | Exigence ou implémentation de sécurité (Auth, RBAC, XSS, CSRF, SSRF, Audit, Hardening)       |
| `backend`         | API Fastify, services métier, worker                                                         |
| `database`        | Schéma PostgreSQL, Drizzle ORM, migrations, requêtes d'arbre                                 |
| `frontend-admin`  | Back-office React + Vite                                                                     |
| `frontend-web`    | Front public de référence Next.js                                                            |
| `modularity`      | Architecture plugins, `@cms/plugin-sdk`, `FieldTypes`                                        |
| `theming`         | Moteur de Designs & Thèmes hiérarchiques (`@cms/theme-engine`, `core.default`, `core.admin`) |
| `documentation`   | Documentation, ADRs, OpenAPI                                                                 |
| `ci-cd`           | Infrastructure locale, Docker, pipelines CI/CD                                               |
| `priority:high`   | Priorité haute / chemin critique                                                             |
| `priority:medium` | Priorité moyenne                                                                             |
| `priority:low`    | Priorité basse / confort                                                                     |

---

## M0 — Fondations, Monorepo & Socle Sécurité

### [M0-01] Initialiser le monorepo pnpm + TypeScript strict + Qualité/Lint sécurité

- **Labels** : `ci-cd`, `security`, `priority:high`
- **Objectif** : Mettre en place l'ossature du monorepo (`apps/api`, `apps/admin`, `apps/web`, `packages/*`) avec `pnpm workspaces`, configuration TypeScript `strict` partagée (`tsconfig.base.json`), ESLint + règles sécurité, Prettier et Vitest.
- **Critères d'acceptation** :
  - `pnpm install`, `pnpm typecheck`, `pnpm lint`, `pnpm test` fonctionnent à la racine.
  - Tous les packages héritent de `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`.
  - Configuration `.env.example` documentée (aucun secret réel versionné).

### [M0-02] Mettre en place l'environnement Docker local et le pipeline CI sécurité

- **Labels** : `ci-cd`, `security`, `priority:high`
- **Objectif** : Fournir `docker-compose.yml` (PostgreSQL 16, Valkey 9, RustFS S3 local) et les workflows GitHub Actions exécutant lint, typecheck, tests et audit sécurité des dépendances.
- **Critères d'acceptation** :
  - `docker compose up -d` démarre PostgreSQL, Valkey et RustFS prêts pour le dev et les tests.
  - Workflow GitHub Actions exécuté sur PR : `pnpm --frozen-lockfile`, lint, typecheck, tests, `pnpm audit --audit-level=high`.
  - Dockerfiles multi-stage non-root préparés pour `api`, `admin` et `web`.

### [M0-03] Bootstrap du serveur Fastify Core, validation env Zod, logs Pino sécurisés et OpenAPI

- **Labels** : `backend`, `security`, `documentation`, `priority:high`
- **Objectif** : Initialiser `apps/api` avec Fastify 5, `fastify-type-provider-zod`, gestion centralisée des erreurs RFC 9457, headers sécurité (`@fastify/helmet`), CORS strict, rate-limiting Valkey, logs Pino avec redaction des secrets, endpoints `/health` & `/ready`, et génération OpenAPI 3.1.
- **Critères d'acceptation** :
  - Démarrage échoue immédiatement (`fail-fast`) si une variable d'environnement critique (DB, clés de chiffrement/signature) est manquante ou trop faible.
  - Aucun secret (`authorization`, `cookie`, `password`, `token`) n'apparaît dans les logs.
  - Espaces de routes `/api/v1/admin/*` et `/api/v1/delivery/*` montés en contextes Fastify encapsulés distincts.

---

## M1 — Core Content/Location, Auth & RBAC/ABAC

### [M1-01] Modéliser le schéma PostgreSQL complet avec Drizzle ORM et migrations initiales

- **Labels** : `database`, `backend`, `security`, `theming`, `priority:high`
- **Objectif** : Implémenter les schémas Drizzle et migrations SQL pour `content_types`, `field_definitions`, `sections`, `contents`, `content_versions`, `content_translations`, `locations` (avec `public_id` UUID et `path_string` indexé `varchar_pattern_ops`), `designs`, `sites` (avec `design_id`), `url_aliases`, `users`, `roles`, `policies`, `user_roles`, `refresh_tokens`, `media_assets`, `media_variants`, `audit_logs`.
- **Critères d'acceptation** :
  - Contraintes d'intégrité en base : racine unique (`parent_id IS NULL`), unicité `(parent_id, content_id)`, unicité `(site_id, language_code, path)`, FK strictes (`sites.design_id -> designs.id`).
  - Script de seed idempotent créant le nœud racine `/1/`, les branches de base (`/Sites`, `/Médias`), la section `Standard`, les designs systèmes (`default_site`, `admin_design`), les rôles systèmes et un Super Admin initial (mot de passe via variable d'env).
  - Schéma documenté par TSDoc et testé sur PostgreSQL réel.

### [M1-02] Implémenter l'authentification sécurisée (Argon2id, JWT, Refresh Rotation, 2FA TOTP)

- **Labels** : `backend`, `security`, `priority:high`
- **Objectif** : Construire le module d'authentification Admin (`/api/v1/admin/auth/*`) : login, logout, refresh avec rotation & détection de réutilisation, protection brute-force Valkey, protection CSRF, activation/vérification 2FA TOTP + codes de récupération.
- **Critères d'acceptation** :
  - Mots de passe hachés Argon2id, secrets TOTP chiffrés AES-256-GCM au repos.
  - Refresh tokens stockés en hash SHA-256 en BDD et délivrés en cookie `HttpOnly; Secure; SameSite=Strict`.
  - Réutilisation d'un refresh token déjà révoqué invalide immédiatement toute la famille de sessions + trace critique dans `audit_logs`.
  - Suite de tests sécurité dédiée (`auth.security.test.ts`).

### [M1-03] Implémenter le moteur d'autorisation RBAC + ABAC par sous-arbre (Policy Decision Point)

- **Labels** : `backend`, `security`, `priority:high`
- **Objectif** : Développer le moteur centralisé de décision (`PolicyDecisionPoint`) évaluant les rôles et politiques avec limitations (`subtreePath`, `contentTypes`, `sections`, `languages`, `ownerOnly`) et CRUD sécurisé des utilisateurs, rôles et politiques.
- **Critères d'acceptation** :
  - Modèle **Deny by default** strict.
  - Impossibilité pour un utilisateur d'accorder une permission supérieure à ses propres droits (anti-élévation).
  - Tests unitaires et d'intégration couvrant tous les cas de limitations et tentatives d'IDOR/contournement.

### [M1-04] Implémenter le journal d'audit immuable (`audit_logs`)

- **Labels** : `backend`, `database`, `security`, `priority:high`
- **Objectif** : Créer le service d'audit append-only enregistrant les actions critiques (auth, RBAC, arbre, contenus, médias, sites) et l'endpoint Admin filtrable de consultation/export.
- **Critères d'acceptation** :
  - Aucune méthode `update` ou `delete` exposée sur `audit_logs`.
  - Chaque entrée capture `occurred_at`, `actor_user_id`, `actor_ip`, `request_id`, `action`, `target_type`, `target_id`, `status`, `metadata` nettoyé.
  - Accès en lecture protégé par permission `audit:read`.

### [M1-05] Implémenter le registre des `FieldTypes` de base et le CRUD `ContentTypes`

- **Labels** : `backend`, `modularity`, `security`, `priority:high`
- **Objectif** : Créer le package `@cms/plugin-sdk` (contrat `FieldTypeDefinition`) et `@cms/field-types` avec le catalogue complet de types de base (`core.text`, `core.textarea`, `core.rich_text`, `core.image`, `core.file`, `core.date`, `core.datetime`, `core.integer`, `core.float`, `core.boolean`, `core.select`, `core.slug`, `core.email`, `core.url`, `core.color`, `core.geo_point`, `core.json`, `core.content_relation`, `core.location_relation`, `core.repeater`), ainsi que le CRUD Admin des `ContentTypes` et `FieldDefinitions`.
- **Critères d'acceptation** :
  - Validation dynamique des `settings` et des valeurs de champs d'un contenu à partir du `ContentType` via Zod.
  - Validation stricte des protocoles sur `core.url`, anti-ReDoS sur les regex `core.text`, limite de profondeur sur `core.repeater`/`core.json`.
  - Contrat `RichTextServerValidator` prêt côté serveur (complété et branché avec CKEditor 5 dans `[M2-05]`).
  - Documentation TSDoc complète du contrat `FieldTypeDefinition`.

### [M1-06] Implémenter le service `Content` et l'arbre de `Locations` (multi-placement & opérations d'arbre)

- **Labels** : `backend`, `database`, `security`, `priority:high`
- **Objectif** : Développer les services et routes Admin de gestion des `Contents` et des `Locations` : création d'un contenu à une location, ajout/suppression de locations secondaires, changement de `mainLocation`, déplacement atomique de sous-arbre (`moveSubtree`), masquage/affichage avec propagation `hidden`/`invisible`, tri/priorités, fil d'Ariane et corbeille.
- **Critères d'acceptation** :
  - Un même `Content` peut être associé à 1..N `Locations` sans duplication de données.
  - `moveSubtree` est atomique, empêche tout cycle, vérifie les droits RBAC/ABAC sur source ET destination, et recalcule `path_string`, `depth` et `invisible`.
  - Propagation exacte de `invisible` lors du `hide`/`unhide` même avec ancêtres masqués imbriqués.
  - Tests d'intégration PostgreSQL couvrant toutes les opérations d'arbre.

---

## M2 — Back-office Admin React (MVP)

### [M2-00] Implémenter `@cms/theme-engine`, le thème par défaut (`core.default`) et le thème Back-office (`core.admin`)

- **Labels** : `frontend-admin`, `modularity`, `theming`, `security`, `priority:high`
- **Objectif** : Construire le moteur hiérarchique de Designs & Thèmes (`packages/theme-engine`), le thème par défaut universel (`core.default`) capable de rendre tout `ContentType` et tous les `FieldTypes`, et le thème Back-office (`core.admin`) qui étend `core.default`.
- **Critères d'acceptation** :
  - Résolution hiérarchique déterministe (`content.*`, `field.*`, `layout.*`, `ui.*`) avec fallback garanti sur `core.default` et prévention des cycles dans `extends`.
  - Fusion en cascade des Design Tokens CSS avec validation Zod anti-CSS Injection.
  - Isolation de chaque template dans un `ErrorBoundary` avec repli automatique.

### [M2-01] Initialiser l'application Back-office React (Vite + TanStack + Radix/Tailwind) & Auth/2FA

- **Labels** : `frontend-admin`, `security`, `priority:high`
- **Objectif** : Mettre en place `apps/admin` avec client API typé (gestion cookies/CSRF/refresh automatique), écrans de connexion, enrollment/vérification 2FA TOTP, layout principal sécurisé (CSP stricte, zéro token dans `localStorage`).
- **Critères d'acceptation** :
  - Session persistée uniquement via cookies sécurisés + access token en mémoire (jamais en `localStorage`/`sessionStorage`).
  - Redirection propre sur expiration de session et gestion des erreurs RFC 9457.
  - Layout responsive et accessible (clavier + ARIA).

### [M2-02] Développer l'explorateur d'arbre de `Locations` et les actions de nœud

- **Labels** : `frontend-admin`, `priority:high`
- **Objectif** : Construire le panneau d'arborescence lazy-loaded permettant de parcourir les `Locations`, voir le fil d'Ariane, créer un enfant, déplacer un sous-arbre, masquer/afficher une branche, modifier les priorités et gérer les `Locations` multiples d'un même `Content`.
- **Critères d'acceptation** :
  - Chargement paresseux performant par niveau.
  - Onglet "Locations" sur un contenu affichant toutes ses `Locations`, la `mainLocation`, et permettant d'ajouter/retirer un emplacement secondaire.
  - Actions masquées/désactivées selon les permissions de l'utilisateur (avec gestion propre des refus API).

### [M2-03] Développer l'éditeur de `ContentTypes` et le formulaire dynamique de `Contents`

- **Labels** : `frontend-admin`, `modularity`, `priority:high`
- **Objectif** : Créer l'interface de gestion des `ContentTypes`/`FieldDefinitions` et le moteur de rendu dynamique de formulaires s'appuyant sur le `FieldTypeUiRegistry` (pour tous les `FieldTypes` de base, le champ `core.rich_text` CKEditor 5 étant détaillé dans `[M2-05]`).
- **Critères d'acceptation** :
  - Chaque `FieldType` de base dispose de ses composants `Input`, `Preview` et `Settings` enregistrés via le registre modulaire.
  - Validation client synchronisée avec `@cms/validation` (Zod) + affichage clair des erreurs serveur.
  - Chaque widget de champ est isolé dans un `ErrorBoundary`.

### [M2-05] Implémenter le champ Texte Riche CKEditor 5 extensible (boutons, tableaux, profils) et le validateur HTML serveur

- **Labels** : `backend`, `frontend-admin`, `modularity`, `security`, `priority:high`
- **Objectif** : Développer `@cms/richtext-ckeditor` intégrant **CKEditor 5** en React, le `RichTextExtensionRegistry` (ajout facile de boutons custom et personnalisation d'éléments natifs comme les tableaux), la configuration granulaire des boutons (profils + `FieldDefinition.settings`) et le `RichTextServerValidator` synchronisé côté API.
- **Critères d'acceptation** :
  - Activation/désactivation facile des boutons par profil (`minimal`, `standard`, `full`, profils custom) et par champ (`enableToolbarItems` / `disableToolbarItems`).
  - API développeur (`richtext:extend`) documentée avec un exemple concret d'ajout de bouton personnalisé (ex. Callout) et un exemple de personnalisation des **tableaux** (classes CSS, barre contextuelle, options cellules).
  - Validateur HTML5 serveur en liste blanche stricte généré dynamiquement depuis les settings du champ et les `serverHtmlSchema` des extensions actives.
  - Rejet `422` + trace `audit_logs` sur tout payload XSS actif (`<script>`, `on*`, `javascript:`, `<svg>`, `<iframe>` non allowlisté) — couvert par `richtext.security.test.ts` (payloads OWASP).

### [M2-04] Développer les écrans d'administration Utilisateurs, Rôles/Politiques et Journal d'Audit

- **Labels** : `frontend-admin`, `security`, `priority:medium`
- **Objectif** : Fournir les écrans permettant de gérer les utilisateurs, composer des rôles avec politiques RBAC/ABAC (sélecteur de sous-arbre de `Location`, types de contenu, sections) et consulter/filtrer les `audit_logs`.
- **Critères d'acceptation** :
  - Création d'un rôle éditeur restreint à un sous-arbre testable de bout en bout.
  - Consultation paginée et filtrable (par acteur, action, date, statut) du journal d'audit.

---

## M3 — Versioning, i18n, Médiathèque & Workflow

### [M3-01] Implémenter le versioning complet des contenus (Draft/Published/Archived, Diff, Restauration)

- **Labels** : `backend`, `frontend-admin`, `priority:high`
- **Objectif** : Permettre l'édition en brouillon sans altérer la version publiée, consulter l'historique complet des `ContentVersions`, visualiser un diff champ par champ entre deux versions et restaurer une ancienne version en brouillon.
- **Critères d'acceptation** :
  - Une version `PUBLISHED` ou `ARCHIVED` est immuable.
  - L'API Delivery continue de servir la version `PUBLISHED` pendant l'édition d'un nouveau `DRAFT`.
  - Interface Back-office dédiée à l'historique et au diff visuel.

### [M3-02] Implémenter le multi-langue (i18n) natif et les URL Alias avec redirections 301

- **Labels** : `backend`, `database`, `frontend-admin`, `priority:high`
- **Objectif** : Gérer plusieurs traductions (`ContentTranslation`) par version, le partage des champs non traduisibles, la génération d'URL alias localisés par `Site` et la création automatique d'alias historiques 301 lors des renommages/déplacements.
- **Critères d'acceptation** :
  - Création/édition d'une traduction dans le Back-office avec sélecteur de langue et copie optionnelle depuis la langue principale.
  - Renommer un slug ou déplacer une `Location` génère automatiquement une entrée 301 dans `url_aliases`.
  - Prévention des boucles de redirection 301.

### [M3-03] Implémenter la Médiathèque sécurisée (Validation Magic Bytes, Sharp, Stockage S3/Local)

- **Labels** : `backend`, `frontend-admin`, `security`, `priority:high`
- **Objectif** : Construire le pipeline d'upload sécurisé et le stockage abstrait (`StorageAdapter` Local hors webroot & S3/MinIO) intégrés à l'arbre de `Locations` (`/Médias`).
- **Critères d'acceptation** :
  - Vérification stricte des _magic bytes_ (`file-type`), rejet par défaut des SVG et formats hors allowlist.
  - Ré-encodage systématique des images via `sharp` (suppression EXIF + `limitInputPixels`), génération de variantes WebP/AVIF.
  - Stockage sous clé UUID (anti-path traversal), téléchargement contrôlé avec `X-Content-Type-Options: nosniff`.
  - Suite `media.security.test.ts` (faux MIME, SVG XSS, path traversal, dépassement de taille).

### [M3-04] Implémenter le workflow éditorial multi-étapes et la publication programmée

- **Labels** : `backend`, `frontend-admin`, `security`, `priority:medium`
- **Objectif** : Mettre en place le moteur de workflow (`DRAFT` -> `IN_REVIEW` -> `APPROVED` -> `PUBLISHED` / rejet -> `DRAFT`) contrôlé par permissions RBAC, ainsi que le worker BullMQ de publication/dépublication programmée (`publishAt`/`unpublishAt`).
- **Critères d'acceptation** :
  - Transitions validées par la machine d'état et les politiques (`workflow:submit`, `workflow:approve`, `content:publish`).
  - Commentaires de revue et historique des transitions tracés dans `audit_logs`.
  - Worker idempotent exécutant les publications/dépublications programmées à l'heure UTC exacte.

---

## M4 — Multi-sites, Plugin SDK & Front Public Next.js

### [M4-01] Implémenter le Multi-sites (`Sites`) et l'API publique Delivery (`/api/v1/delivery/*`)

- **Labels** : `backend`, `security`, `priority:high`
- **Objectif** : Développer la gestion des `Sites` (racine `rootLocationId`, domaines, langues) et les endpoints lecture seule de la Delivery API (résolution par host + path, arbre/menus du site, breadcrumbs, redirections 301, cache Valkey/ETag).
- **Critères d'acceptation** :
  - Isolation stricte : impossible de résoudre une `Location` hors du sous-arbre `rootLocationId` du site interrogé.
  - Impossible d'exposer un contenu `DRAFT`, `ARCHIVED`, `TRASHED` ou une `Location` `hidden`/`invisible` sur la Delivery API.
  - Tests sécurité dédiés d'isolation inter-sites et non-fuite de brouillons.

### [M4-02] Finaliser le `@cms/plugin-sdk` (Back + Admin) et livrer deux plugins officiels

- **Labels** : `modularity`, `backend`, `frontend-admin`, `documentation`, `priority:medium`
- **Objectif** : Finaliser le chargeur de plugins par allowlist, le système de capacités, les hooks `before*`/`after*` (avec timeouts et BullMQ Outbox), les routes namespacées et les points d'extension Admin UI, validés par deux plugins de référence (ex. `seo-meta` et `webhook-revalidator`).
- **Critères d'acceptation** :
  - Manifeste de plugin validé par Zod au démarrage ; un plugin sans capacité déclarée ne peut pas enregistrer de route ou hook non autorisé.
  - Protection anti-SSRF stricte sur le plugin `webhook-revalidator` (blocage IP privées/loopback, signature HMAC-SHA256).
  - Guide complet "Créer un plugin" dans `docs/`.

### [M4-03] Développer le Front public de référence Next.js (App Router, SSR/ISR, i18n, Preview)

- **Labels** : `frontend-web`, `security`, `priority:high`
- **Objectif** : Créer `apps/web` consommant uniquement la Delivery API : résolution catch-all `[[...slug]]`, détection Multi-sites & i18n, registre de composants par `ContentType`, rendu sécurisé du RichText, SEO (`metadata`, `sitemap.xml`, `robots.txt`, `hreflang`), revalidation ISR signée HMAC et mode Preview sécurisé des brouillons.
- **Critères d'acceptation** :
  - Rendu complet d'un site multi-langue avec redirections 301 transparentes et résolution des templates via `@cms/theme-engine`.
  - Endpoint `/api/revalidate` protégé par signature HMAC-SHA256 à comparaison temps constant (`timingSafeEqual`).
  - Prévisualisation d'un brouillon fonctionnelle uniquement avec un jeton signé court valide.
  - Headers de sécurité (CSP stricte avec nonce, HSTS, X-Content-Type-Options) configurés.

### [M4-04] Implémenter la gestion des Designs hiérarchiques (BDD, API Admin/Delivery, UI Admin) et le rendu multi-thèmes Next.js

- **Labels** : `backend`, `database`, `frontend-admin`, `frontend-web`, `theming`, `security`, `priority:high`
- **Objectif** : Permettre la création/administration de `Designs` regroupant plusieurs thèmes hiérarchiques, leur affectation à un `Site` (ou au Back-office `admin_design`), et leur résolution dynamique côté Delivery API et Next.js.
- **Critères d'acceptation** :
  - CRUD Admin `/api/v1/admin/designs` protégé par RBAC (`design:manage`), validant l'allowlist des thèmes et les `token_overrides` (anti-CSS Injection), tracé dans `audit_logs`.
  - Écran Back-office permettant d'ordonner les thèmes d'un `Design` (drag-and-drop), d'ajuster les tokens autorisés et d'associer un `Design` à chaque `Site`.
  - Thème de démonstration enfant livré pour valider la surcharge partielle et l'héritage hiérarchique de bout en bout.

---

## M5 — Hardening, Tests Sécurité & Production

### [M5-01] Construire la suite complète de tests de sécurité (OWASP ASVS) et tests E2E Playwright

- **Labels** : `security`, `ci-cd`, `priority:high`
- **Objectif** : Consolider une suite automatisée dédiée couvrant IDOR, élévation de privilèges, contournement de sous-arbre, XSS, CSRF, SSRF, uploads malveillants, abus de rate-limit, et les parcours E2E critiques (Admin + Next.js).
- **Critères d'acceptation** :
  - Tous les scénarios du modèle de menaces STRIDE (`docs/05-security.md`) sont couverts par au moins un test automatisé.
  - Exécution systématique en CI avant tout merge sur `main`.

### [M5-02] Audit de performances de l'arbre, observabilité et documentation de déploiement production

- **Labels** : `database`, `backend`, `security`, `documentation`, `priority:medium`
- **Objectif** : Benchmarker l'arbre de `Locations` (ex. 50 000+ nœuds : `moveSubtree`, descendants, permissions, Delivery API), valider les plans `EXPLAIN ANALYZE`, documenter les sauvegardes/rotation de clés et rédiger le guide de déploiement production durci.
- **Critères d'acceptation** :
  - Requêtes critiques sous le seuil cible (utilisation confirmée des index `varchar_pattern_ops` et GIN).
  - Guide `docs/08-deployment-hardening.md` complet (reverse proxy TLS, rotation des secrets JWT/AES, sauvegardes PostgreSQL, supervision).
