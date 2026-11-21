import type { ZodType } from 'zod';

/**
 * Liste exhaustive des capacités déclarables par un plugin CMS.
 *
 * @security Principe du moindre privilège : un plugin ne reçoit accès qu'aux
 *           points d'extension correspondant à ses capacités déclarées.
 */
export type PluginCapability =
  | 'field-type:register'
  | 'richtext:extend'
  | 'theme:register'
  | 'hook:content:beforeCreate'
  | 'hook:content:beforePublish'
  | 'hook:content:afterPublish'
  | 'hook:location:beforeMove'
  | 'hook:location:afterMove'
  | 'api:admin-routes'
  | 'api:delivery-routes'
  | 'admin-ui:register';

/**
 * Manifeste déclaratif obligatoire de tout plugin TheCmsProject.
 */
export interface CmsPluginManifest {
  /** Identifiant unique namespacé (ex. `acme.seo-meta`). */
  readonly id: string;
  /** Nom lisible du plugin. */
  readonly name: string;
  /** Version SemVer du plugin. */
  readonly version: string;
  /** Plage SemVer du noyau CMS supportée. */
  readonly cmsVersionRange: string;
  /** Capacités explicitement demandées par le plugin. */
  readonly capabilities: readonly PluginCapability[];
  /** Schéma Zod optionnel validant la configuration du plugin au démarrage. */
  readonly configSchema?: ZodType;
}

/**
 * Contrat d'un `FieldType` modulaire utilisable dans les `ContentTypes`.
 *
 * Les types officiels (`@cms/field-types`) implémentent exactement cette interface.
 */
export interface FieldTypeDefinition<TValue = unknown, TSettings = Record<string, unknown>> {
  /** Identifiant unique namespacé (ex. `core.text`, `core.rich_text`). */
  readonly identifier: string;
  /** Schéma Zod validant `FieldDefinition.settings`. */
  readonly settingsSchema: ZodType<TSettings>;
  /** Fabrique du schéma Zod validant la valeur du champ en fonction de `settings`. */
  readonly createValueSchema: (settings: TSettings) => ZodType<TValue>;
  /**
   * Assainissement obligatoire côté serveur avant persistance.
   *
   * @security Doit être pur, déterministe et sans confiance envers les données client.
   */
  readonly sanitize: (value: TValue, settings: TSettings) => TValue;
  /** Extraction du texte brut pour l'indexation plein texte PostgreSQL. */
  readonly toSearchText: (value: TValue) => string;
}

/**
 * Règles de liste blanche HTML côté serveur associées à une extension CKEditor 5.
 *
 * @security Synchronise strictement les éléments autorisés côté API avec les boutons
 *           et personnalisations CKEditor 5 exposés dans le Back-office.
 */
export interface ServerHtmlSchemaContribution {
  /** Balises HTML supplémentaires autorisées (en minuscules). */
  readonly allowedTags?: readonly string[];
  /** Attributs autorisés par balise (jamais de `on*`). */
  readonly allowedAttributes?: Readonly<Record<string, readonly string[]>>;
  /** Classes CSS autorisées par balise. */
  readonly allowedClasses?: Readonly<Record<string, readonly string[]>>;
  /** Validateurs personnalisés par nom d'attribut. */
  readonly attributeValidators?: Readonly<Record<string, (value: string) => boolean>>;
}

/**
 * Contrat d'une extension développeur pour l'éditeur Texte Riche CKEditor 5 (`core.rich_text`).
 */
export interface RichTextExtensionDefinition {
  /** Identifiant unique namespacé (ex. `acme.callout`, `acme.custom-table`). */
  readonly id: string;
  /** Noms des boutons ajoutés ou exposés dans la barre d'outils CKEditor. */
  readonly toolbarItems: readonly string[];
  /** Configuration CKEditor partielle fusionnée (ex. personnalisation des tableaux). */
  readonly ckeditorConfig?: Readonly<Record<string, unknown>>;
  /** Contrat de validation HTML serveur obligatoire accompagnant l'extension. */
  readonly serverHtmlSchema: ServerHtmlSchemaContribution;
}
