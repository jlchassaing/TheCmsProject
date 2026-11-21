# 04 — Architecture Modulaire & Système de Plugins

## 1. Philosophie : "Core minimal, tout est module"

La modularité n'est pas un ajout tardif : elle structure le cœur même de **TheCmsProject**.
Pour garantir la qualité du SDK, **les briques de base du CMS** (comme les `FieldTypes` standards `text`, `rich_text`, `media_relation`, `content_relation`) sont implémentées **en utilisant exactement le même `@cms/plugin-sdk`** que les plugins tiers.

Un plugin peut étendre :

- **Le Back-end** (nouveaux `FieldTypes`, hooks métier, routes API isolées, adaptateurs de stockage/recherche, règles de workflow).
- **Le Back-office Admin React** (composants d'édition et de prévisualisation de champs, panneaux latéraux, actions contextuelles sur les nœuds de l'arbre, entrées de menu, thèmes d'administration, extensions **CKEditor 5** via la capacité `richtext:extend` — ajout de boutons, personnalisation d'éléments existants comme les tableaux, avec schéma de validation serveur synchronisé — voir [`docs/09-field-types-and-richtext.md`](./09-field-types-and-richtext.md)).
- **Le Front public Next.js & les Thèmes** (enregistrement de nouveaux **`Themes`** via la capacité `theme:register`, composants de rendu de contenus/champs/UI, surcharges de Design Tokens, métadonnées SEO — voir [`docs/08-design-and-themes.md`](./08-design-and-themes.md)).

---

## 2. Anatomie d'un plugin

Chaque plugin est un package TypeScript standard déclarant un **manifeste strict** validé par Zod au démarrage :

```typescript
import type { CmsPluginManifest } from '@cms/plugin-sdk';

export const manifest: CmsPluginManifest = {
  id: 'acme.seo-meta', // Identifiant unique namespacé (regex strict)
  name: 'SEO & OpenGraph Meta',
  version: '1.0.0',
  cmsVersionRange: '^1.0.0',
  capabilities: [
    // Principe du moindre privilège
    'field-type:register',
    'hook:content:beforePublish',
    'admin-ui:register',
  ],
  configSchema: seoConfigZodSchema, // Configuration validée au boot
};
```

### Principe des capacités (`capabilities`)

Un plugin ne reçoit accès qu'aux API du noyau correspondant aux **capacités qu'il déclare explicitement** :

- Un plugin qui déclare uniquement `field-type:register` ne peut pas enregistrer de routes HTTP ni lire les événements d'authentification.
- Le manifeste et les capacités actives de chaque plugin sont visibles dans l'interface Super Administrateur et tracés dans l'audit log.

---

## 3. Points d'extension Back-end

Le back-end Fastify fournit une encapsulation native idéale pour les plugins.

### 3.1 `FieldTypeRegistry`

Chaque `FieldType` implémente l'interface `FieldTypeDefinition<TValue, TSettings>` :

- `identifier`: ex. `core.rich_text` ou `acme.geo_point`.
- `settingsSchema`: schéma Zod validant la configuration dans `field_definitions.settings`.
- `valueSchema(settings)`: génère le schéma Zod validant la valeur lors de la sauvegarde/publication.
- `sanitize(value, settings)`: assainissement obligatoire côté serveur (ex. purification HTML stricte pour `rich_text`).
- `toSearchText(value)`: extraction du texte brut pour l'indexation plein texte PostgreSQL.
- `serializeForDelivery(value, context)`: transformation/résolution propre pour l'API Delivery (ex. résolution d'URL signée ou variantes média).

### 3.2 Système de Hooks (Cycle de vie)

Deux familles de hooks typés sont exposées :

| Type                                  | Exemples                                                                                     | Comportement                                                                                                                                                                                    |
| :------------------------------------ | :------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hooks bloquants (`before*`)**       | `content.beforeCreate`, `content.beforePublish`, `location.beforeMove`, `media.beforeUpload` | Exécutés séquentiellement dans le contexte de la requête. Peuvent rejeter l'opération avec une erreur métier typée (ex. validation SEO obligatoire avant publication). Timeout strict appliqué. |
| **Événements asynchrones (`after*`)** | `content.afterPublish`, `location.afterMove`, `location.afterHide`, `user.afterRoleChanged`  | Publiés de façon fiable (pattern Outbox / BullMQ) après le commit PostgreSQL. Ne bloquent jamais l'utilisateur et tolèrent les retries (ex. webhook Next.js ISR, indexation).                   |

### 3.3 Routes API de plugin

- Tout plugin autorisé (`api:routes`) monte ses routes dans un **espace de noms strictement isolé** :
  - `/api/v1/admin/plugins/:pluginId/*` (protégé par défaut par l'authentification Admin + vérification de permission `plugin:<pluginId>:<action>`).
  - `/api/v1/delivery/plugins/:pluginId/*` (lecture seule, soumis aux mêmes garde-fous CORS/rate-limit que la Delivery API).
- **Interdiction stricte** : un plugin ne peut jamais surcharger ou intercepter silencieusement une route du cœur (`/api/v1/admin/auth/*`, `/api/v1/admin/policies/*`, etc.).

---

## 4. Points d'extension Front-end (Back-office Admin React)

Le Back-office Admin utilise des **registres déclaratifs typés** initialisés au démarrage de l'application :

```mermaid
flowchart LR
    CoreAdmin["Admin Shell React"] --> FTR["FieldType UI Registry\n(Éditeur + Aperçu + Config)"]
    CoreAdmin --> TreeExt["Location Tree Actions\n(Menu contextuel sur nœud)"]
    CoreAdmin --> NavExt["Navigation & Pages\n(Routes plugins protégées)"]
    CoreAdmin --> Inspector["Content Inspector Tabs\n(ex: Onglet SEO, Traductions)"]
```

- **`FieldTypeUiRegistry`** : associe un `fieldType` à trois composants React lazy-loadés :
  1. `InputComponent` (formulaire d'édition de contenu),
  2. `PreviewComponent` (lecture seule / diff de version),
  3. `SettingsComponent` (configuration dans l'éditeur de `ContentType`).
- **Isolation des erreurs (Error Boundaries)** : chaque zone rendue par un plugin est encapsulée dans un `React ErrorBoundary` afin qu'un bug dans un plugin tiers ne plante jamais l'ensemble du Back-office.
- **Vérification de permissions UI** : les entrées de menu et actions d'un plugin ne s'affichent que si l'utilisateur courant dispose des capacités déclarées (double vérification côté API obligatoire).

---

## 5. Sécurité et gouvernance des plugins

1. **Chargement explicite (Allowlist)** : les plugins activés sont déclarés dans la configuration serveur (aucun téléchargement/exécution dynamique de code arbitraire depuis l'interface web en v1 — élimine un vecteur majeur de RCE).
2. **Validation de configuration** : tout plugin dont la configuration échoue à la validation Zod empêche un démarrage dans un état incohérent (`fail-fast`).
3. **Isolation des données** : si un plugin stocke des données propres en base, ses tables doivent être préfixées `plg_<plugin_slug>_*` et gérées via des migrations isolées.
4. **Budget d'exécution** : les hooks synchrones disposent d'un timeout configurable et d'une journalisation des performances afin d'éviter le déni de service applicatif.
