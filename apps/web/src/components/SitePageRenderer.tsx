'use client';

import { useMemo, type ReactElement } from 'react';
import type { DeliveryNavigationResponseDto } from '@cms/shared-types';
import { coreDefaultTheme } from '@cms/theme-default';
import { ContentRenderer, SlotRenderer, ThemeProvider, ThemeRegistry } from '@cms/theme-engine';
import type { PublicDeliveryResponse } from '../lib/delivery-client';
import { corporateDemoTheme } from '../themes/corporate-theme';

type ResolvedContentPayload = Extract<PublicDeliveryResponse, { kind: 'content' }>;

/**
 * Rendu thématisé d'une page publique résolue via la Delivery API (`#20`, `#24`).
 * Utilise le `DesignConfigDto` renvoyé par le Site (chaîne hiérarchique de thèmes + tokens CSS)
 * et affiche le chemin de fer cliquable (`ui.sitemap`) chargé depuis `/api/v1/delivery/navigation`.
 */
export function SitePageRenderer({
  data,
  navigation,
}: {
  readonly data: ResolvedContentPayload;
  readonly navigation?: DeliveryNavigationResponseDto | null;
}): ReactElement {
  const registry = useMemo(() => {
    const reg = new ThemeRegistry();
    reg.register(coreDefaultTheme);
    reg.register(corporateDemoTheme);
    return reg;
  }, []);

  const langParam = encodeURIComponent(data.translation.languageCode);

  return (
    <ThemeProvider registry={registry} design={data.design}>
      <div
        style={{
          minHeight: '100vh',
          background: 'var(--cms-color-background)',
          color: 'var(--cms-color-text)',
          fontFamily: 'var(--cms-font-sans)',
          padding: '1.5rem',
        }}
      >
        <div style={{ maxWidth: '68rem', margin: '0 auto', display: 'grid', gap: '1.5rem' }}>
          {data.isPreview ? (
            <div
              style={{
                padding: '0.65rem 1rem',
                background: '#fef3c7',
                color: '#92400e',
                borderRadius: 'var(--cms-radius-sm)',
                fontWeight: 600,
              }}
            >
              Mode prévisualisation sécurisée — Brouillon v{data.content.versionNo} (non indexé, non
              mis en cache)
            </div>
          ) : null}

          <SlotRenderer
            slotKey="layout.site.header"
            slotProps={{
              siteName: data.site.name,
              languages: data.site.enabledLanguages,
              currentLanguage: data.translation.languageCode,
              alternateUrls: data.alternateUrls,
              designIdentifier: data.design.identifier,
              themeChain: data.design.themes,
            }}
            fallback={
              <header
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingBottom: '0.75rem',
                  borderBottom: '1px solid var(--cms-color-border)',
                }}
              >
                <a
                  href={`/?lang=${langParam}`}
                  style={{
                    color: 'var(--cms-color-primary)',
                    fontWeight: 700,
                    textDecoration: 'none',
                    fontSize: '1.2rem',
                  }}
                >
                  {data.site.name}
                </a>
                <nav aria-label="Langues" style={{ display: 'flex', gap: '0.5rem' }}>
                  {data.site.enabledLanguages.map((lang) => {
                    const targetPath = data.alternateUrls[lang] ?? '/';
                    return (
                      <a
                        key={lang}
                        href={`${targetPath}?lang=${encodeURIComponent(lang)}`}
                        style={{
                          fontWeight: lang === data.translation.languageCode ? 700 : 400,
                          fontSize: '0.85rem',
                        }}
                      >
                        {lang}
                      </a>
                    );
                  })}
                </nav>
              </header>
            }
          />

          {navigation?.tree ? (
            <SlotRenderer
              slotKey="ui.sitemap"
              slotProps={{
                tree: navigation.tree,
                currentPublicId: data.location.publicId,
                language: data.translation.languageCode,
              }}
            />
          ) : null}

          {data.breadcrumbs.length > 0 ? (
            <SlotRenderer
              slotKey="ui.breadcrumb"
              slotProps={{
                items: data.breadcrumbs.map((b) => ({
                  id: b.publicId,
                  label: b.name,
                  href: `${b.url}?lang=${langParam}`,
                })),
              }}
            />
          ) : null}

          <main>
            <ContentRenderer
              viewType="full"
              contentType={data.content.contentTypeIdentifier}
              name={data.translation.name}
              fieldDefinitions={data.fieldDefinitions}
              fields={data.translation.fields}
            />
          </main>

          {data.children.length > 0 ? (
            <section style={{ display: 'grid', gap: '0.85rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--cms-color-text)' }}>
                {data.translation.languageCode.startsWith('en')
                  ? 'Explore the CMS'
                  : 'Découvrir TheCmsProject'}
              </h2>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(18rem, 1fr))',
                  gap: '1rem',
                }}
              >
                {data.children.map((child) => (
                  <a
                    key={child.publicId}
                    href={`${child.url}?lang=${langParam}`}
                    style={{
                      display: 'grid',
                      gap: '0.4rem',
                      padding: '1.15rem 1.25rem',
                      background: 'var(--cms-color-surface)',
                      border: '1px solid var(--cms-color-border)',
                      borderLeft: '3px solid var(--cms-color-primary)',
                      borderRadius: 'var(--cms-radius-md)',
                      textDecoration: 'none',
                      color: 'inherit',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '0.72rem',
                        textTransform: 'uppercase',
                        letterSpacing: '0.06em',
                        color: 'var(--cms-color-primary)',
                        fontWeight: 700,
                      }}
                    >
                      {child.contentTypeIdentifier === 'folder' ? '📁 Rubrique' : '📄 Article'}
                    </span>
                    <strong style={{ fontSize: '1.02rem', lineHeight: 1.35 }}>{child.name}</strong>
                    <span style={{ fontSize: '0.8rem', color: 'var(--cms-color-muted)' }}>
                      {child.url} →
                    </span>
                  </a>
                ))}
              </div>
            </section>
          ) : null}

          <footer
            style={{
              marginTop: '1rem',
              paddingTop: '1rem',
              borderTop: '1px solid var(--cms-color-border)',
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              fontSize: '0.8rem',
              color: 'var(--cms-color-muted)',
            }}
          >
            <span>
              Design actif : <code>{data.design.identifier}</code> · Chaîne de thèmes :{' '}
              <code>{data.design.themes.join(' → ')}</code>
            </span>
            <span>
              Changez de Design en 1 clic dans <strong>Admin → Sites &amp; Designs</strong> (
              <code>showcase_site</code> ↔ <code>default_site</code>)
            </span>
          </footer>
        </div>
      </div>
    </ThemeProvider>
  );
}
