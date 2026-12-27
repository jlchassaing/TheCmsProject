import { z } from 'zod';
import type { FieldTypeDefinition } from '@cms/plugin-sdk';
import {
  isSafeDesignTokenValue,
  safePublicUrlSchema,
  slugSchema,
  uuidSchema,
} from '@cms/validation';

/**
 * Motifs XSS actifs détectés en défense de base sur `core.rich_text` avant le branchement
 * du parseur HTML5 complet CKEditor 5 (`#25` `[M2-05]`).
 */
const DANGEROUS_HTML_PATTERNS = [
  /<\s*script\b/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /<\s*svg\b/i,
  /<\s*style\b/i,
  /\bon[a-z]+\s*=/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
];

/**
 * Vérifie récursivement la profondeur d'une structure JSON pour prévenir les DoS de pile.
 *
 * @security Borne strictement la profondeur des payloads JSON imbriqués.
 */
function exceedsJsonDepth(value: unknown, maxDepth: number, current = 0): boolean {
  if (current > maxDepth) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => exceedsJsonDepth(item, maxDepth, current + 1));
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some((item) => exceedsJsonDepth(item, maxDepth, current + 1));
  }
  return false;
}

/**
 * Registre centralisé des `FieldTypes` (cœur + plugins tiers).
 *
 * Permet de valider dynamiquement les `FieldDefinitions` et les valeurs de champs
 * d'un `Content` selon son `ContentType`.
 */
export class FieldTypeRegistry {
  private readonly types = new Map<string, FieldTypeDefinition>();

  /**
   * Enregistre un nouveau `FieldType`.
   *
   * @param definition - Implémentation conforme à `@cms/plugin-sdk`.
   * @throws {Error} Si l'identifiant est déjà enregistré (interdit l'écrasement silencieux).
   */
  public register<TValue, TSettings>(definition: FieldTypeDefinition<TValue, TSettings>): void {
    if (this.types.has(definition.identifier)) {
      throw new Error(`FieldType déjà enregistré : "${definition.identifier}".`);
    }
    this.types.set(definition.identifier, definition as FieldTypeDefinition);
  }

  /**
   * Récupère un `FieldType` par son identifiant namespacé.
   *
   * @param identifier - Identifiant (ex. `core.text`, `core.rich_text`).
   * @returns Définition correspondante ou `undefined`.
   */
  public get(identifier: string): FieldTypeDefinition | undefined {
    return this.types.get(identifier);
  }

  /**
   * Liste l'ensemble des identifiants de `FieldTypes` enregistrés.
   */
  public listIdentifiers(): readonly string[] {
    return [...this.types.keys()];
  }

  /**
   * Retourne les libellés traduits (`fr-FR`, `en-US`, …) de tous les `FieldTypes` enregistrés.
   */
  public listLabels(): Readonly<Record<string, Readonly<Record<string, string>>>> {
    const out: Record<string, Readonly<Record<string, string>>> = {};
    for (const [id, def] of this.types.entries()) {
      out[id] = def.label ?? { 'fr-FR': id, 'en-US': id };
    }
    return out;
  }
}

/**
 * Construit le registre pré-rempli avec le catalogue officiel des 20 `FieldTypes` du cœur.
 *
 * Catalogue complet : `core.text`, `core.textarea`, `core.rich_text`, `core.slug`,
 * `core.image`, `core.file`, `core.date`, `core.datetime`, `core.integer`, `core.float`,
 * `core.boolean`, `core.select`, `core.email`, `core.url`, `core.color`, `core.geo_point`,
 * `core.json`, `core.content_relation`, `core.location_relation`, `core.repeater`.
 *
 * @returns Instance `FieldTypeRegistry` prête à l'emploi.
 */
export function createDefaultFieldTypeRegistry(): FieldTypeRegistry {
  const registry = new FieldTypeRegistry();

  // 1. core.text — Texte court monoligne
  const textSettings = z
    .object({
      minLength: z.number().int().min(0).max(1000).optional(),
      maxLength: z.number().int().min(1).max(1000).default(255),
    })
    .strict();
  registry.register({
    identifier: 'core.text',
    label: { 'fr-FR': 'Texte court', 'en-US': 'Short text' },
    settingsSchema: textSettings,
    createValueSchema: (s) => {
      let schema = z
        .string()
        .max(s.maxLength)
        .refine((v) => !v.includes('\n') && !v.includes('\r'), 'Texte monoligne attendu.');
      if (s.minLength !== undefined) {
        schema = schema.min(s.minLength);
      }
      return schema;
    },
    sanitize: (v) => v.trim(),
    toSearchText: (v) => v,
  });

  // 2. core.textarea — Bloc de texte multiligne brut
  const textareaSettings = z
    .object({
      minLength: z.number().int().min(0).max(50_000).optional(),
      maxLength: z.number().int().min(1).max(50_000).default(10_000),
    })
    .strict();
  registry.register({
    identifier: 'core.textarea',
    label: { 'fr-FR': 'Texte long (multiligne)', 'en-US': 'Long text (multiline)' },
    settingsSchema: textareaSettings,
    createValueSchema: (s) => {
      let schema = z.string().max(s.maxLength);
      if (s.minLength !== undefined) {
        schema = schema.min(s.minLength);
      }
      return schema;
    },
    sanitize: (v) => v.trim(),
    toSearchText: (v) => v,
  });

  // 3. core.rich_text — Texte riche (CKEditor 5) avec défense anti-XSS serveur
  const richTextSettings = z
    .object({
      profile: z.enum(['minimal', 'standard', 'full']).default('standard'),
      enableToolbarItems: z.array(z.string().min(1).max(64)).max(50).optional(),
      disableToolbarItems: z.array(z.string().min(1).max(64)).max(50).optional(),
      maxLength: z.number().int().min(1).max(500_000).default(100_000),
    })
    .strict();
  registry.register({
    identifier: 'core.rich_text',
    label: { 'fr-FR': 'Texte riche (HTML)', 'en-US': 'Rich text (HTML)' },
    settingsSchema: richTextSettings,
    createValueSchema: (s) =>
      z
        .string()
        .max(s.maxLength)
        .refine(
          (html) => !DANGEROUS_HTML_PATTERNS.some((pattern) => pattern.test(html)),
          'HTML rejeté : balise, gestionnaire d’événement ou protocole dangereux détecté.',
        ),
    sanitize: (v) => v.trim(),
    toSearchText: (v) => {
      let out = '';
      let depth = 0;
      for (const ch of v) {
        if (ch === '<') {
          depth += 1;
          out += ' ';
        } else if (ch === '>') {
          if (depth > 0) depth -= 1;
          out += ' ';
        } else if (depth === 0) {
          out += ch;
        }
      }
      return out.replace(/\s+/g, ' ').trim();
    },
  });

  // 4. core.slug — Segment URL normalisé
  registry.register({
    identifier: 'core.slug',
    label: { 'fr-FR': 'Slug URL', 'en-US': 'URL Slug' },
    settingsSchema: z.object({ sourceField: z.string().max(100).optional() }).strict(),
    createValueSchema: () => slugSchema,
    sanitize: (v) => v.trim().toLowerCase(),
    toSearchText: (v) => v,
  });

  // 5. core.image — Média image sécurisé
  const imageSettings = z
    .object({
      requireAlt: z.boolean().default(true),
      allowedMimeTypes: z
        .array(z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/avif']))
        .default(['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
    })
    .strict();
  registry.register({
    identifier: 'core.image',
    label: { 'fr-FR': 'Image', 'en-US': 'Image' },
    settingsSchema: imageSettings,
    createValueSchema: (s) =>
      z
        .object({
          mediaAssetId: uuidSchema,
          alt: s.requireAlt ? z.string().trim().min(1).max(255) : z.string().trim().max(255),
          caption: z.string().trim().max(500).optional(),
          focalPoint: z
            .object({
              x: z.number().min(0).max(1),
              y: z.number().min(0).max(1),
            })
            .strict()
            .optional(),
        })
        .strict(),
    sanitize: (v) => v,
    toSearchText: (v) => [v.alt, v.caption ?? ''].join(' ').trim(),
  });

  // 6. core.file — Fichier document sécurisé
  registry.register({
    identifier: 'core.file',
    label: { 'fr-FR': 'Fichier', 'en-US': 'File' },
    settingsSchema: z
      .object({
        allowedMimeTypes: z.array(z.string().min(3).max(128)).max(20).optional(),
      })
      .strict(),
    createValueSchema: () =>
      z
        .object({
          mediaAssetId: uuidSchema,
          label: z.string().trim().min(1).max(255),
        })
        .strict(),
    sanitize: (v) => v,
    toSearchText: (v) => v.label,
  });

  // 7. core.date — Date calendaire YYYY-MM-DD
  registry.register({
    identifier: 'core.date',
    label: { 'fr-FR': 'Date', 'en-US': 'Date' },
    settingsSchema: z.object({}).strict(),
    createValueSchema: () =>
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format de date ISO YYYY-MM-DD attendu.'),
    sanitize: (v) => v,
    toSearchText: (v) => v,
  });

  // 8. core.datetime — Date & heure ISO 8601 UTC + fuseau
  registry.register({
    identifier: 'core.datetime',
    label: { 'fr-FR': 'Date et heure', 'en-US': 'Date & time' },
    settingsSchema: z.object({ defaultTimezone: z.string().max(64).default('UTC') }).strict(),
    createValueSchema: () =>
      z
        .object({
          isoUtc: z.string().datetime({ offset: true }),
          timezone: z.string().min(1).max(64).default('UTC'),
        })
        .strict(),
    sanitize: (v) => v,
    toSearchText: (v) => v.isoUtc,
  });

  // 9. core.integer
  const numberSettings = z
    .object({ min: z.number().optional(), max: z.number().optional() })
    .strict();
  registry.register({
    identifier: 'core.integer',
    label: { 'fr-FR': 'Nombre entier', 'en-US': 'Integer' },
    settingsSchema: numberSettings,
    createValueSchema: (s) => {
      let schema = z.number().int();
      if (s.min !== undefined) schema = schema.min(s.min);
      if (s.max !== undefined) schema = schema.max(s.max);
      return schema;
    },
    sanitize: (v) => v,
    toSearchText: (v) => String(v),
  });

  // 10. core.float
  registry.register({
    identifier: 'core.float',
    label: { 'fr-FR': 'Nombre décimal', 'en-US': 'Decimal number' },
    settingsSchema: numberSettings,
    createValueSchema: (s) => {
      let schema = z.number().finite();
      if (s.min !== undefined) schema = schema.min(s.min);
      if (s.max !== undefined) schema = schema.max(s.max);
      return schema;
    },
    sanitize: (v) => v,
    toSearchText: (v) => String(v),
  });

  // 11. core.boolean
  registry.register({
    identifier: 'core.boolean',
    label: { 'fr-FR': 'Booléen (Oui/Non)', 'en-US': 'Boolean (Yes/No)' },
    settingsSchema: z.object({ defaultValue: z.boolean().default(false) }).strict(),
    createValueSchema: () => z.boolean(),
    sanitize: (v) => v,
    toSearchText: () => '',
  });

  // 12. core.select — Choix simple ou multiple borné à une liste blanche d'options
  const selectSettings = z
    .object({
      options: z
        .array(z.object({ value: z.string().min(1).max(64), label: z.string().min(1).max(120) }))
        .min(1)
        .max(200),
      multiple: z.boolean().default(false),
    })
    .strict();
  registry.register<string | string[], z.infer<typeof selectSettings>>({
    identifier: 'core.select',
    label: { 'fr-FR': 'Liste déroulante', 'en-US': 'Selection list' },
    settingsSchema: selectSettings,
    createValueSchema: (s) => {
      const allowed = new Set(s.options.map((o) => o.value));
      return s.multiple
        ? z.array(z.string().refine((v) => allowed.has(v), 'Option non autorisée.')).max(50)
        : z.string().refine((v) => allowed.has(v), 'Option non autorisée.');
    },
    sanitize: (v) => v,
    toSearchText: (v) => (Array.isArray(v) ? v.join(' ') : v),
  });

  // 13. core.email
  registry.register({
    identifier: 'core.email',
    label: { 'fr-FR': 'Adresse e-mail', 'en-US': 'Email address' },
    settingsSchema: z.object({}).strict(),
    createValueSchema: () => z.string().trim().email().max(255),
    sanitize: (v) => v.trim().toLowerCase(),
    toSearchText: (v) => v,
  });

  // 14. core.url — Lien validé anti-XSS / anti-open-redirect
  registry.register({
    identifier: 'core.url',
    label: { 'fr-FR': 'Lien / URL', 'en-US': 'Link / URL' },
    settingsSchema: z.object({}).strict(),
    createValueSchema: () =>
      z
        .object({
          href: safePublicUrlSchema,
          label: z.string().trim().max(200).optional(),
          openInNewTab: z.boolean().default(false),
        })
        .strict(),
    sanitize: (v) => v,
    toSearchText: (v) => [v.label ?? '', v.href].join(' ').trim(),
  });

  // 15. core.color — Couleur CSS validée
  registry.register({
    identifier: 'core.color',
    label: { 'fr-FR': 'Couleur', 'en-US': 'Color' },
    settingsSchema: z.object({}).strict(),
    createValueSchema: () =>
      z
        .string()
        .refine(
          (val) => isSafeDesignTokenValue('color-primary', val),
          'Format de couleur invalide ou dangereux.',
        ),
    sanitize: (v) => v.trim(),
    toSearchText: () => '',
  });

  // 16. core.geo_point
  registry.register({
    identifier: 'core.geo_point',
    label: { 'fr-FR': 'Coordonnées GPS', 'en-US': 'GPS Coordinates' },
    settingsSchema: z.object({}).strict(),
    createValueSchema: () =>
      z
        .object({
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
        })
        .strict(),
    sanitize: (v) => v,
    toSearchText: () => '',
  });

  // 17. core.json — Objet JSON avec profondeur bornée anti-DoS
  const jsonSettings = z
    .object({
      maxDepth: z.number().int().min(1).max(6).default(4),
    })
    .strict();
  registry.register({
    identifier: 'core.json',
    label: { 'fr-FR': 'Données JSON', 'en-US': 'JSON Data' },
    settingsSchema: jsonSettings,
    createValueSchema: (s) =>
      z
        .record(z.string(), z.unknown())
        .refine(
          (val) => !exceedsJsonDepth(val, s.maxDepth),
          `Profondeur JSON maximale (${s.maxDepth}) dépassée.`,
        ),
    sanitize: (v) => v,
    toSearchText: () => '',
  });

  // 18. core.content_relation
  const relationSettings = z
    .object({
      multiple: z.boolean().default(false),
      maxItems: z.number().int().min(1).max(100).default(20),
      allowedContentTypes: z.array(z.string().min(1).max(100)).optional(),
    })
    .strict();
  registry.register({
    identifier: 'core.content_relation',
    label: { 'fr-FR': 'Relation vers un contenu', 'en-US': 'Content relation' },
    settingsSchema: relationSettings,
    createValueSchema: (s) => z.array(uuidSchema).max(s.multiple ? s.maxItems : 1),
    sanitize: (v) => [...new Set(v)],
    toSearchText: () => '',
  });

  // 19. core.location_relation
  registry.register({
    identifier: 'core.location_relation',
    label: { 'fr-FR': 'Relation vers un emplacement', 'en-US': 'Location relation' },
    settingsSchema: relationSettings,
    createValueSchema: (s) => z.array(uuidSchema).max(s.multiple ? s.maxItems : 1),
    sanitize: (v) => [...new Set(v)],
    toSearchText: () => '',
  });

  // 20. core.repeater — Liste ordonnée bornée d'éléments structurés
  const repeaterSettings = z
    .object({
      maxItems: z.number().int().min(1).max(100).default(50),
    })
    .strict();
  registry.register({
    identifier: 'core.repeater',
    label: { 'fr-FR': 'Liste répétable', 'en-US': 'Repeater list' },
    settingsSchema: repeaterSettings,
    createValueSchema: (s) =>
      z
        .array(
          z
            .record(z.string(), z.unknown())
            .refine((item) => !exceedsJsonDepth(item, 2), 'Imbrication excessive dans repeater.'),
        )
        .max(s.maxItems),
    sanitize: (v) => v,
    toSearchText: () => '',
  });

  return registry;
}

/** Définition minimale d'un champ utilisée pour valider un payload de contenu. */
export interface ContentFieldRule {
  readonly identifier: string;
  readonly fieldType: string;
  readonly isRequired: boolean;
  readonly settings: Record<string, unknown>;
}

/**
 * Valide et assainit dynamiquement l'ensemble des champs d'une `ContentTranslation`
 * à partir des `FieldDefinitions` de son `ContentType`.
 *
 * @security Rejette tout champ inconnu (anti-mass-assignment) et applique les validateurs
 *           et sanitizers propres à chaque `FieldType`.
 * @param registry - Registre des `FieldTypes`.
 * @param definitions - Définitions des champs du `ContentType`.
 * @param rawFields - Valeurs brutes envoyées par le client.
 * @returns Objet de champs validés et assainis, ou liste structurée d'erreurs par champ.
 */
export function validateAndSanitizeContentFields(
  registry: FieldTypeRegistry,
  definitions: readonly ContentFieldRule[],
  rawFields: Record<string, unknown>,
):
  | { readonly ok: true; readonly data: Record<string, unknown> }
  | { readonly ok: false; readonly errors: Record<string, string[]> } {
  const errors = new Map<string, string[]>();
  const knownIdentifiers = new Set(definitions.map((d) => d.identifier));

  // SECURITY : rejeter toute propriété non déclarée (Map évite toute injection de prototype)
  for (const key of Object.keys(rawFields)) {
    if (!knownIdentifiers.has(key)) {
      errors.set(key, ['Champ inconnu pour ce ContentType.']);
    }
  }

  const sanitized = new Map<string, unknown>();

  for (const def of definitions) {
    const fieldType = registry.get(def.fieldType);
    if (!fieldType) {
      errors.set(def.identifier, [`FieldType inconnu : "${def.fieldType}".`]);
      continue;
    }

    const rawValue = Object.prototype.hasOwnProperty.call(rawFields, def.identifier)
      ? rawFields[def.identifier]
      : undefined;
    if (rawValue === undefined || rawValue === null) {
      if (def.isRequired) {
        errors.set(def.identifier, ['Ce champ est obligatoire.']);
      }
      continue;
    }

    const parsedSettings = fieldType.settingsSchema.safeParse(def.settings);
    if (!parsedSettings.success) {
      errors.set(def.identifier, ['Configuration de champ invalide.']);
      continue;
    }

    const valueSchema = fieldType.createValueSchema(parsedSettings.data as Record<string, unknown>);
    const parsedValue = valueSchema.safeParse(rawValue);
    if (!parsedValue.success) {
      errors.set(
        def.identifier,
        parsedValue.error.issues.map((issue) => issue.message),
      );
      continue;
    }

    sanitized.set(
      def.identifier,
      fieldType.sanitize(parsedValue.data, parsedSettings.data as Record<string, unknown>),
    );
  }

  if (errors.size > 0) {
    return { ok: false, errors: Object.fromEntries(errors) };
  }

  return { ok: true, data: Object.fromEntries(sanitized) };
}
