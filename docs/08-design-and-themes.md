# 08 — Moteur de Designs & Thèmes Hiérarchiques

## 1. Vision et principes directeurs

Le système d'affichage de **TheCmsProject** repose sur une séparation claire entre deux concepts complémentaires (inspirée des architectures Design Engine matures) :

1. **Le `Theme` (brique technique réutilisable)** : un module qui définit tout ou partie de l'apparence d'une interface — **templates/composants React** (layouts, vues de contenus, templates de champs, éléments d'UI) et **Design Tokens** (variables CSS sémantiques).
2. **Le `Design` (configuration hiérarchique d'assemblage)** : une pile ordonnée de thèmes appliquée à un **`Site`** (ou au **Back-office**) permettant de combiner et surcharger progressivement l'apparence sans duplication de code.

### Garanties clés

- **Thème par défaut universel (`core.default`)** : il existe toujours un thème par défaut en bout de chaîne capable de rendre **n'importe quel `ContentType`** (y compris un type créé dynamiquement par un administrateur) ainsi que **tous les `FieldTypes`** et éléments d'interface standards.
- **Personnalisation granulaire de toute l'interface** : n'importe quel élément (un layout de page, un fil d'Ariane, un rendu de `Content` en mode `full`/`card`/`line`, un `FieldType` précis, ou même un champ spécifique d'un `ContentType` donné) peut être surchargé par un thème sans toucher au reste.
- **Héritage du Back-office (`core.admin`)** : le Back-office dispose de son propre thème `core.admin` qui **étend `core.default`**, et est piloté par un design dédié (`admin_design`) lui-même personnalisable (ex. branding entreprise / marque blanche).
- **Application hiérarchique par `Site`** : chaque `Site` est associé à un `Design` regroupant 1..N thèmes évalués dans un ordre de priorité explicite.

---

## 2. Hiérarchie et résolution (Fallback Chain)

```mermaid
flowchart TB
    Site["Site\n(ex: Corporate FR)"] --> Design["Design\n(ex: corporate_winter)"]
    Design --> T1["1. Thème campagne\n(acme.winter-accent)\nPriorité haute"]
    T1 -- "si non trouvé" --> T2["2. Thème marque\n(acme.corporate)"]
    T2 -- "si non trouvé" --> T3["3. Thème par défaut\n(core.default)\nFallback universel garanti"]

    AdminApp["Back-office Admin"] --> AdminDesign["Design Admin\n(admin_design)"]
    AdminDesign --> A1["1. Thème branding admin (optionnel)\n(acme.admin-brand)"]
    A1 -- "si non trouvé" --> A2["2. Thème Back-office\n(core.admin)"]
    A2 -- "étend / fallback" --> T3
```

### 2.1 Ordre de résolution des templates / composants

Le moteur `@cms/theme-engine` résout un composant de manière **déterministe et mémoïsée** :

1. Il construit la **chaîne effective de thèmes** en aplatissant la liste ordonnée du `Design` (et l'éventuelle relation `extends` de chaque thème), en dédupliquant et en garantissant toujours `core.default` en dernière position.
2. Il parcourt cette chaîne du thème **le plus prioritaire** au **moins prioritaire** (`core.default`).
3. Pour chaque thème, il cherche du sélecteur **le plus spécifique** au **plus générique** :

| Catégorie                       | Ordre de recherche dans un thème (du plus spécifique au plus générique)                                                                        | Exemple concret                                                                                      |
| :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| **Vue de `Content`**            | 1. `content.{viewType}.{contentType}`<br>2. `content.{viewType}.default`                                                                       | `content.full.article` -> `content.full.default`                                                     |
| **Template de champ (`Field`)** | 1. `field.{fieldType}.{contentType}.{fieldIdentifier}`<br>2. `field.{fieldType}.{contentType}`<br>3. `field.{fieldType}`<br>4. `field.default` | `field.core.text.article.title` -> `field.core.text.article` -> `field.core.text` -> `field.default` |
| **Layout / Structure**          | `layout.{slot}`                                                                                                                                | `layout.shell`, `layout.header`, `layout.footer`, `layout.error.404`                                 |
| **Élément d'interface (UI)**    | `ui.{component}`                                                                                                                               | `ui.breadcrumb`, `ui.navigation`, `ui.pagination`, `ui.card`, `ui.tree-node`                         |

> **Conséquence directe** : lorsqu'un administrateur crée un nouveau `ContentType` `evenement` sans qu'aucun développeur n'ait encore écrit `content.full.evenement`, le moteur résout automatiquement `content.full.default` (issu du thème le plus prioritaire ou de `core.default`), qui parcourt les champs définis sur `evenement` et les rend chacun via leur template de champ (`field.core.text`, `field.core.datetime`, `field.core.rich_text`, etc.).

### 2.2 Fusion hiérarchique des Design Tokens (CSS)

À l'inverse de la résolution de composants (premier trouvé), les **Design Tokens** (variables CSS sémantiques : `--cms-color-primary`, `--cms-font-heading`, `--cms-radius-md`, `--cms-spacing-unit`, etc.) sont **fusionnés en cascade** du thème le moins prioritaire vers le plus prioritaire, suivis en dernier lieu par les éventuelles surcharges configurées sur le `Design` en base de données :

```text
core.default (tokens)
  -> thème intermédiaire (ex: acme.corporate ou core.admin)
    -> thème prioritaire (ex: acme.winter-accent)
      -> design.token_overrides (validés Zod en BDD)
```

---

## 3. Architecture des packages

| Package                                             | Rôle                                                                                                                                                                                                                                                                       |
| :-------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`packages/theme-engine`** (`@cms/theme-engine`)   | Contrats TypeScript (`CmsThemeDefinition`, `DesignConfig`, `TemplateKey`), algorithme de résolution hiérarchique, fusion des Design Tokens, `<ThemeProvider>` React, hook `useThemeTemplate()`, `<ContentRenderer />`, `<FieldRenderer />` et `ErrorBoundary` de fallback. |
| **`packages/theme-default`** (`@cms/theme-default`) | Implémente le thème universel **`core.default`** : Design Tokens de référence, layouts standards, vues génériques `content.{full,card,line,embed}.default`, templates par défaut pour tous les `FieldTypes` officiels, et primitives UI.                                   |
| **`packages/theme-admin`** (`@cms/theme-admin`)     | Implémente le thème **`core.admin`** (`extends: 'core.default'`) : spécialise le shell Back-office, l'arbre de `Locations`, les barres d'outils, l'inspecteur de contenu et les templates d'édition/aperçu.                                                                |
| **Plugins thèmes externes** (`plugins/theme-*`)     | Tout plugin disposant de la capacité `theme:register` peut enregistrer un ou plusieurs thèmes utilisables dans n'importe quel `Design`.                                                                                                                                    |

### Contrat d'un thème (`@cms/theme-engine`)

```typescript
import type { CmsThemeDefinition } from '@cms/theme-engine';

/**
 * Exemple de définition d'un thème personnalisé surchargeant uniquement
 * la vue `card` des articles, le champ `title` et la couleur primaire.
 */
export const corporateTheme: CmsThemeDefinition = {
  id: 'acme.corporate',
  name: 'Corporate Theme',
  version: '1.0.0',
  extends: 'core.default',
  tokens: {
    'color-primary': '#0f4c81',
    'font-heading': '"Inter", sans-serif',
    'radius-md': '0.5rem',
  },
  templates: {
    'content.card.article': () => import('./templates/ArticleCard'),
    'field.core.text.article.title': () => import('./templates/ArticleTitleField'),
    'ui.header': () => import('./templates/CorporateHeader'),
  },
};
```

---

## 4. Intégration Back-end, Admin & Front public

- **Base de données** :
  - Table `designs` stockant `identifier`, `name`, `target` (`'site' | 'admin'`), `themes` (tableau ordonné d'identifiants de thèmes allowlistés), et `token_overrides` (`jsonb`).
  - La table `sites` référence `design_id` (FK -> `designs.id`).
- **Delivery API** :
  - Lors de la résolution d'une requête site (`/api/v1/delivery/resolve`), la réponse inclut la configuration publique du `Design` actif du site (liste ordonnée d'identifiants de thèmes + `tokenOverrides` déjà validés).
- **Front public Next.js (`apps/web`)** :
  - Lit le `Design` renvoyé par la Delivery API, initialise le `ThemeResolver` avec les thèmes chargés en lazy-loading, injecte les variables CSS de manière compatible CSP, et rend les contenus via `<ContentRenderer />` et `<FieldRenderer />`.
- **Back-office Admin (`apps/admin`)** :
  - Charge le design système `admin_design` (par défaut `['core.admin', 'core.default']`).
  - Fournit un écran d'administration **Designs & Thèmes** permettant de :
    - Visualiser les thèmes installés et leurs templates/capacités,
    - Créer/modifier un `Design` en ordonnant visuellement la pile de thèmes (drag-and-drop),
    - Ajuster les Design Tokens autorisés avec aperçu immédiat,
    - Associer un `Design` à chaque `Site` (ou personnaliser `admin_design`).

---

## 5. Exigences de sécurité spécifiques au moteur de thèmes

1. **Zéro exécution de code uploadé (anti-SSTI / anti-RCE)** : les thèmes sont des modules TypeScript/React déclarés dans l'allowlist serveur/build (comme les plugins). Aucun template exécutable (JS, JSX, HTML brut arbitraire) ne peut être téléversé depuis l'interface web.
2. **Validation stricte des `themes` d'un `Design`** : l'API Admin rejette toute référence à un identifiant de thème non enregistré dans le registre officiel (`allowlist`), ainsi que les cycles dans `extends`.
3. **Prévention de l'injection CSS (`token_overrides`)** :
   - Seules des clés de tokens prédéfinies (allowlist stricte) sont acceptées.
   - Chaque valeur est validée par regex/Zod strict selon son type (couleur hex/rgb/hsl/oklch, longueur CSS numérique + unité autorisée, police issue d'une allowlist).
   - Rejet impératif de tout motif dangereux (`url(`, `@import`, `expression(`, `;`, `{`, `}`, `</style`).
4. **Compatibilité CSP stricte** : les variables CSS générées respectent la Content-Security-Policy (via nonce serveur côté Next.js ou feuille générée de façon sûre, jamais d'injection HTML brute).
5. **Résilience par `ErrorBoundary`** : toute erreur d'exécution dans un template d'un thème surchargé est capturée proprement, journalisée côté serveur/monitoring et bascule automatiquement sur le template du thème parent ou `core.default` sans exposer de stack trace au visiteur.
6. **Gouvernance RBAC & Audit** : la création/modification d'un `Design` ou son affectation à un `Site` requiert des politiques dédiées (`design:manage`, `site:configure`) et génère une entrée dans `audit_logs`.
