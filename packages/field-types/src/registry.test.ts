import { describe, expect, it } from 'vitest';
import { createDefaultFieldTypeRegistry, validateAndSanitizeContentFields } from './registry.ts';

describe('SECURITY & Catalog — @cms/field-types', () => {
  const registry = createDefaultFieldTypeRegistry();

  it('registers all 20 official core FieldTypes', () => {
    const ids = registry.listIdentifiers();
    expect(ids).toHaveLength(20);
    expect(ids).toEqual(
      expect.arrayContaining([
        'core.text',
        'core.textarea',
        'core.rich_text',
        'core.slug',
        'core.image',
        'core.file',
        'core.date',
        'core.datetime',
        'core.integer',
        'core.float',
        'core.boolean',
        'core.select',
        'core.email',
        'core.url',
        'core.color',
        'core.geo_point',
        'core.json',
        'core.content_relation',
        'core.location_relation',
        'core.repeater',
      ]),
    );
  });

  it('rejects XSS payloads in core.rich_text and javascript: URLs in core.url', () => {
    const defs = [
      { identifier: 'body', fieldType: 'core.rich_text', isRequired: true, settings: {} },
      { identifier: 'link', fieldType: 'core.url', isRequired: false, settings: {} },
    ];

    const res = validateAndSanitizeContentFields(registry, defs, {
      body: '<p>Hello</p><img src=x onerror=alert(1)>',
      link: { href: 'javascript:alert(1)', openInNewTab: false },
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.body).toBeDefined();
      expect(res.errors.link).toBeDefined();
    }
  });

  it('rejects unknown fields (anti-mass-assignment) and overly deep JSON', () => {
    const defs = [
      { identifier: 'meta', fieldType: 'core.json', isRequired: true, settings: { maxDepth: 2 } },
    ];

    const res = validateAndSanitizeContentFields(registry, defs, {
      meta: { a: { b: { c: { d: 1 } } } },
      injectedField: 'evil',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.meta).toBeDefined();
      expect(res.errors.injectedField).toBeDefined();
    }
  });

  it('validates and sanitizes clean fields properly', () => {
    const defs = [
      { identifier: 'title', fieldType: 'core.text', isRequired: true, settings: {} },
      { identifier: 'published', fieldType: 'core.date', isRequired: true, settings: {} },
      { identifier: 'contact', fieldType: 'core.email', isRequired: true, settings: {} },
      {
        identifier: 'body',
        fieldType: 'core.rich_text',
        isRequired: true,
        settings: { profile: 'standard' },
      },
    ];

    const res = validateAndSanitizeContentFields(registry, defs, {
      title: '  Mon premier article  ',
      published: '2026-11-21',
      contact: 'Editor@Example.COM ',
      body: '<p>Contenu éditorial <strong>sûr</strong>.</p>',
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.title).toBe('Mon premier article');
      expect(res.data.contact).toBe('editor@example.com');
    }
  });
});
