import type { RichTextExtensionDefinition, ServerHtmlSchemaContribution } from '@cms/plugin-sdk';

/** Profils prédéfinis de barre d'outils CKEditor 5. */
export type RichTextProfileName = 'minimal' | 'standard' | 'full';

/** Options de configuration portées par `FieldDefinition.settings` pour `core.rich_text`. */
export interface RichTextFieldSettings {
  /** Profil de barre d'outils de base (défaut : `'standard'`). */
  readonly profile?: RichTextProfileName;
  /** Boutons supplémentaires activés pour ce champ. */
  readonly enableToolbarItems?: readonly string[];
  /** Boutons explicitement désactivés pour ce champ. */
  readonly disableToolbarItems?: readonly string[];
  /** Identifiants d'extensions développeur activées sur ce champ (ex. `['core.callout']`). */
  readonly activeExtensions?: readonly string[];
  /** Personnalisation optionnelle de l'outil Tableau (classes, barre contextuelle). */
  readonly tableConfig?: {
    readonly contentToolbar?: readonly string[];
    readonly allowedClasses?: readonly string[];
  };
  /** Longueur maximale en caractères du HTML soumis. */
  readonly maxLength?: number;
}

/**
 * Profils standards de boutons CKEditor 5.
 * Chaque identifiant correspond directement aux règles d'allowlist HTML côté serveur.
 */
export const RICHTEXT_PROFILES: Readonly<Record<RichTextProfileName, readonly string[]>> = {
  minimal: ['bold', 'italic', 'link', '|', 'undo', 'redo'],
  standard: [
    'heading',
    '|',
    'bold',
    'italic',
    'underline',
    'link',
    '|',
    'bulletedList',
    'numberedList',
    'blockQuote',
    '|',
    'insertTable',
    '|',
    'undo',
    'redo',
  ],
  full: [
    'heading',
    '|',
    'bold',
    'italic',
    'underline',
    'link',
    '|',
    'bulletedList',
    'numberedList',
    'blockQuote',
    '|',
    'insertTable',
    'insertCallout',
    '|',
    'undo',
    'redo',
  ],
};

/**
 * Registre modulaire d'extensions CKEditor 5 (`RichTextExtensionRegistry`).
 *
 * Permet aux développeurs intégrant TheCmsProject :
 * - d'ajouter facilement de nouveaux boutons avec leur comportement,
 * - de personnaliser les éléments natifs (ex. les tableaux `Table`),
 * - tout en déclarant dans le même objet le `serverHtmlSchema` synchronisé
 *   utilisé par le validateur HTML5 côté serveur.
 */
export class RichTextExtensionRegistry {
  private readonly extensions = new Map<string, RichTextExtensionDefinition>();

  /**
   * Enregistre une extension CKEditor 5 et son contrat de validation serveur.
   *
   * @param extension - Extension conforme à `@cms/plugin-sdk`.
   * @throws {Error} Si l'identifiant est déjà enregistré.
   */
  public register(extension: RichTextExtensionDefinition): void {
    if (this.extensions.has(extension.id)) {
      throw new Error(`Extension RichText déjà enregistrée : "${extension.id}".`);
    }
    this.extensions.set(extension.id, extension);
  }

  /** Récupère une extension par identifiant. */
  public get(id: string): RichTextExtensionDefinition | undefined {
    return this.extensions.get(id);
  }

  /** Retourne toutes les extensions enregistrées. */
  public list(): readonly RichTextExtensionDefinition[] {
    return [...this.extensions.values()];
  }
}

/**
 * Exemple d'extension officielle : bouton personnalisé `insertCallout` (encadré éditorial)
 * avec son schéma de liste blanche serveur strictement synchronisé.
 */
export const calloutExtension: RichTextExtensionDefinition = {
  id: 'core.callout',
  toolbarItems: ['insertCallout'],
  ckeditorConfig: {
    callout: { variants: ['info', 'warning', 'tip'] },
  },
  serverHtmlSchema: {
    allowedTags: ['div'],
    allowedAttributes: {
      div: ['data-cms-callout'],
    },
    allowedClasses: {
      div: ['cms-callout', 'cms-callout--info', 'cms-callout--warning', 'cms-callout--tip'],
    },
    attributeValidators: {
      'data-cms-callout': (val) => val === 'info' || val === 'warning' || val === 'tip',
    },
  },
};

/**
 * Exemple d'extension officielle : personnalisation de l'élément natif Tableau (`Table`)
 * ajoutant des classes CSS thématiques et la barre contextuelle complète.
 */
export const enhancedTableExtension: RichTextExtensionDefinition = {
  id: 'core.enhanced-table',
  toolbarItems: ['insertTable'],
  ckeditorConfig: {
    table: {
      contentToolbar: [
        'tableColumn',
        'tableRow',
        'mergeTableCells',
        'tableProperties',
        'tableCellProperties',
      ],
    },
  },
  serverHtmlSchema: {
    allowedTags: ['figure', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption'],
    allowedAttributes: {
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan', 'scope'],
    },
    allowedClasses: {
      figure: ['table'],
      table: ['cms-table', 'cms-table--striped', 'cms-table--bordered', 'cms-table--compact'],
    },
  },
};

/**
 * Construit un `RichTextExtensionRegistry` pré-rempli avec les extensions officielles
 * (`core.callout` et `core.enhanced-table`).
 */
export function createDefaultRichTextExtensionRegistry(): RichTextExtensionRegistry {
  const registry = new RichTextExtensionRegistry();
  registry.register(calloutExtension);
  registry.register(enhancedTableExtension);
  return registry;
}

/**
 * Calcule la liste effective des boutons activés dans la barre d'outils CKEditor 5
 * pour une `FieldDefinition` donnée.
 *
 * @param settings - Options du champ `core.rich_text`.
 * @param registry - Registre des extensions actives.
 * @returns Liste ordonnée des identifiants de boutons actifs (sans séparateurs redondants).
 */
export function resolveEffectiveToolbar(
  settings: RichTextFieldSettings,
  registry: RichTextExtensionRegistry,
): string[] {
  const profileName: RichTextProfileName = settings.profile ?? 'standard';
  const base = [...RICHTEXT_PROFILES[profileName]];
  const disabled = new Set(settings.disableToolbarItems ?? []);

  // Ajouter les boutons fournis par les extensions activées explicitement
  for (const extId of settings.activeExtensions ?? []) {
    const ext = registry.get(extId);
    if (ext) {
      for (const item of ext.toolbarItems) {
        if (!base.includes(item)) {
          base.push(item);
        }
      }
    }
  }

  // Ajouter les boutons supplémentaires demandés sur la FieldDefinition
  for (const item of settings.enableToolbarItems ?? []) {
    if (!base.includes(item)) {
      base.push(item);
    }
  }

  return base.filter((item) => item === '|' || !disabled.has(item));
}

/**
 * Fusionne la configuration CKEditor 5 des extensions actives et de `settings.tableConfig`.
 */
export function buildMergedCkEditorExtensionConfig(
  settings: RichTextFieldSettings,
  registry: RichTextExtensionRegistry,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};

  for (const extId of settings.activeExtensions ?? []) {
    const ext = registry.get(extId);
    if (ext?.ckeditorConfig) {
      Object.assign(merged, ext.ckeditorConfig);
    }
  }

  if (settings.tableConfig?.contentToolbar) {
    merged.table = {
      ...(typeof merged.table === 'object' && merged.table !== null
        ? (merged.table as Record<string, unknown>)
        : {}),
      contentToolbar: [...settings.tableConfig.contentToolbar],
    };
  }

  return merged;
}

/**
 * Retourne les contributions `ServerHtmlSchemaContribution` des extensions actives
 * (incluant celles implicitement requises par un bouton présent dans la toolbar effective).
 */
export function collectActiveServerSchemas(
  settings: RichTextFieldSettings,
  effectiveToolbar: readonly string[],
  registry: RichTextExtensionRegistry,
): ServerHtmlSchemaContribution[] {
  const activeIds = new Set<string>(settings.activeExtensions ?? []);
  const toolbarSet = new Set(effectiveToolbar);

  for (const ext of registry.list()) {
    if (ext.toolbarItems.some((item) => toolbarSet.has(item))) {
      activeIds.add(ext.id);
    }
  }

  const schemas: ServerHtmlSchemaContribution[] = [];
  for (const id of activeIds) {
    const ext = registry.get(id);
    if (ext) {
      schemas.push(ext.serverHtmlSchema);
    }
  }

  if (settings.tableConfig?.allowedClasses) {
    schemas.push({
      allowedClasses: {
        table: [...settings.tableConfig.allowedClasses],
      },
    });
  }

  return schemas;
}
