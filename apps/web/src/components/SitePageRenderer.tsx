'use client';

import { useMemo, type ReactElement } from 'react';
import { coreDefaultTheme } from '@cms/theme-default';
import { ContentRenderer, SlotRenderer, ThemeProvider, ThemeRegistry } from '@cms/theme-engine';
import type { PublicDeliveryResponse } from '../lib/delivery-client';
import { corporateDemoTheme } from '../themes/corporate-theme';

type ResolvedContentPayload = Extract<PublicDeliveryResponse, { kind: 'content' }>;

/**
 * Rendu thématisé d'une page publique résolue via la Delivery API (`#20`, `#24`).
 * Utilise le `DesignConfigDto` renvoyé par le Site (chaîne hiérarchique de thèmes + tokens CSS).
 */
export function SitePageRenderer({
  data,
}: {
  readonly data: ResolvedContentPayload;
}): ReactElement {
  const registry = useMemo(() => {
    const reg = new ThemeRegistry();
    reg.register(coreDefaultTheme);
    reg.register(corporateDemoTheme);
    return reg;
  }, []);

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
        <div style={{ maxWidth: '64rem', margin: '0 auto', display: 'grid', gap: '1.25rem' }}>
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
                  href="/"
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
                  {data.site.enabledLanguages.map((lang) => (
                    <a
                      key={lang}
                      href={`?lang=${encodeURIComponent(lang)}`}
                      style={{
                        fontWeight: lang === data.translation.languageCode ? 700 : 400,
                        fontSize: '0.85rem',
                      }}
                    >
                      {lang}
                    </a>
                  ))}
                </nav>
              </header>
            }
          />

          {data.breadcrumbs.length > 0 ? (
            <SlotRenderer
              slotKey="ui.breadcrumb"
              slotProps={{
                items: data.breadcrumbs.map((b) => ({
                  id: b.publicId,
                  label: b.name,
                  href: b.url,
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
            <section style={{ display: 'grid', gap: '0.75rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Contenus de cette rubrique</h2>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(15rem, 1fr))',
                  gap: '0.75rem',
                }}
              >
                {data.children.map((child) => (
                  <a
                    key={child.publicId}
                    href={`${child.url}?lang=${encodeURIComponent(data.translation.languageCode)}`}
                    style={{
                      display: 'block',
                      padding: '1rem',
                      background: 'var(--cms-color-surface)',
                      border: '1px solid var(--cms-color-border)',
                      borderRadius: 'var(--cms-radius-md)',
                      textDecoration: 'none',
                      color: 'inherit',
                    }}
                  >
                    <strong>{child.name}</strong>
                    <div style={{ fontSize: '0.8rem', color: 'var(--cms-color-muted)' }}>
                      {child.contentTypeIdentifier}
                    </div>
                  </a>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </ThemeProvider>
  );
}
