import type { ReactElement } from 'react';
import { CORE_DEFAULT_THEME_ID, type CmsThemeDefinition } from '@cms/theme-engine';

/**
 * En-tête personnalisé du thème enfant de démonstration **`acme.corporate`** (`#24`).
 */
function CorporateSiteHeader({
  siteName,
  languages,
  currentLanguage,
}: {
  readonly siteName: string;
  readonly languages: readonly string[];
  readonly currentLanguage: string;
}): ReactElement {
  return (
    <header
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '1rem 1.5rem',
        background: 'var(--cms-color-primary)',
        color: '#ffffff',
        borderRadius: 'var(--cms-radius-md)',
        marginBottom: '1.5rem',
      }}
    >
      <a
        href="/"
        style={{ color: '#ffffff', textDecoration: 'none', fontWeight: 700, fontSize: '1.15rem' }}
      >
        {siteName}
      </a>
      <nav aria-label="Langues" style={{ display: 'flex', gap: '0.5rem' }}>
        {languages.map((lang) => (
          <a
            key={lang}
            href={`?lang=${encodeURIComponent(lang)}`}
            style={{
              color: '#ffffff',
              fontWeight: lang === currentLanguage ? 700 : 400,
              textDecoration: lang === currentLanguage ? 'underline' : 'none',
              fontSize: '0.85rem',
            }}
          >
            {lang}
          </a>
        ))}
      </nav>
    </header>
  );
}

/**
 * Thème enfant de démonstration **`acme.corporate`** étendant `core.default` (`#24`).
 *
 * Surcharge uniquement l'en-tête (`layout.site.header`) et quelques Design Tokens ;
 * tous les `ContentTypes` et les 20 `FieldTypes` héritent automatiquement de `core.default`.
 */
export const corporateDemoTheme: CmsThemeDefinition = {
  id: 'acme.corporate',
  name: 'Acme Corporate Demo Theme',
  version: '0.1.0',
  extends: CORE_DEFAULT_THEME_ID,
  tokens: {
    'color-primary': '#0f766e',
    'color-background': '#f8fafc',
    'color-surface': '#ffffff',
    'radius-md': '0.6rem',
  },
  templates: {
    'layout.site.header': CorporateSiteHeader,
  },
};
