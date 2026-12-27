import { describe, expect, it } from 'vitest';
import { createDefaultFieldTypeRegistry, validateAndSanitizeContentFields } from './registry.ts';

const VALID_UUID_1 = '11111111-1111-4111-8111-111111111111';
const VALID_UUID_2 = '22222222-2222-4222-8222-222222222222';

describe('SECURITY & Catalog — @cms/field-types', () => {
  const registry = createDefaultFieldTypeRegistry();

  it('registers all 20 official core FieldTypes with FR/EN labels and prevents duplicate registration', () => {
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

    const labels = registry.listLabels();
    for (const id of ids) {
      expect(labels[id]?.['fr-FR']).toBeTruthy();
      expect(labels[id]?.['en-US']).toBeTruthy();
    }

    const textDef = registry.get('core.text')!;
    expect(() => registry.register(textDef)).toThrow(/déjà enregistré/);
  });

  it('validates, sanitizes, and extracts search text across all 20 core FieldTypes', () => {
    const defs = [
      {
        identifier: 'f_text',
        fieldType: 'core.text',
        isRequired: true,
        settings: { minLength: 2, maxLength: 50 },
      },
      {
        identifier: 'f_textarea',
        fieldType: 'core.textarea',
        isRequired: true,
        settings: { minLength: 2, maxLength: 500 },
      },
      {
        identifier: 'f_rich',
        fieldType: 'core.rich_text',
        isRequired: true,
        settings: { profile: 'standard' },
      },
      { identifier: 'f_slug', fieldType: 'core.slug', isRequired: true, settings: {} },
      {
        identifier: 'f_image',
        fieldType: 'core.image',
        isRequired: true,
        settings: { requireAlt: true },
      },
      { identifier: 'f_file', fieldType: 'core.file', isRequired: true, settings: {} },
      { identifier: 'f_date', fieldType: 'core.date', isRequired: true, settings: {} },
      { identifier: 'f_datetime', fieldType: 'core.datetime', isRequired: true, settings: {} },
      {
        identifier: 'f_int',
        fieldType: 'core.integer',
        isRequired: true,
        settings: { min: 1, max: 100 },
      },
      {
        identifier: 'f_float',
        fieldType: 'core.float',
        isRequired: true,
        settings: { min: 0.5, max: 99.5 },
      },
      { identifier: 'f_bool', fieldType: 'core.boolean', isRequired: true, settings: {} },
      {
        identifier: 'f_select',
        fieldType: 'core.select',
        isRequired: true,
        settings: {
          options: [
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ],
          multiple: false,
        },
      },
      {
        identifier: 'f_select_multi',
        fieldType: 'core.select',
        isRequired: true,
        settings: {
          options: [
            { value: 'x', label: 'X' },
            { value: 'y', label: 'Y' },
          ],
          multiple: true,
        },
      },
      { identifier: 'f_email', fieldType: 'core.email', isRequired: true, settings: {} },
      { identifier: 'f_url', fieldType: 'core.url', isRequired: true, settings: {} },
      { identifier: 'f_color', fieldType: 'core.color', isRequired: true, settings: {} },
      { identifier: 'f_geo', fieldType: 'core.geo_point', isRequired: true, settings: {} },
      { identifier: 'f_json', fieldType: 'core.json', isRequired: true, settings: { maxDepth: 3 } },
      {
        identifier: 'f_crel',
        fieldType: 'core.content_relation',
        isRequired: true,
        settings: { multiple: true, maxItems: 5 },
      },
      {
        identifier: 'f_lrel',
        fieldType: 'core.location_relation',
        isRequired: true,
        settings: { multiple: true, maxItems: 5 },
      },
      {
        identifier: 'f_rep',
        fieldType: 'core.repeater',
        isRequired: true,
        settings: { maxItems: 5 },
      },
    ];

    const res = validateAndSanitizeContentFields(registry, defs, {
      f_text: '  Mon titre  ',
      f_textarea: '  Ligne 1\nLigne 2  ',
      f_rich: '  <p>Texte <strong>riche</strong></p>  ',
      f_slug: 'mon-article-2026',
      f_image: {
        mediaAssetId: VALID_UUID_1,
        alt: 'Bannière',
        caption: 'Légende',
        focalPoint: { x: 0.5, y: 0.5 },
      },
      f_file: { mediaAssetId: VALID_UUID_1, label: 'Rapport.pdf' },
      f_date: '2026-12-27',
      f_datetime: { isoUtc: '2026-12-27T10:00:00Z', timezone: 'Europe/Paris' },
      f_int: 42,
      f_float: 3.14,
      f_bool: true,
      f_select: 'a',
      f_select_multi: ['x', 'y'],
      f_email: 'Editor@Example.COM ',
      f_url: { href: 'https://example.com', label: 'Site', openInNewTab: true },
      f_color: '#0f766e',
      f_geo: { latitude: 48.8566, longitude: 2.3522 },
      f_json: { nested: { flag: true } },
      f_crel: [VALID_UUID_1, VALID_UUID_1, VALID_UUID_2],
      f_lrel: [VALID_UUID_2, VALID_UUID_2],
      f_rep: [{ title: 'Item 1' }],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.f_text).toBe('Mon titre');
      expect(res.data.f_textarea).toBe('Ligne 1\nLigne 2');
      expect(res.data.f_email).toBe('editor@example.com');
      expect(res.data.f_crel).toEqual([VALID_UUID_1, VALID_UUID_2]);
      expect(res.data.f_lrel).toEqual([VALID_UUID_2]);

      // Vérifie toSearchText sur chaque type
      for (const def of defs) {
        const ft = registry.get(def.fieldType)!;
        expect(typeof ft.toSearchText(res.data[def.identifier])).toBe('string');
      }
      expect(registry.get('core.rich_text')!.toSearchText('<p>Hello <b>World</b></p>')).toBe(
        'Hello World',
      );
      expect(registry.get('core.select')!.toSearchText(['x', 'y'])).toBe('x y');
    }
  });

  it('rejects XSS payloads in core.rich_text, newlines in core.text, bad select options, and javascript: URLs', () => {
    const defs = [
      { identifier: 'title', fieldType: 'core.text', isRequired: true, settings: {} },
      { identifier: 'body', fieldType: 'core.rich_text', isRequired: true, settings: {} },
      { identifier: 'link', fieldType: 'core.url', isRequired: false, settings: {} },
      {
        identifier: 'status',
        fieldType: 'core.select',
        isRequired: true,
        settings: { options: [{ value: 'open', label: 'Open' }], multiple: false },
      },
      { identifier: 'color', fieldType: 'core.color', isRequired: false, settings: {} },
      {
        identifier: 'rep',
        fieldType: 'core.repeater',
        isRequired: false,
        settings: { maxItems: 5 },
      },
    ];

    const res = validateAndSanitizeContentFields(registry, defs, {
      title: 'Ligne1\nLigne2',
      body: '<p>Hello</p><img src=x onerror=alert(1)>',
      link: { href: 'javascript:alert(1)', openInNewTab: false },
      status: 'unauthorized_option',
      color: 'red; background:url(https://evil.test)',
      rep: [{ a: { b: { c: { d: 'too deep' } } } }],
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.title).toBeDefined();
      expect(res.errors.body).toBeDefined();
      expect(res.errors.link).toBeDefined();
      expect(res.errors.status).toBeDefined();
      expect(res.errors.color).toBeDefined();
      expect(res.errors.rep).toBeDefined();
    }
  });

  it('rejects unknown fields (anti-mass-assignment), missing required fields, unknown FieldTypes, and overly deep JSON', () => {
    const defs = [
      { identifier: 'req', fieldType: 'core.text', isRequired: true, settings: {} },
      { identifier: 'opt', fieldType: 'core.text', isRequired: false, settings: {} },
      { identifier: 'bad_ft', fieldType: 'unknown.ft', isRequired: false, settings: {} },
      { identifier: 'meta', fieldType: 'core.json', isRequired: true, settings: { maxDepth: 2 } },
    ];

    const res = validateAndSanitizeContentFields(registry, defs, {
      req: undefined,
      opt: null,
      bad_ft: 'abc',
      meta: { a: { b: { c: { d: 1 } } } },
      injectedField: 'evil',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.req).toBeDefined();
      expect(res.errors.opt).toBeUndefined();
      expect(res.errors.bad_ft).toBeDefined();
      expect(res.errors.meta).toBeDefined();
      expect(res.errors.injectedField).toBeDefined();
    }

    const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"req":"ok"}') as Record<
      string,
      unknown
    >;
    const protoRes = validateAndSanitizeContentFields(
      registry,
      [{ identifier: 'req', fieldType: 'core.text', isRequired: true, settings: {} }],
      protoPayload,
    );
    expect(protoRes.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
