import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { coreAdminTheme } from '@cms/theme-admin';
import { coreDefaultTheme } from '@cms/theme-default';
import {
  ContentRenderer,
  FieldRenderer,
  SlotRenderer,
  ThemeErrorBoundary,
  ThemeProvider,
  ThemeRegistry,
} from '@cms/theme-engine';
import { resolveNameSchemaPreview } from '../i18n/admin-i18n';

describe('SSR Rendering & Admin Helpers — @cms/theme-engine, @cms/theme-default & @cms/theme-admin', () => {
  const registry = new ThemeRegistry();
  registry.register(coreDefaultTheme);
  registry.register(coreAdminTheme);

  const siteDesign = {
    identifier: 'default_site',
    target: 'site' as const,
    themes: ['core.default'],
    tokenOverrides: { 'color-primary': '#0f766e' },
  };

  it('renders ContentRenderer, FieldRenderer, and SlotRenderer (breadcrumb, sitemap, layout) cleanly via SSR', () => {
    const html = renderToStaticMarkup(
      <ThemeProvider registry={registry} design={siteDesign}>
        <SlotRenderer
          slotKey="ui.breadcrumb"
          slotProps={{
            items: [
              { id: '1', label: 'Accueil', href: '/' },
              { id: '2', label: 'Blog', href: '/blog' },
            ],
          }}
        />
        <SlotRenderer
          slotKey="ui.sitemap"
          slotProps={{
            root: {
              publicId: 'root',
              name: 'Accueil',
              contentTypeIdentifier: 'site_root',
              url: '/',
              children: [
                {
                  publicId: 'blog',
                  name: 'Blog',
                  contentTypeIdentifier: 'folder',
                  url: '/blog',
                  children: [],
                },
              ],
            },
            currentPath: '/blog',
          }}
        />
        <ContentRenderer
          viewType="full"
          contentType="article"
          name="Premier article"
          fieldDefinitions={[
            {
              identifier: 'title',
              fieldType: 'core.text',
              label: { 'fr-FR': 'Titre' },
              fieldGroup: 'content',
              position: 0,
              isRequired: true,
              isTranslatable: true,
              isSearchable: true,
              settings: {},
            },
            {
              identifier: 'body',
              fieldType: 'core.rich_text',
              label: { 'fr-FR': 'Corps' },
              fieldGroup: 'content',
              position: 1,
              isRequired: false,
              isTranslatable: true,
              isSearchable: true,
              settings: {},
            },
            {
              identifier: 'flag',
              fieldType: 'core.boolean',
              label: { 'fr-FR': 'Actif' },
              fieldGroup: 'content',
              position: 2,
              isRequired: false,
              isTranslatable: false,
              isSearchable: false,
              settings: {},
            },
            {
              identifier: 'link',
              fieldType: 'core.url',
              label: { 'fr-FR': 'Lien' },
              fieldGroup: 'content',
              position: 3,
              isRequired: false,
              isTranslatable: false,
              isSearchable: false,
              settings: {},
            },
          ]}
          fields={{
            title: 'Bienvenue',
            body: '<p>Paragraphe sûr</p>',
            flag: true,
            link: { href: 'https://example.com', label: 'Voir plus', openInNewTab: true },
          }}
        />
        <FieldRenderer
          contentType="article"
          field={{
            identifier: 'accent',
            fieldType: 'core.color',
            label: { 'fr-FR': 'Accent' },
            fieldGroup: 'content',
            position: 4,
            isRequired: false,
            isTranslatable: false,
            isSearchable: false,
            settings: {},
          }}
          value="#0f766e"
        />
        <FieldRenderer
          contentType="article"
          field={{
            identifier: 'photo',
            fieldType: 'core.image',
            label: { 'fr-FR': 'Photo' },
            fieldGroup: 'content',
            position: 5,
            isRequired: false,
            isTranslatable: false,
            isSearchable: false,
            settings: {},
          }}
          value={{
            mediaAssetId: '11111111-1111-4111-8111-111111111111',
            alt: 'Photo une',
            caption: 'Légende',
          }}
        />
        <FieldRenderer
          contentType="article"
          field={{
            identifier: 'coords',
            fieldType: 'core.geo_point',
            label: { 'fr-FR': 'GPS' },
            fieldGroup: 'content',
            position: 6,
            isRequired: false,
            isTranslatable: false,
            isSearchable: false,
            settings: {},
          }}
          value={{ latitude: 48.85, longitude: 2.35 }}
        />
        <ContentRenderer
          viewType="card"
          contentType="article"
          name="Carte article"
          fieldDefinitions={[]}
          fields={{}}
        />
      </ThemeProvider>,
    );

    expect(html).toContain('Premier article');
    expect(html).toContain('Bienvenue');
    expect(html).toContain('Paragraphe sûr');
    expect(html).toContain('Voir plus');
    expect(html).toContain('Accueil');
    expect(html).toContain('Blog');
    expect(html).toContain('data-cms-design="default_site"');
  });

  it('renders core.admin layout.admin.shell and ThemeErrorBoundary normal children', () => {
    const adminDesign = {
      identifier: 'admin_design',
      target: 'admin' as const,
      themes: ['core.admin', 'core.default'],
      tokenOverrides: {},
    };
    const html = renderToStaticMarkup(
      <ThemeProvider registry={registry} design={adminDesign}>
        <ThemeErrorBoundary fallback={<div>ERR</div>}>
          <SlotRenderer
            slotKey="layout.admin.shell"
            slotProps={{
              title: 'CMS Admin',
              userEmail: 'admin@cms.local',
              mfaEnabled: true,
              activeNav: 'content',
              onNavigate: () => undefined,
              onLogout: () => undefined,
              children: <p>Contenu principal</p>,
            }}
          />
        </ThemeErrorBoundary>
      </ThemeProvider>,
    );

    expect(html).toContain('CMS Admin');
    expect(html).toContain('admin@cms.local');
    expect(html).toContain('Contenu principal');
  });

  it('computes client-side nameSchema live previews identically to server resolver', () => {
    expect(resolveNameSchemaPreview('<name|short_name>', { short_name: 'Court' })).toBe('Court');
    expect(
      resolveNameSchemaPreview('<first_name> <last_name>', {
        first_name: 'Grace',
        last_name: 'Hopper',
      }),
    ).toBe('Grace Hopper');
    expect(resolveNameSchemaPreview('<summary>', { summary: '<p>Texte <b>HTML</b></p>' })).toBe(
      'Texte HTML',
    );
    expect(resolveNameSchemaPreview('<cover>', { cover: { alt: 'Bannière' } })).toBe('Bannière');
    expect(resolveNameSchemaPreview('', { title: 'Test' })).toBe('');
  });
});
