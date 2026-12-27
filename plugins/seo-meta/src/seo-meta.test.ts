import { describe, expect, it } from 'vitest';
import { PluginManager } from '@cms/plugin-sdk';
import { seoMetaPlugin, seoMetaTagsFieldType } from './index.ts';

describe('@cms/plugin-seo-meta', () => {
  it('validates, sanitizes HTML tags out of meta fields, and builds search text', () => {
    const settings = seoMetaTagsFieldType.settingsSchema.parse({ maxTitleLength: 60 });
    const schema = seoMetaTagsFieldType.createValueSchema(settings);

    const parsed = schema.parse({
      metaTitle: '<b>Mon Titre SEO</b>',
      metaDescription: '<script>x</script>Description propre',
      noIndex: false,
      canonicalUrl: 'https://example.com/page',
    });

    const sanitized = seoMetaTagsFieldType.sanitize(parsed, settings);
    expect(sanitized.metaTitle).toBe('Mon Titre SEO');
    expect(sanitized.metaDescription).toBe('xDescription propre');
    expect(sanitized.canonicalUrl).toBe('https://example.com/page');
    expect(seoMetaTagsFieldType.toSearchText(sanitized)).toBe('Mon Titre SEO xDescription propre');

    expect(schema.safeParse({ metaTitle: 'Ok', canonicalUrl: 'javascript:alert(1)' }).success).toBe(
      false,
    );

    const nested = schema.parse({
      metaTitle: '<scr<script>ipt>Titre</script>',
      metaDescription: 'Safe <script src="evil.js"',
      noIndex: false,
    });
    const sanitizedNested = seoMetaTagsFieldType.sanitize(nested, settings);
    expect(sanitizedNested.metaTitle).toBe('Titre');
    expect(sanitizedNested.metaTitle).not.toContain('<');
    expect(sanitizedNested.metaDescription).toBe('Safe');
    expect(sanitizedNested.metaDescription).not.toContain('<');
  });

  it('registers FieldType and cleans SEO fields in content:beforePublish hook', async () => {
    const manager = new PluginManager();
    await manager.register(seoMetaPlugin);

    expect(manager.getRegisteredFieldTypes().map((f) => f.identifier)).toContain('seo.meta_tags');

    const fields: Record<string, unknown> = {
      seo: {
        metaTitle: ' <h1>Titre</h1> ',
        metaDescription: ' <p>Desc</p> ',
      },
    };
    await manager.emitHook('content:beforePublish', { contentId: 'c1', fields });
    expect(fields.seo).toEqual({ metaTitle: 'Titre', metaDescription: 'Desc' });
  });
});
