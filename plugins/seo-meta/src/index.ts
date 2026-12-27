import { z } from 'zod';
import type { CmsPlugin, FieldTypeDefinition } from '@cms/plugin-sdk';
import { safePublicUrlSchema } from '@cms/validation';

/** Valeur structurée du champ `seo.meta_tags`. */
export interface SeoMetaTagsValue {
  readonly metaTitle: string;
  readonly metaDescription: string;
  readonly noIndex: boolean;
  readonly canonicalUrl?: string;
}

/**
 * Retire toute balise HTML d'une métadonnée SEO en texte pur (scan linéaire O(n), sans regex ReDoS).
 */
function stripHtmlTags(raw: string): string {
  let out = '';
  let depth = 0;
  for (const ch of raw) {
    if (ch === '<') {
      depth += 1;
    } else if (ch === '>') {
      if (depth > 0) depth -= 1;
    } else if (depth === 0) {
      out += ch;
    }
  }
  return out.trim();
}

/**
 * `FieldType` de démonstration `seo.meta_tags` fourni par le plugin `@cms/plugin-seo-meta`.
 */
export const seoMetaTagsFieldType: FieldTypeDefinition<
  SeoMetaTagsValue,
  { maxTitleLength?: number | undefined }
> = {
  identifier: 'seo.meta_tags',
  label: { 'fr-FR': 'Balises SEO (Meta)', 'en-US': 'SEO Meta Tags' },
  settingsSchema: z
    .object({
      maxTitleLength: z.number().int().min(30).max(120).optional(),
    })
    .strict(),
  createValueSchema: (settings) =>
    z
      .object({
        metaTitle: z
          .string()
          .trim()
          .min(1)
          .max(settings.maxTitleLength ?? 70),
        metaDescription: z.string().trim().max(160).default(''),
        noIndex: z.boolean().default(false),
        canonicalUrl: safePublicUrlSchema.optional(),
      })
      .strict() as z.ZodType<SeoMetaTagsValue>,
  sanitize: (value) => ({
    metaTitle: stripHtmlTags(value.metaTitle),
    metaDescription: stripHtmlTags(value.metaDescription),
    noIndex: Boolean(value.noIndex),
    ...(value.canonicalUrl ? { canonicalUrl: value.canonicalUrl.trim() } : {}),
  }),
  toSearchText: (value) => `${value.metaTitle} ${value.metaDescription}`.trim(),
};

/**
 * Plugin de référence **`core.seo-meta`** (`#19`) :
 * - Enregistre le `FieldType` `seo.meta_tags` avec validation Zod et assainissement anti-XSS.
 * - Normalise les métadonnées SEO via le hook `content:beforePublish`.
 */
export const seoMetaPlugin: CmsPlugin = {
  manifest: {
    id: 'core.seo-meta',
    name: 'SEO Meta Tags',
    version: '0.1.0',
    cmsVersionRange: '>=0.1.0 <1.0.0',
    capabilities: ['field-type:register', 'hook:content:beforePublish'],
  },
  setup(ctx) {
    ctx.registerFieldType(seoMetaTagsFieldType);
    ctx.registerHook('content:beforePublish', (event) => {
      if (event.fields && typeof event.fields.seo === 'object' && event.fields.seo !== null) {
        const seo = event.fields.seo as Record<string, unknown>;
        if (typeof seo.metaTitle === 'string') {
          seo.metaTitle = stripHtmlTags(seo.metaTitle);
        }
        if (typeof seo.metaDescription === 'string') {
          seo.metaDescription = stripHtmlTags(seo.metaDescription);
        }
      }
    });
  },
};
