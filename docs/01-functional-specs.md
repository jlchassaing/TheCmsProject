# 01 — Spécifications Fonctionnelles

## 1. Vision du produit

**TheCmsProject** est un **CMS Headless, modulaire et orienté sécurité**, conçu en TypeScript avec une séparation stricte entre :

1. **Le cœur Back-end (API Core)** : gestion du dépôt de contenus, de l'arbre hiérarchique, de la sécurité, des workflows et du système de plugins.
2. **Le Back-office d'administration (Admin SPA — React)** : interface éditoriale et d'administration dédiée aux contributeurs et administrateurs.
3. **Le Front-end public de référence (Delivery — Next.js)** : application découplée consommant uniquement l'API publique de diffusion (Delivery API), avec rendu SSR/ISR et SEO natif.

L'architecture métier repose sur deux principes fondateurs :

- **Arbre de nœuds découplé (`Location` vs `Content`)** : tout contenu existe indépendamment de sa position dans l'arborescence. Une `Location` représente un nœud de l'arbre ; un `Content` est associé à **une ou plusieurs `Locations`** (multi-placement natif sans duplication de données).
- **Modularité totale** : types de contenus (`ContentTypes`), types de champs (`FieldTypes`), workflows, fournisseurs de stockage et extensions d'interface reposent sur un système de plugins unifié.

---

## 2. Personas et rôles types

| Persona                                  | Description                                                                                                                                       | Accès principal                           |
| :--------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------- |
| **Super Administrateur**                 | Gère la plateforme, les sites, les `ContentTypes`, les plugins, les rôles/politiques et consulte les journaux d'audit.                            | Back-office complet + Admin API           |
| **Administrateur de Site**               | Administre un ou plusieurs sous-arbres (sites), gère les utilisateurs locaux, les menus, les redirections et les publications dans son périmètre. | Back-office restreint par sous-arbre      |
| **Éditeur / Contributeur**               | Crée et modifie des brouillons, gère les traductions et médias dans ses sous-arbres autorisés, soumet à validation.                               | Back-office restreint (permissions fines) |
| **Réviseur / Valideur**                  | Relit les versions en attente, demande des modifications ou approuve et publie les contenus.                                                      | Back-office (workflow éditorial)          |
| **Développeur de Plugins / Intégrateur** | Développe de nouveaux `FieldTypes`, hooks métier, connecteurs ou thèmes Front-end.                                                                | Plugin SDK + Delivery/Admin API           |
| **Visiteur / Consommateur API**          | Consulte les contenus publiés et visibles via le front Next.js ou tout autre canal (mobile, SPA, SSR).                                            | Front public / Delivery API               |

---

## 3. Modèle conceptuel (Domaine métier)

### 3.1 `ContentType` et `FieldDefinition`

Un **`ContentType`** définit le schéma d'une famille de contenus (ex. `folder`, `page`, `article`, `image`, `landing_page`, `site_root`, `user_group`, `user`).

- **Capacité conteneur (`isContainer` & `allowedChildTypes`)** : chaque `ContentType` indique s'il peut contenir d'autres contenus sous lui dans l'arbre de `Locations` (ex. `folder`, `site_root`, `page`, `user_group` ont `isContainer = true`, alors que `user`, `article`, `image`, `file`, `video` ont `isContainer = false` et ne peuvent avoir aucun enfant). Un conteneur peut en outre restreindre la liste des `ContentTypes` enfants autorisés (`allowedChildTypes`, ex. `user_group` n'accepte que `user_group` et `user`). Cette règle est appliquée strictement côté serveur (création, multi-placement, déplacement et upload média) et reflétée dans l'interface Back-office.

Il est composé de **`FieldDefinitions`** ordonnées et regroupées par onglets/groupes :

- Identifiant technique (`identifier`, unique dans le `ContentType`).
- Type de champ (`fieldTypeIdentifier`, fourni par le cœur ou un plugin : `core.text`, `core.textarea`, `core.rich_text` via **CKEditor 5 extensible**, `core.image`, `core.file`, `core.date`, `core.datetime`, `core.integer`, `core.float`, `core.boolean`, `core.select`, `core.slug`, `core.email`, `core.url`, `core.color`, `core.geo_point`, `core.json`, `core.content_relation`, `core.location_relation`, `core.repeater` — catalogue détaillé dans [`docs/09-field-types-and-richtext.md`](./09-field-types-and-richtext.md)).
- Contraintes : requis (`isRequired`), traduisible (`isTranslatable`), indexable (`isSearchable`), configuration spécifique validée par le schéma Zod du `FieldType`.

### 3.2 `Content`, `ContentVersion` et Traductions (i18n)

- **`Content`** : entité logique stable (UUID). Porte son `contentTypeId`, son `ownerId`, sa `sectionId`, sa référence vers sa **`mainLocationId`**, son numéro de version courante et son état global (`DRAFT`, `PUBLISHED`, `ARCHIVED`, `TRASHED`).
- **`ContentVersion`** : instantané immuable (une fois publié ou archivé) d'un contenu :
  - Numéro de version incrémental (`versionNo`).
  - Statut : `DRAFT` | `IN_REVIEW` | `APPROVED` | `PUBLISHED` | `ARCHIVED`.
  - Auteur de la version, dates de création/modification/publication, notes de version.
- **`ContentTranslation`** : ensemble des valeurs de champs pour une `(contentVersionId, languageCode)` donnée (ex. `fr-FR`, `en-US`).
  - Les champs non traduisibles (`isTranslatable = false`) sont partagés à travers les langues d'une même version.
  - Un contenu peut être traduit partiellement (seules les langues publiées sont exposées sur la Delivery API).

### 3.3 `Location` (Arbre de nœuds)

Une **`Location`** représente un **emplacement dans l'arbre unique du CMS**.
L'initialisation système crée par défaut **4 nœuds racines canoniques** (traduits `fr-FR` et `en-US`) adossés à **3 sections systèmes** (`content`, `users`, `media`) :

| Nœud (`Location`) | Chemin  | `ContentType` | Nom `fr-FR` / `en-US`        | Section   | Rôle                                                                                                                                                                                  |
| :---------------- | :------ | :------------ | :--------------------------- | :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Nœud 1**        | `/1/`   | `folder`      | **Racine** / **Root**        | `content` | Racine technique unique de l'arbre (`depth = 0`).                                                                                                                                     |
| **Nœud 2**        | `/1/2/` | `user_group`  | **Utilisateurs** / **Users** | `users`   | Racine des **Groupes d'utilisateurs** (`user_group`) et **Utilisateurs** (`user`). Permet d'associer des rôles aux groupes (hérités par les membres) ou directement aux utilisateurs. |
| **Nœud 3**        | `/1/3/` | `folder`      | **Médias** / **Media**       | `media`   | Racine de la **Médiathèque** : permet de créer dossiers et contenus médias (`image`, `file`, `video`).                                                                                |
| **Nœud 4**        | `/1/4/` | `site_root`   | **Contenu** / **Content**    | `content` | Racine éditoriale par défaut du site principal (liée au `Site` par défaut et au design `default_site`).                                                                               |

- Chaque `Location` référence :
  - un `parentId` (sauf la racine),
  - un `contentId` (le contenu affiché à cet emplacement),
  - un chemin matérialisé (`pathString`, ex. `/1/2/15/42/`) et une profondeur (`depth`),
  - des paramètres d'affichage : `priority` (ordre manuel), `sortField`, `sortOrder`,
  - des indicateurs de visibilité :
    - `hidden` : masqué explicitement par un éditeur,
    - `invisible` : masqué automatiquement par héritage lorsqu'un ancêtre est `hidden`.
- **Multi-placement** : un même `Content` peut être rattaché à plusieurs `Locations` (par exemple un article publié dans `/actualites/tech` **et** mis en avant dans `/accueil/a-la-une`).
  - Une et une seule `Location` est désignée comme **`mainLocation`** (utilisée pour l'URL canonique et le fil d'Ariane par défaut).
  - La mise à jour du `Content` est immédiatement répercutée sur toutes ses `Locations`.
  - Supprimer une `Location` secondaire ne supprime pas le `Content` ; supprimer la dernière `Location` envoie le `Content` en corbeille (ou bloque si non autorisé).

### 3.4 `UrlAlias` (Routage sémantique & i18n)

- Chaque `Location` dispose d'un ou plusieurs **URL alias par langue et par site** (ex. `/fr/actualites/mon-article` et `/en/news/my-article`).
- Le changement de slug ou le déplacement d'une `Location` crée automatiquement un **alias historique (redirection 301)** afin de préserver le SEO et éviter les liens cassés.

### 3.5 `Section`

Une **`Section`** est une étiquette transversale (indépendante de l'arbre) permettant de cloisonner les permissions ou la diffusion (ex. `Standard`, `Médias`, `Extranet Privé`, `Archive Légale`).

### 3.6 `Site` (Multi-sites)

Le CMS supporte le **multi-sites natif** à partir d'un seul arbre :

- Chaque `Site` définit :
  - un `rootLocationId` (la branche racine visible par ce site),
  - un **`designId`** (le `Design` hiérarchique de thèmes appliqué au site),
  - ses domaines/hôtes autorisés (`hostnames`) ou préfixes de chemin,
  - ses langues actives et sa langue par défaut (avec stratégie de fallback configurable),
  - sa configuration publique (métadonnées par défaut, webhooks de revalidation Next.js).
- L'API Delivery empêche strictement la résolution d'une `Location` située en dehors du sous-arbre `rootLocationId` du site interrogé.

### 3.7 `Theme` et `Design` (Système de thèmes hiérarchique)

- **`Theme`** : ensemble modulaire de templates/composants (layouts, vues de contenus, templates par défaut des champs `FieldTypes`, éléments d'interface UI) et de Design Tokens CSS.
  - Un **thème par défaut (`core.default`)** s'applique universellement à n'importe quel `ContentType` et fournit des templates par défaut pour chaque `FieldType` et chaque élément d'interface.
  - Le **thème Back-office (`core.admin`)** étend `core.default` pour offrir l'ergonomie d'administration tout en réutilisant le même moteur.
- **`Design`** : configuration nommée qui **regroupe plusieurs thèmes appliqués de manière hiérarchique** (chaîne de résolution du thème le plus prioritaire jusqu'au fallback garanti `core.default`), plus d'éventuelles surcharges de Design Tokens validées.
  - Chaque `Site` est associé à un `Design` (et le Back-office possède son propre `Design` système personnalisable).

---

## 4. Fonctionnalités détaillées du périmètre v1

### 4.1 Gestion de l'arbre et des contenus

- Navigation fluide dans l'arbre de `Locations` (lazy loading par niveau, fil d'Ariane, compteurs d'enfants).
- Création d'un contenu à une `Location` donnée (choix du `ContentType` autorisé).
- Édition dynamique générée automatiquement depuis les `FieldDefinitions`.
- Gestion multi-locations : ajouter une `Location` secondaire, changer la `mainLocation`, déplacer un sous-arbre (`moveSubtree`), copier un contenu ou un sous-arbre, masquer/afficher une branche, corbeille et restauration.
- Tri des enfants (priorité manuelle, date de publication, titre, date de modification).

### 4.2 Versioning et historique

- Création de brouillons (`DRAFT`) sans impacter la version `PUBLISHED` en ligne.
- Historique complet des versions avec comparaison (diff) des champs entre deux versions.
- Restauration (création d'un nouveau brouillon à partir d'une ancienne version archivée).
- Prévisualisation sécurisée d'un brouillon via jeton signé à durée de vie courte.

### 4.3 Multi-langue (i18n)

- Catalogue de langues configurables au niveau plateforme et activables par site.
- Traduction d'un contenu à partir d'une langue source (copie initiale optionnelle).
- Gestion des URL alias localisés et génération des balises `hreflang` côté Front public.

### 4.4 Workflow éditorial multi-étapes

- Cycle par défaut : `DRAFT` -> `IN_REVIEW` -> `APPROVED` -> `PUBLISHED` (avec transitions de retour : `IN_REVIEW` -> `DRAFT` avec commentaire de rejet, `PUBLISHED` -> `ARCHIVED`).
- Workflows configurables par `ContentType` ou par `Site` (via un moteur d'états déclaratif).
- Chaque transition exige une permission spécifique et est enregistrée dans l'historique du contenu et dans l'audit log.
- Publication programmée (`publishAt` / `unpublishAt`) gérée par un worker sécurisé.

### 4.5 Médiathèque sécurisée

- Les médias sont des contenus à part entière (ex. `ContentType` `image`, `document`, `video`) rangés dans une branche dédiée de l'arbre (`Locations` sous `/Médias/...`), bénéficiant ainsi nativement des **permissions par sous-arbre**, des métadonnées traduisibles (`alt`, légende, crédits) et du versioning.
- Upload sécurisé avec vérification des _magic bytes_, rejet des formats dangereux, ré-encodage et suppression EXIF des images (`sharp`), génération de variantes responsives (WebP/AVIF, thumbnails) à la demande ou en asynchrone.
- Stockage abstrait par adaptateur (Système de fichiers hors webroot en dev, S3-compatible / MinIO en prod).

### 4.6 Permissions fines (RBAC + ABAC par sous-arbre)

- Attribution de **Rôles** à des Utilisateurs ou Groupes d'utilisateurs (héritage automatique sur tout le sous-arbre sous `/1/2/`).
- Un Rôle agrège des **Politiques (`Policies`)** définies par `(module, action, limitations)` :
  - Exemple : `site:login` limité à `section = [content]` (attribué par défaut au rôle **`anonymous`** lié au groupe **`Anonyme`** contenant l'utilisateur **`Anonyme`**, unique compte système qui **ne génère aucune session** mais gouverne l'accès public en lecture au site web par défaut).
  - Exemple : `content:edit` limité à `subtree = /1/4/`, `contentType = [article, page]`, `language = [fr-FR]`.
  - Exemple : `location:move` limité à `subtree = /1/4/`.
  - Exemple : `workflow:approve` limité à `section = [content]`.
- Modèle **Deny by default** : toute action non explicitement autorisée par une politique est refusée côté serveur.

### 4.7 Journal d'audit & sécurité avancée

- Enregistrement immuable (append-only) de toutes les opérations sensibles : connexions/échecs, activation 2FA, création/modification/suppression de rôles ou politiques, publications, suppressions, déplacements de sous-arbres, gestion des clés API et plugins.
- Consultation filtrable et exportable (JSON/CSV) dans le Back-office pour les administrateurs autorisés.
- Authentification à deux facteurs (**2FA / TOTP** compatible RFC 6238 avec codes de récupération).

### 4.8 API Headless séparée

- **Admin Management API (`/api/v1/admin/*`)** : CRUD complet, brouillons, arbre complet (y compris nœuds cachés), gestion des utilisateurs, rôles, types de contenus, workflow, audit.
- **Public Delivery API (`/api/v1/delivery/*`)** : lecture seule, résolutions par URL alias ou `locationId`, uniquement contenus `PUBLISHED` et `Locations` visibles (`hidden = false AND invisible = false`) appartenant au `Site` courant, réponses optimisées et cacheables (ETag / Cache-Control).
- Documentation OpenAPI 3.1 générée automatiquement depuis les schémas Zod.

---

## 5. Découpage en jalons (Roadmap fonctionnelle)

| Jalon  | Intitulé                                           | Objectif livrable                                                                                                                                                                                     |
| :----- | :------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M0** | **Fondations & Socle Sécurité**                    | Monorepo `pnpm`, TypeScript strict, Docker Compose (PostgreSQL + Redis), CI/CD sécurité, Fastify core, Drizzle ORM, Pino logging sécurisé.                                                            |
| **M1** | **Core Content/Location & Auth/RBAC**              | Schéma BDD complet, Auth sécurisée (Argon2id, cookies HttpOnly, refresh rotation, 2FA), moteur RBAC/ABAC par sous-arbre, CRUD `ContentType`, `Content`, `Location` et opérations d'arbre + Audit log. |
| **M2** | **Back-office Admin React (MVP)**                  | Application React/Vite sécurisée, connexion/2FA, explorateur d'arbre de `Locations`, éditeur dynamique de `ContentTypes` et `Contents`, gestion multi-locations, gestion rôles/utilisateurs.          |
| **M3** | **Versioning, i18n, Médiathèque & Workflow**       | Historique/diff/restauration de versions, traductions & URL alias i18n + redirections 301, médiathèque sécurisée (`sharp` + stockage S3/local), workflow multi-étapes & publication programmée.       |
| **M4** | **Multi-sites, Plugin SDK & Front public Next.js** | Gestion des `Sites` (multi-racines), Delivery API cacheable, Plugin SDK back + front (avec plugins de démonstration), Front public de référence Next.js (SSR/ISR + prévisualisation).                 |
| **M5** | **Hardening, Tests Sécurité & Mise en Production** | Suite complète de tests sécurité (IDOR, XSS, CSRF, RBAC bypass), audit OWASP ASVS, observabilité, optimisation des requêtes d'arbre et guide de déploiement production.                               |
