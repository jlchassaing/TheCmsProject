# 09 — Types de Champs (`FieldTypes`) & Éditeur Texte Riche (CKEditor 5)

## 1. Principe général des `FieldTypes`

Dans **TheCmsProject**, un `ContentType` est assemblé à partir de **`FieldDefinitions`** référençant des **`FieldTypes`** enregistrés dans le `FieldTypeRegistry` (via `@cms/plugin-sdk`).

Chaque `FieldType` fournit **quatre contrats unifiés** :

1. **Schéma de configuration (`settingsSchema`)** : valide les options configurables sur la `FieldDefinition` (ex. longueur max, boutons CKEditor activés, formats d'image autorisés).
2. **Schéma de valeur & validation serveur (`valueSchema` + `validateAndSanitize`)** : garantit l'intégrité métier et la sécurité avant toute persistance en base.
3. **Composants Back-office (`Input`, `Preview`, `Settings`)** : enregistrés dans le `FieldTypeUiRegistry` (et stylés via `@cms/theme-admin`).
4. **Template d'affichage par défaut (`field.<identifier>`)** : fourni par le thème universel **`core.default`** et surchargeable par n'importe quel thème dans un `Design`.

---

## 2. Catalogue des `FieldTypes` officiels (`@cms/field-types`)

### 2.1 Champs textuels et éditoriaux

| Identifiant          | Libellé                  | Usage & Valeur stockée                                                   | Options (`settings`) principales                                                            |
| :------------------- | :----------------------- | :----------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ |
| **`core.text`**      | Texte court              | Titre, sous-titre, libellé (`string` monoligne)                          | `minLength`, `maxLength`, `pattern` (regex validée sans ReDoS), `placeholder`               |
| **`core.textarea`**  | Bloc de texte            | Texte brut multiligne sans formatage HTML (`string`)                     | `minLength`, `maxLength`, `rows`                                                            |
| **`core.rich_text`** | Texte riche (CKEditor 5) | Contenu éditorial riche (HTML strictement validé & purifié côté serveur) | `profile`, `toolbar` (boutons activés/désactivés), `extensions`, `tableConfig`, `maxLength` |
| **`core.slug`**      | Slug / Segment URL       | Identifiant URL normalisé (`^[a-z0-9-]+$`)                               | `sourceField` (auto-génération depuis un champ titre), `maxLength`                          |

### 2.2 Médias et fichiers

| Identifiant      | Libellé | Usage & Valeur stockée                                                                                       | Options (`settings`) principales                                                                                 |
| :--------------- | :------ | :----------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| **`core.image`** | Image   | Référence vers un `media_asset` image + métadonnées locales (`mediaAssetId`, `alt`, `caption`, `focalPoint`) | `allowedMimeTypes` (sous-ensemble de l'allowlist serveur), `maxSizeBytes`, `minWidth`, `minHeight`, `requireAlt` |
| **`core.file`**  | Fichier | Référence vers un `media_asset` document (`mediaAssetId`, `label`, `downloadMode`)                           | `allowedMimeTypes` (ex. `application/pdf`, bureautique), `maxSizeBytes`                                          |

### 2.3 Dates, nombres et types structurés

| Identifiant          | Libellé         | Usage & Valeur stockée                                                          | Options (`settings`) principales                                                                                                    |
| :------------------- | :-------------- | :------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| **`core.date`**      | Date            | Date calendaire sans heure (`YYYY-MM-DD`)                                       | `minDate`, `maxDate`, `defaultToToday`                                                                                              |
| **`core.datetime`**  | Date et heure   | Horodatage ISO 8601 stocké en UTC + fuseau d'affichage (`{ isoUtc, timezone }`) | `minDateTime`, `maxDateTime`, `defaultTimezone`                                                                                     |
| **`core.integer`**   | Nombre entier   | Quantité, ordre, année (`number` entier sûr)                                    | `min`, `max`, `step`                                                                                                                |
| **`core.float`**     | Nombre décimal  | Prix, mesure, ratio (`number`)                                                  | `min`, `max`, `precision`                                                                                                           |
| **`core.boolean`**   | Booléen         | Interrupteur oui/non (`boolean`)                                                | `defaultValue`, `displayStyle` (`switch` / `checkbox`)                                                                              |
| **`core.select`**    | Liste de choix  | Choix simple ou multiple (`string \| string[]`)                                 | `options` (`[{ value, label }]`), `multiple`, `minSelected`, `maxSelected`                                                          |
| **`core.email`**     | Adresse e-mail  | E-mail validé et normalisé (`string`)                                           | `allowedDomains` (optionnel)                                                                                                        |
| **`core.url`**       | Lien / URL      | URL + libellé optionnel (`{ href, label, openInNewTab }`)                       | `allowedProtocols` (allowlist stricte : `https:`, `http:`, `mailto:`, `tel:`, chemin relatif `/` ; `javascript:` toujours interdit) |
| **`core.color`**     | Couleur         | Couleur validée (`#RRGGBB` / `oklch`)                                           | `palette` (choix restreint aux tokens du Design optionnel)                                                                          |
| **`core.geo_point`** | Coordonnées GPS | `{ latitude, longitude }` (bornés `-90..90` / `-180..180`)                      | `defaultCenter`                                                                                                                     |
| **`core.json`**      | Données JSON    | Objet structuré pour intégrations techniques (`Record<string, unknown>`)        | `maxDepth`, `maxSizeBytes`                                                                                                          |

### 2.4 Relations CMS et structures composées

| Identifiant                  | Libellé                       | Usage & Valeur stockée                                               | Options (`settings`) principales                                                                    |
| :--------------------------- | :---------------------------- | :------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **`core.content_relation`**  | Relation de contenu           | Lien vers 1..N `Contents` (`contentIds: uuid[]`)                     | `multiple`, `allowedContentTypes`, `minItems`, `maxItems`                                           |
| **`core.location_relation`** | Relation de nœud (`Location`) | Lien vers 1..N `Locations` de l'arbre (`locationPublicIds: uuid[]`)  | `multiple`, `rootLocationPublicId` (sous-arbre autorisé), `allowedContentTypes`                     |
| **`core.repeater`**          | Collection répétable          | Liste ordonnée de sous-objets typés (ex. FAQ, étapes, liens de menu) | `subFields` (`FieldDefinition[]` sans imbrication infinie, `maxDepth <= 2`), `minItems`, `maxItems` |

---

## 3. Architecture du champ `core.rich_text` avec CKEditor 5

### 3.1 Intégration et modularité

Le champ `core.rich_text` s'appuie sur **CKEditor 5** (`ckeditor5` + `@ckeditor/ckeditor5-react`), encapsulé dans une couche d'abstraction dédiée (`@cms/richtext-ckeditor`) afin de garantir :

- Une configuration déclarative simple pour les administrateurs et développeurs.
- Une **extensibilité native** (ajout de boutons, plugins CKEditor et personnalisation des éléments natifs comme les tableaux).
- Une **synchronisation stricte** entre les outils activés dans l'éditeur et le validateur de sécurité côté serveur.

```mermaid
flowchart LR
    FieldDef["FieldDefinition.settings\n(profile + toolbar + overrides)"] --> ConfigBuilder["CKEditor Config Builder\n(Admin React)"]
    ExtReg["RichTextExtensionRegistry\n(Plugins & Customizations)"] --> ConfigBuilder
    ExtReg --> ServerValidator["Validateur & Sanitizer HTML\n(API Core Serveur)"]
    FieldDef --> ServerValidator
    ConfigBuilder --> Editor["CKEditor 5\n(Interface Éditeur)"]
    Editor -- "HTML soumis" --> ServerValidator
    ServerValidator -- "HTML vérifié & purifié" --> PG["PostgreSQL\n(content_translations.fields)"]
```

### 3.2 Activation / désactivation simple des boutons (Profils & Surcharges)

Un administrateur ou développeur peut contrôler finement les outils disponibles à **deux niveaux** :

1. **Profils prédéfinis ou personnalisés** (déclarés dans la configuration du projet) :
   - `minimal` : `['bold', 'italic', 'link', 'undo', 'redo']`
   - `standard` : `['heading', '|', 'bold', 'italic', 'underline', 'link', 'bulletedList', 'numberedList', 'blockQuote', '|', 'insertTable', '|', 'undo', 'redo']`
   - `full` : inclut en plus les médias CMS, alignements, blocs personnalisés et options avancées de tableau.
2. **Personnalisation par champ (`FieldDefinition.settings`)** :
   - Choix d'un `profile` de base,
   - `enableToolbarItems: string[]` (ajout de boutons supplémentaires),
   - `disableToolbarItems: string[]` (retrait rapide de boutons spécifiques pour ce champ, ex. désactiver `insertTable` sur un champ `chapo`).

### 3.3 Extensibilité développeur (`RichTextExtensionRegistry`)

Un développeur construisant un site avec **TheCmsProject** peut étendre CKEditor 5 via un plugin déclarant la capacité **`richtext:extend`**.

Deux cas d'usage de premier rang sont pris en charge nativement :

#### A. Ajouter un bouton personnalisé avec son comportement

```typescript
import type { RichTextExtension } from '@cms/plugin-sdk';

/**
 * Extension ajoutant un bouton "Encadré (Callout)" dans CKEditor 5
 * et déclarant en parallèle sa liste blanche de validation serveur.
 */
export const calloutExtension: RichTextExtension = {
  id: 'acme.callout',
  toolbarItems: ['insertCallout'],
  // Plugin CKEditor 5 (bouton UI, commande, schéma modèle, conversion upcast/downcast)
  ckeditorPlugins: [CalloutCkPlugin],
  // Personnalisation optionnelle de la config CKEditor fusionnée
  ckeditorConfig: {
    callout: { variants: ['info', 'warning', 'tip'] },
  },
  // OBLIGATOIRE : contrat de validation serveur synchronisé
  serverHtmlSchema: {
    allowedTags: ['div'],
    allowedAttributes: {
      div: ['data-cms-callout'],
    },
    allowedClasses: {
      div: ['cms-callout', 'cms-callout--info', 'cms-callout--warning', 'cms-callout--tip'],
    },
    attributeValidators: {
      'data-cms-callout': (val) => ['info', 'warning', 'tip'].includes(val),
    },
  },
};
```

#### B. Personnaliser un élément existant (ex. les tableaux `Table`)

Le développeur peut surcharger la configuration d'un outil natif (comme `Table`, `Heading`, `Link`) via `extendNativeElement` :

- Ajouter ou retirer des boutons dans la barre contextuelle du tableau (`tableColumn`, `tableRow`, `mergeTableCells`, `tableProperties`, `tableCellProperties`, boutons custom ex. `toggleStripedTable`).
- Définir les classes CSS autorisées sur `<table>`, `<thead>`, `<td>`, `<th>` (ex. `table-striped`, `table-compact`, `table-bordered`).
- Restreindre les propriétés autorisées (ex. interdire les couleurs arbitraires inline au profit de classes CSS liées aux Design Tokens du thème).
- Déclarer les attributs/classes correspondants dans `serverHtmlSchema` afin que le validateur serveur accepte exactement ces personnalisations et rien d'autre.

---

## 4. Pipeline de validation & sécurité serveur (`core.rich_text`)

> **Règle de sécurité absolue** : CKEditor 5 s'exécute dans le navigateur ; un attaquant peut contourner l'éditeur et envoyer directement du HTML arbitraire à l'API `POST`/`PUT`. **Le serveur ne fait jamais confiance au HTML reçu.**

Avant tout enregistrement en base de données (brouillon ou publication), le `RichTextServerValidator` exécute le pipeline suivant :

1. **Construction dynamique de la liste blanche effective** :
   - À partir du `profile` + `enableToolbarItems` / `disableToolbarItems` de la `FieldDefinition` et des `serverHtmlSchema` des `RichTextExtensions` actives pour ce champ.
   - Exemple : si `insertTable` est désactivé sur un champ, les balises `<table>`, `<tr>`, `<td>`, `<th>` ne figurent **pas** dans la liste blanche de ce champ.
2. **Analyse DOM / AST HTML côté serveur** :
   - Parsing HTML conforme HTML5 (pas de regex fragiles !).
   - Vérification stricte de chaque nœud :
     - **Balises** : uniquement celles présentes dans `allowedTags`. Rejet absolu de `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<svg>`, `<math>`, `<form>`, `<input>`, `<meta>`, `<link>`, `<base>`.
     - **Attributs** : uniquement ceux déclarés dans `allowedAttributes` pour la balise donnée. Rejet systématique de tout gestionnaire d'événement (`on*`), `srcdoc`, `formaction`, etc.
     - **Classes CSS** : filtrées par allowlist exacte (`allowedClasses`).
     - **Styles inline** : **interdits par défaut** (privilégier les classes sémantiques liées aux thèmes). Si explicitement activés sur un élément (ex. `text-align` ou `width` sur `<td>`), seules les propriétés et valeurs validées par regex strict sont autorisées (rejet `expression(`, `url(`, `var(` non autorisé).
     - **URLs (`href`, `src`)** : normalisation et validation stricte du protocole (`https:`, `http:`, `mailto:`, `tel:` ou chemin relatif `/`). Tout `javascript:`, `vbscript:` ou `data:` est bloqué.
     - **Liens externes (`target="_blank"`)** : injection forcée de `rel="noopener noreferrer"`.
3. **Politique de rejet & traçabilité sécurité** :
   - Si des balises ou attributs **manifestement dangereux** (`<script>`, `on*`, `javascript:`) sont détectés : **rejet immédiat `422 ValidationError`** avec détail structuré + enregistrement d'un événement **`security.richtext_injection_blocked`** dans `audit_logs`.
   - Pour les scories bénignes issues d'un copier-coller bureautique (Word / Google Docs : `<span>` vides, attributs `mso-*`), le validateur applique la **sanitization stricte en liste blanche** selon la politique configurée sur le champ (`mode: 'reject' | 'sanitize'`, avec rejet systématique des payloads XSS actifs dans tous les modes).
4. **Rendu côté Front public (Next.js) — Défense en profondeur** :
   - Le template par défaut `field.core.rich_text` du thème `core.default` rend uniquement du HTML déjà validé en base, encadré par la **CSP stricte** du site, et permet optionnellement une conversion HTML -> composants React sécurisés (ex. pour hydrater des blocs CMS intégrés ou des liens Next.js `<Link>`).
