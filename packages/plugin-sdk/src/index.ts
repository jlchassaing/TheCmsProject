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
  /** Libellés traduits affichés dans le Back-office (ex. `{ 'fr-FR': 'Texte court', 'en-US': 'Short text' }`). */
  readonly label?: Readonly<Record<string, string>>;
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

/** Événements de cycle de vie du CMS interceptables par les plugins. */
export type PluginHookName =
  | 'content:beforeCreate'
  | 'content:beforePublish'
  | 'content:afterPublish'
  | 'location:beforeMove'
  | 'location:afterMove';

/** Charge utile typée transmise à un hook métier de plugin. */
export interface PluginHookEvent {
  readonly hook: PluginHookName;
  readonly contentId?: string;
  readonly locationPublicId?: string;
  readonly paths?: readonly string[];
  readonly languageCode?: string;
  readonly fields?: Record<string, unknown>;
  readonly actorUserId?: string;
  readonly timestamp: string;
}

/** Fonction de rappel d'un hook métier. */
export type PluginHookHandler = (event: PluginHookEvent) => Promise<void> | void;

/** Contexte d'enregistrement injecté à un plugin — protégé par ses capacités déclarées. */
export interface PluginRegistrationContext {
  registerFieldType<TValue = unknown, TSettings = Record<string, unknown>>(
    def: FieldTypeDefinition<TValue, TSettings>,
  ): void;
  registerRichTextExtension(ext: RichTextExtensionDefinition): void;
  registerHook(hook: PluginHookName, handler: PluginHookHandler): void;
}

/** Contrat complet d'un plugin Back-end TheCmsProject. */
export interface CmsPlugin<TConfig = Record<string, unknown>> {
  readonly manifest: CmsPluginManifest;
  setup(ctx: PluginRegistrationContext, config: TConfig): Promise<void> | void;
}

/** Erreur levée lorsqu'un plugin tente d'utiliser une capacité non déclarée dans son manifeste. */
export class PluginCapabilityError extends Error {
  public constructor(pluginId: string, capability: PluginCapability) {
    super(`Le plugin "${pluginId}" n'a pas déclaré la capacité requise "${capability}".`);
    this.name = 'PluginCapabilityError';
  }
}

const HOOK_TO_CAPABILITY: Readonly<Record<PluginHookName, PluginCapability>> = {
  'content:beforeCreate': 'hook:content:beforeCreate',
  'content:beforePublish': 'hook:content:beforePublish',
  'content:afterPublish': 'hook:content:afterPublish',
  'location:beforeMove': 'hook:location:beforeMove',
  'location:afterMove': 'hook:location:afterMove',
};

/**
 * Gestionnaire central de chargement et d'exécution isolée des plugins CMS (`#19`).
 *
 * @security
 * - Vérifie chaque capacité déclarée dans le manifeste avant d'autoriser tout enregistrement.
 * - Valide la configuration du plugin via son `configSchema` Zod avant appel de `setup()`.
 * - Isole les erreurs des hooks `after*` afin qu'un plugin défaillant ne bloque jamais le noyau.
 */
export class PluginManager {
  private readonly loadedPlugins = new Map<string, CmsPluginManifest>();
  private readonly fieldTypes = new Map<string, FieldTypeDefinition>();
  private readonly richTextExtensions = new Map<string, RichTextExtensionDefinition>();
  private readonly hooks = new Map<
    PluginHookName,
    Array<{ pluginId: string; handler: PluginHookHandler }>
  >();

  /**
   * Charge et initialise un plugin avec contrôle strict de ses capacités et de sa configuration.
   */
  public async register<TConfig = Record<string, unknown>>(
    plugin: CmsPlugin<TConfig>,
    rawConfig: unknown = {},
  ): Promise<void> {
    const { manifest } = plugin;
    if (this.loadedPlugins.has(manifest.id)) {
      throw new Error(`Le plugin "${manifest.id}" est déjà enregistré.`);
    }

    let parsedConfig: TConfig = rawConfig as TConfig;
    if (manifest.configSchema) {
      parsedConfig = manifest.configSchema.parse(rawConfig) as TConfig;
    }

    const caps = new Set<PluginCapability>(manifest.capabilities);
    const assertCap = (required: PluginCapability): void => {
      if (!caps.has(required)) {
        throw new PluginCapabilityError(manifest.id, required);
      }
    };

    const ctx: PluginRegistrationContext = {
      registerFieldType: (def) => {
        assertCap('field-type:register');
        this.fieldTypes.set(def.identifier, def as unknown as FieldTypeDefinition);
      },
      registerRichTextExtension: (ext) => {
        assertCap('richtext:extend');
        this.richTextExtensions.set(ext.id, ext);
      },
      registerHook: (hook, handler) => {
        assertCap(HOOK_TO_CAPABILITY[hook]);
        const list = this.hooks.get(hook) ?? [];
        list.push({ pluginId: manifest.id, handler });
        this.hooks.set(hook, list);
      },
    };

    await plugin.setup(ctx, parsedConfig);
    this.loadedPlugins.set(manifest.id, manifest);
  }

  /** Liste les manifestes de tous les plugins chargés. */
  public listPlugins(): readonly CmsPluginManifest[] {
    return [...this.loadedPlugins.values()];
  }

  /** Retourne les `FieldTypes` enregistrés par les plugins. */
  public getRegisteredFieldTypes(): readonly FieldTypeDefinition[] {
    return [...this.fieldTypes.values()];
  }

  /** Retourne les extensions CKEditor 5 enregistrées par les plugins. */
  public getRegisteredRichTextExtensions(): readonly RichTextExtensionDefinition[] {
    return [...this.richTextExtensions.values()];
  }

  /**
   * Exécute les hooks enregistrés pour un événement donné.
   *
   * @returns Liste des éventuelles erreurs isolées (sur les hooks `after*`).
   */
  public async emitHook(
    hook: PluginHookName,
    payload: Omit<PluginHookEvent, 'hook' | 'timestamp'>,
  ): Promise<readonly { pluginId: string; error: string }[]> {
    const handlers = this.hooks.get(hook) ?? [];
    const event: PluginHookEvent = {
      ...payload,
      hook,
      timestamp: new Date().toISOString(),
    };
    const errors: Array<{ pluginId: string; error: string }> = [];
    const isBeforeHook = hook.includes(':before');

    for (const entry of handlers) {
      try {
        await entry.handler(event);
      } catch (err) {
        if (isBeforeHook) {
          throw err;
        }
        errors.push({
          pluginId: entry.pluginId,
          error: err instanceof Error ? err.message : 'Unknown plugin hook error',
        });
      }
    }
    return errors;
  }
}
