# 03 — Modèle de Données & Arbre de Nœuds

## 1. Philosophie du modèle Content / Location

La conception de la base de données PostgreSQL sépare rigoureusement :

1. **La structure (schéma)** : `content_types` et `field_definitions`.
2. **La donnée métier et ses cycles de vie** : `contents`, `content_versions` et `content_translations`.
3. **Le positionnement hiérarchique et le routage** : `locations`, `url_aliases` et `sites`.
4. **La gouvernance et la sécurité** : `sections`, `users`, `roles`, `policies`, `workflow_*`, `audit_logs`.

Cette séparation garantit :

- Qu'un **`Content`** peut être placé à **1 ou N `Locations`** sans dupliquer ses données ni casser son historique de versions.
- Que les **droits d'accès par sous-arbre** s'évaluent efficacement en une seule condition SQL sur le chemin matérialisé (`path_string`).
- Que le **multi-sites** et le **multi-langue** s'appuient naturellement sur la même structure.

---

## 2. Diagramme Entité-Relation (ER)

```mermaid
erDiagram
    CONTENT_TYPES ||--o{ FIELD_DEFINITIONS : "définit"
    CONTENT_TYPES ||--o{ CONTENTS : "type"
    SECTIONS ||--o{ CONTENTS : "classe"
    USERS ||--o{ CONTENTS : "possède"

    CONTENTS ||--o{ CONTENT_VERSIONS : "versionne"
    CONTENT_VERSIONS ||--o{ CONTENT_TRANSLATIONS : "traduit"

    CONTENTS ||--o{ LOCATIONS : "est placé à"
    LOCATIONS ||--o{ LOCATIONS : "parent de"
    LOCATIONS ||--o{ URL_ALIASES : "routé par"
    SITES }o--|| LOCATIONS : "racine (root_location)"
    SITES }o--|| DESIGNS : "utilise"
    SITES ||--o{ URL_ALIASES : "scope"

    CONTENTS ||--o{ MEDIA_ASSETS : "associe"
    MEDIA_ASSETS ||--o{ MEDIA_VARIANTS : "génère"

    USERS ||--o{ USER_ROLES : "a"
    ROLES ||--o{ USER_ROLES : "attribué à"
    ROLES ||--o{ POLICIES : "contient"
    USERS ||--o{ REFRESH_TOKENS : "sessions"
    USERS ||--o{ AUDIT_LOGS : "acteur"
```

---

## 3. Description détaillée des tables principales

### 3.1 Définition des schémas de contenu

#### `content_types`

| Colonne                     | Type           | Contraintes / Description                                                                  |
| :-------------------------- | :------------- | :----------------------------------------------------------------------------------------- |
| `id`                        | `uuid`         | PK                                                                                         |
| `identifier`                | `varchar(100)` | `UNIQUE NOT NULL` (slug snake_case, ex. `article`, `folder`, `image`)                      |
| `name`                      | `jsonb`        | Libellés traduits (`{ "fr-FR": "Article", "en-US": "Article" }`)                           |
| `description`               | `jsonb`        | Descriptions traduites                                                                     |
| `is_container`              | `boolean`      | Indique si des `Locations` enfants peuvent être créées sous ce type                        |
| `default_sort_field`        | `varchar(50)`  | Champ de tri par défaut des enfants (`priority`, `published_at`, `name`)                   |
| `default_sort_order`        | `varchar(4)`   | `ASC` ou `DESC`                                                                            |
| `allowed_child_types`       | `jsonb`        | Liste optionnelle d'identifiants de `ContentTypes` autorisés comme enfants (`null` = tous) |
| `workflow_id`               | `uuid`         | FK optionnelle vers `workflow_definitions`                                                 |
| `created_at` / `updated_at` | `timestamptz`  | Horodatage UTC                                                                             |

#### `field_definitions`

| Colonne           | Type           | Contraintes / Description                                                   |
| :---------------- | :------------- | :-------------------------------------------------------------------------- |
| `id`              | `uuid`         | PK                                                                          |
| `content_type_id` | `uuid`         | FK -> `content_types.id` (`ON DELETE CASCADE`)                              |
| `identifier`      | `varchar(100)` | Unique par `content_type_id`                                                |
| `field_type`      | `varchar(100)` | Identifiant enregistré dans le `FieldTypeRegistry` (ex. `core.rich_text`)   |
| `label`           | `jsonb`        | Libellés i18n                                                               |
| `field_group`     | `varchar(64)`  | Onglet / groupe d'affichage dans l'admin (ex. `content`, `seo`, `settings`) |
| `position`        | `integer`      | Ordre d'affichage                                                           |
| `is_required`     | `boolean`      | Champ obligatoire à la publication                                          |
| `is_translatable` | `boolean`      | Valeur spécifique par langue ou partagée                                    |
| `is_searchable`   | `boolean`      | Inclus dans l'index plein texte                                             |
| `settings`        | `jsonb`        | Options spécifiques au `FieldType` (min/max, types MIME autorisés, etc.)    |

---

### 3.2 Contenus, Versions et Traductions

#### `contents`

| Colonne              | Type          | Contraintes / Description                                         |
| :------------------- | :------------ | :---------------------------------------------------------------- |
| `id`                 | `uuid`        | PK                                                                |
| `content_type_id`    | `uuid`        | FK -> `content_types.id` (`ON DELETE RESTRICT`)                   |
| `section_id`         | `uuid`        | FK -> `sections.id` (`ON DELETE RESTRICT`)                        |
| `owner_id`           | `uuid`        | FK -> `users.id` (`ON DELETE RESTRICT`)                           |
| `main_location_id`   | `uuid`        | FK différable (`DEFERRABLE INITIALLY DEFERRED`) -> `locations.id` |
| `current_version_no` | `integer`     | Numéro de la dernière version publiée (ou courante)               |
| `status`             | `varchar(20)` | `DRAFT`, `PUBLISHED`, `TRASHED`                                   |
| `published_at`       | `timestamptz` | Date de première publication                                      |
| `modified_at`        | `timestamptz` | Date de dernière publication                                      |
| `created_at`         | `timestamptz` | Date de création                                                  |

#### `content_versions`

| Colonne                     | Type          | Contraintes / Description                                 |
| :-------------------------- | :------------ | :-------------------------------------------------------- |
| `id`                        | `uuid`        | PK                                                        |
| `content_id`                | `uuid`        | FK -> `contents.id` (`ON DELETE CASCADE`)                 |
| `version_no`                | `integer`     | Unique par `content_id`                                   |
| `status`                    | `varchar(20)` | `DRAFT`, `IN_REVIEW`, `APPROVED`, `PUBLISHED`, `ARCHIVED` |
| `workflow_state`            | `varchar(64)` | État courant dans le workflow éditorial                   |
| `creator_id`                | `uuid`        | FK -> `users.id`                                          |
| `change_note`               | `text`        | Commentaire éditorial de version                          |
| `publish_at`                | `timestamptz` | Publication programmée optionnelle                        |
| `unpublish_at`              | `timestamptz` | Dépublication programmée optionnelle                      |
| `created_at` / `updated_at` | `timestamptz` | Horodatage UTC                                            |

#### `content_translations`

| Colonne                     | Type           | Contraintes / Description                                                     |
| :-------------------------- | :------------- | :---------------------------------------------------------------------------- |
| `id`                        | `uuid`         | PK                                                                            |
| `content_version_id`        | `uuid`         | FK -> `content_versions.id` (`ON DELETE CASCADE`)                             |
| `language_code`             | `varchar(16)`  | Code BCP 47 (ex. `fr-FR`, `en-US`), unique par `content_version_id`           |
| `name`                      | `varchar(255)` | Nom calculé / titre du contenu dans cette langue                              |
| `fields`                    | `jsonb`        | Valeurs validées des champs `{ "title": "...", "body": { ... } }` (index GIN) |
| `search_vector`             | `tsvector`     | Index plein texte généré pour les champs `is_searchable = true`               |
| `created_at` / `updated_at` | `timestamptz`  | Horodatage UTC                                                                |

---

### 3.3 Arbre de Nœuds (`Locations`), Routage et Multi-sites

#### `locations`

| Colonne                     | Type                                    | Contraintes / Description                                                                      |
| :-------------------------- | :-------------------------------------- | :--------------------------------------------------------------------------------------------- |
| `id`                        | `bigint` (ou `uuid` + `tree_id bigint`) | PK (`bigint GENERATED ALWAYS AS IDENTITY` recommandé pour un `path_string` compact `/1/5/42/`) |
| `public_id`                 | `uuid`                                  | `UNIQUE NOT NULL` (exposé dans les API publiques pour éviter l'énumération séquentielle !)     |
| `parent_id`                 | `bigint`                                | FK -> `locations.id` (`NULL` uniquement pour le nœud racine `/1/`)                             |
| `content_id`                | `uuid`                                  | FK -> `contents.id` (`ON DELETE CASCADE`)                                                      |
| `path_string`               | `varchar(1024)`                         | Materialized Path, ex. `/1/2/15/42/` (`NOT NULL`, index B-Tree `varchar_pattern_ops`)          |
| `depth`                     | `integer`                               | Profondeur dans l'arbre (`0` pour la racine)                                                   |
| `priority`                  | `integer`                               | Ordre manuel parmi les frères (défaut `0`)                                                     |
| `sort_field`                | `varchar(50)`                           | Critère de tri des enfants directs                                                             |
| `sort_order`                | `varchar(4)`                            | `ASC` ou `DESC`                                                                                |
| `hidden`                    | `boolean`                               | Masqué manuellement sur ce nœud (`false` par défaut)                                           |
| `invisible`                 | `boolean`                               | Masqué effectivement (si `hidden = true` ou un ancêtre est `hidden = true`)                    |
| `created_at` / `updated_at` | `timestamptz`                           | Horodatage UTC                                                                                 |

> **Note de sécurité importante** : utiliser un `id` interne (`bigint`) pour construire un `path_string` court et ultra-rapide en indexation, tout en exposant exclusivement un **`public_id` (UUID v4/v7)** dans les API externes pour empêcher les attaques par énumération d'identifiants séquentiels.

#### Contraintes d'intégrité de l'arbre

- Un même `content_id` ne peut pas apparaître deux fois sous le **même `parent_id`** (`UNIQUE (parent_id, content_id)`).
- Une `Location` ne peut jamais devenir son propre parent ou enfant d'un de ses descendants (vérification anti-cycle dans le service + contrainte sur `path_string`).
- Une seule `Location` racine (`parent_id IS NULL`) via un index partiel unique : `CREATE UNIQUE INDEX uq_locations_root ON locations ((true)) WHERE parent_id IS NULL`.

#### `designs`

| Colonne                     | Type          | Contraintes / Description                                                                                                               |
| :-------------------------- | :------------ | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                        | `uuid`        | PK                                                                                                                                      |
| `identifier`                | `varchar(64)` | `UNIQUE NOT NULL` (ex. `default_site`, `admin_design`, `corporate_winter`)                                                              |
| `name`                      | `jsonb`       | Libellés i18n                                                                                                                           |
| `description`               | `jsonb`       | Descriptions i18n                                                                                                                       |
| `target`                    | `varchar(16)` | `'site'` ou `'admin'`                                                                                                                   |
| `themes`                    | `jsonb`       | Liste ordonnée (priorité haute -> basse) d'identifiants de thèmes allowlistés (ex. `["acme.winter", "acme.corporate", "core.default"]`) |
| `token_overrides`           | `jsonb`       | Surcharges de Design Tokens CSS validées par schéma Zod strict (anti-CSS Injection)                                                     |
| `is_system`                 | `boolean`     | Empêche la suppression des designs systèmes (`default_site`, `admin_design`)                                                            |
| `created_at` / `updated_at` | `timestamptz` | Horodatage UTC                                                                                                                          |

#### `sites`

| Colonne             | Type           | Contraintes / Description                                                       |
| :------------------ | :------------- | :------------------------------------------------------------------------------ |
| `id`                | `uuid`         | PK                                                                              |
| `identifier`        | `varchar(64)`  | `UNIQUE NOT NULL` (ex. `corporate_fr`, `blog_intl`)                             |
| `name`              | `varchar(120)` | Nom lisible                                                                     |
| `root_location_id`  | `bigint`       | FK -> `locations.id`                                                            |
| `design_id`         | `uuid`         | FK -> `designs.id` (`ON DELETE RESTRICT`, design hiérarchique appliqué au site) |
| `hostnames`         | `jsonb`        | Liste des hôtes autorisés (`["www.example.com"]`)                               |
| `default_language`  | `varchar(16)`  | Langue par défaut                                                               |
| `enabled_languages` | `jsonb`        | Langues activées pour ce site                                                   |
| `webhook_config`    | `jsonb`        | URLs de revalidation validées (secret chiffré au repos)                         |
| `is_active`         | `boolean`      | Activation du site                                                              |

#### `url_aliases`

| Colonne           | Type            | Contraintes / Description                                                    |
| :---------------- | :-------------- | :--------------------------------------------------------------------------- |
| `id`              | `uuid`          | PK                                                                           |
| `site_id`         | `uuid`          | FK -> `sites.id` (`ON DELETE CASCADE`)                                       |
| `location_id`     | `bigint`        | FK -> `locations.id` (`ON DELETE CASCADE`)                                   |
| `language_code`   | `varchar(16)`   | Langue associée                                                              |
| `path`            | `varchar(1024)` | Chemin normalisé sans trailing slash (ex. `/actualites/mon-article`)         |
| `is_canonical`    | `boolean`       | `true` pour l'URL active, `false` pour un alias historique (redirection 301) |
| `redirect_status` | `smallint`      | `null` si canonique, `301` ou `302` si historique                            |
| `created_at`      | `timestamptz`   | Date de création                                                             |

Contrainte : `UNIQUE (site_id, language_code, path)` pour garantir l'unicité d'une route sur un site donné.

---

### 3.4 Sécurité, RBAC/ABAC, Médias et Audit

#### `users`, `roles`, `policies`, `user_roles`, `group_roles`

- **`users`** : `id`, `content_id` (FK unique optionnelle -> `contents.id`, relie le compte au contenu `user` placé dans `/1/2/`), `email` (unique normalisé en minuscules), `password_hash` (Argon2id), `display_name`, `is_active`, `mfa_enabled`, `mfa_secret_encrypted`, `mfa_recovery_codes_hash`, `failed_login_attempts`, `locked_until`, `last_login_at`.
- **`refresh_tokens`** : `id`, `user_id`, `token_hash` (SHA-256, jamais stocké en clair), `family_id` (détection de réutilisation de jeton volé), `expires_at`, `revoked_at`, `user_agent`, `ip_address`.
- **`roles`** : `id`, `identifier`, `name`, `description`, `is_system`.
- **`policies`** :
  - `id`, `role_id`, `module` (issu du registre officiel : `content`, `location`, `media`, `user`, `role`, `section`, `content_type`, `design`, `site`, `workflow`, `audit`), `action` (fonction du module, ou `*`),
  - `limitations` (`jsonb`) : ex. `{ "subtreePaths": ["/1/4/"], "contentTypes": ["article"], "sectionIds": ["uuid"], "ownerOnly": false, "languages": ["fr-FR"] }`.
- **`user_roles`** : attribution directe d'un rôle à un utilisateur (`(user_id, role_id)`).
- **`group_roles`** : attribution d'un rôle à un groupe d'utilisateurs (`(group_content_id, role_id)`). Tout utilisateur placé (directement ou via multi-placement) dans le sous-arbre d'un `user_group` hérite automatiquement des rôles de ce groupe et de ses groupes ancêtres.

#### `media_assets` & `media_variants`

- **`media_assets`** : `id`, `content_id` (FK -> `contents.id`), `storage_provider` (`local`, `s3`), `storage_key` (chemin UUID aléatoire, jamais le nom d'origine), `original_filename` (assaini pour affichage), `mime_type` (détecté par _magic bytes_), `size_bytes`, `sha256_checksum`, `width`, `height`, `created_at`.
- **`media_variants`** : `id`, `media_asset_id`, `variant_name` (ex. `thumb_300`, `webp_1200`), `storage_key`, `mime_type`, `width`, `height`, `size_bytes`.

#### `audit_logs`

- Table **append-only** (aucun `UPDATE` / `DELETE` autorisé au niveau applicatif et idéalement via privilèges SQL PostgreSQL) :
  - `id` (`bigint` séquentiel), `occurred_at`, `actor_user_id`, `actor_ip`, `request_id`, `action` (ex. `location.moved`, `policy.updated`, `auth.login_failed`), `target_type`, `target_id`, `metadata` (`jsonb` nettoyé de tout secret), `status` (`SUCCESS` / `DENIED` / `FAILURE`).

---

## 4. Opérations critiques sur l'arbre de `Locations`

### 4.1 Requêtes courantes (performances garanties)

- **Tous les descendants d'un nœud `/1/2/15/`** :
  ```sql
  SELECT * FROM locations
  WHERE path_string LIKE '/1/2/15/%'
    AND id <> 15;
  ```
  _(Exploite directement l'index B-Tree avec classe d'opérateur `varchar_pattern_ops`.)_
- **Fil d'Ariane (ancêtres) d'une `Location`** : découpage de `path_string` (`/1/2/15/42/` -> `[1, 2, 15, 42]`) puis `WHERE id = ANY($1) ORDER BY depth ASC` — **O(1) sans récursion SQL**.
- **Vérification de permission sur sous-arbre** : vérifier qu'un `targetLocation.pathString.startsWith(allowedSubtreePath)` (ou en SQL `l.path_string LIKE policy_path || '%'`).

### 4.2 Déplacement de sous-arbre (`moveSubtree(sourceLocationId, targetParentId)`)

Exécuté dans une **transaction atomique** avec verrouillage (`SELECT ... FOR UPDATE` sur la racine déplacée et la cible, ou `pg_advisory_xact_lock` sur l'arbre) :

1. Vérifier les permissions (`location:move` sur la source ET `location:create_child` / `content:create` sur la cible).
2. Vérifier que la cible accepte le `ContentType` (`is_container = true` et `allowed_child_types`).
3. **Prévention de cycle** : rejeter si `targetParent.path_string` commence par `source.path_string`.
4. Recalculer `path_string` et `depth` sur le nœud source et tous ses descendants en une seule requête SQL `UPDATE`.
5. Recalculer `invisible` sur le sous-arbre déplacé selon `targetParent.invisible OR targetParent.hidden`.
6. Mettre à jour les `url_aliases` canoniques du sous-arbre et créer les redirections 301 pour les anciens chemins.
7. Écrire une entrée dans `audit_logs` et émettre l'événement `location.afterMove`.

### 4.3 Propagation de visibilité (`hideLocation` / `unhideLocation`)

- Lorsqu'un nœud passe à `hidden = true`, tous ses descendants passent à `invisible = true`.
- Lorsqu'un nœud repasse à `hidden = false`, ses descendants ne redeviennent `invisible = false` **que** s'ils n'ont aucun autre ancêtre intermédiaire avec `hidden = true` (calculé proprement en une requête SQL vérifiant l'absence d'ancêtre masqué).
