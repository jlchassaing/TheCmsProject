import type { ReactElement } from 'react';
import {
  CORE_DEFAULT_THEME_ID,
  FieldRenderer,
  type CmsThemeDefinition,
  type ContentTemplateProps,
} from '@cms/theme-engine';

/** Props de l'en-tête du site (`layout.site.header`). */
interface CorporateHeaderProps {
  readonly siteName: string;
  readonly languages: readonly string[];
  readonly currentLanguage: string;
  readonly alternateUrls?: Readonly<Record<string, string>>;
  readonly designIdentifier?: string;
  readonly themeChain?: readonly string[];
}

/**
 * En-tête personnalisé du thème enfant **`acme.corporate`** (`#24`).
 * Met en évidence le Design actif, le sélecteur de langue localisé et un lien vers le Back-office.
 */
function CorporateSiteHeader({
  siteName,
  languages,
  currentLanguage,
  alternateUrls,
  designIdentifier,
  themeChain,
}: CorporateHeaderProps): ReactElement {
  return (
    <header
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '1rem',
        padding: '1.1rem 1.5rem',
        background: 'linear-gradient(135deg, #0f172a 0%, var(--cms-color-primary) 100%)',
        color: '#ffffff',
        borderRadius: 'var(--cms-radius-md)',
        boxShadow: '0 10px 25px -10px rgba(15, 23, 42, 0.35)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
        <a
          href={`/?lang=${encodeURIComponent(currentLanguage)}`}
          style={{
            color: '#ffffff',
            textDecoration: 'none',
            fontWeight: 800,
            fontSize: '1.2rem',
            letterSpacing: '-0.02em',
          }}
        >
          ◆ {siteName}
        </a>
        {designIdentifier ? (
          <span
            style={{
              fontSize: '0.72rem',
              padding: '0.2rem 0.6rem',
              borderRadius: '999px',
              background: 'rgba(255, 255, 255, 0.16)',
              border: '1px solid rgba(255, 255, 255, 0.25)',
            }}
          >
            Design : {designIdentifier} ({themeChain?.join(' → ') ?? 'acme.corporate'})
          </span>
        ) : null}
      </div>

      <nav
        aria-label="Navigation et langues"
        style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}
      >
        {languages.map((lang) => {
          const targetPath = alternateUrls?.[lang] ?? '/';
          const isCurrent = lang === currentLanguage;
          return (
            <a
              key={lang}
              href={`${targetPath}?lang=${encodeURIComponent(lang)}`}
              style={{
                padding: '0.28rem 0.65rem',
                borderRadius: '999px',
                background: isCurrent ? '#ffffff' : 'rgba(255, 255, 255, 0.14)',
                color: isCurrent ? '#0f172a' : '#ffffff',
                fontWeight: isCurrent ? 700 : 500,
                textDecoration: 'none',
                fontSize: '0.8rem',
              }}
            >
              {lang}
            </a>
          );
        })}
        <a
          href="http://127.0.0.1:5173"
          target="_blank"
          rel="noopener noreferrer"
          style={{
            padding: '0.28rem 0.7rem',
            borderRadius: 'var(--cms-radius-sm)',
            border: '1px solid rgba(255, 255, 255, 0.35)',
            color: '#ffffff',
            textDecoration: 'none',
            fontSize: '0.8rem',
            fontWeight: 600,
          }}
        >
          Back-office ↗
        </a>
      </nav>
    </header>
  );
}

/**
 * Vue spécialisée `content.full.site_root` du thème **`acme.corporate`** :
 * transforme la racine du site (`/1/4/`) en Hero éditorial de présentation du CMS.
 */
function CorporateSiteRootHero({ name }: ContentTemplateProps): ReactElement {
  const isEnglish = name.toLowerCase() === 'content' || name.toLowerCase().includes('welcome');
  const pillars = isEnglish
    ? [
        'Decoupled Content / Location Tree',
        'RBAC/ABAC & Sessionless Anonymous',
        'Hierarchical Themes & Designs',
        'CKEditor 5 + OWASP ASVS Security',
      ]
    : [
        'Arbre découplé Content / Location',
        'RBAC/ABAC & Anonyme sans session',
        'Thèmes & Designs hiérarchiques',
        'CKEditor 5 + Sécurité OWASP ASVS',
      ];

  return (
    <section
      data-cms-view="full"
      data-cms-content-type="site_root"
      style={{
        padding: '2.25rem 2rem',
        borderRadius: 'var(--cms-radius-md)',
        background: 'linear-gradient(135deg, #ffffff 0%, #ecfeff 100%)',
        border: '1px solid #99f6e4',
        boxShadow: '0 12px 30px -15px rgba(15, 118, 110, 0.28)',
        display: 'grid',
        gap: '1rem',
      }}
    >
      <span
        style={{
          width: 'fit-content',
          fontSize: '0.75rem',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.08em',
          color: 'var(--cms-color-primary)',
          background: '#ccfbf1',
          padding: '0.25rem 0.65rem',
          borderRadius: '999px',
        }}
      >
        TheCmsProject · Headless CMS TypeScript
      </span>
      <h1
        style={{
          margin: 0,
          fontSize: '2.1rem',
          lineHeight: 1.2,
          letterSpacing: '-0.03em',
          color: '#0f172a',
        }}
      >
        {isEnglish
          ? 'Modular, Security-First Headless CMS powered by a Content / Location Tree'
          : 'Un CMS Headless modulaire, orienté sécurité et piloté par un arbre Content / Location'}
      </h1>
      <p
        style={{
          margin: 0,
          fontSize: '1.05rem',
          lineHeight: 1.6,
          color: '#334155',
          maxWidth: '52rem',
        }}
      >
        {isEnglish
          ? 'This public website is rendered by Next.js using the hierarchical Design "showcase_site" (acme.corporate → core.default) over the read-only Delivery API. Switch back to "default_site" in Admin → Sites & Designs to compare themes in real time.'
          : 'Ce site public Next.js est rendu dynamiquement avec le Design hiérarchique « showcase_site » (acme.corporate → core.default) via la Delivery API en lecture seule. Vous pouvez basculer instantanément vers « default_site » dans Admin → Sites & Designs pour observer le changement de thème.'}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.25rem' }}>
        {pillars.map((pill) => (
          <span
            key={pill}
            style={{
              fontSize: '0.82rem',
              fontWeight: 600,
              color: '#0f172a',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              padding: '0.35rem 0.75rem',
              borderRadius: 'var(--cms-radius-sm)',
            }}
          >
            ✓ {pill}
          </span>
        ))}
      </div>
    </section>
  );
}

/**
 * Vue spécialisée `content.full.article` du thème **`acme.corporate`** :
 * met en valeur le chapô et le corps RichText, tout en déléguant chaque champ à `<FieldRenderer />`
 * (qui hérite automatiquement des templates de champs de `core.default`).
 */
function CorporateArticleFullView({
  contentType,
  name,
  fieldDefinitions,
  fields,
}: ContentTemplateProps): ReactElement {
  const summaryDef = fieldDefinitions.find((d) => d.identifier === 'summary');
  const bodyDef = fieldDefinitions.find((d) => d.identifier === 'body');
  const otherDefs = fieldDefinitions.filter(
    (d) => d.identifier !== 'title' && d.identifier !== 'summary' && d.identifier !== 'body',
  );

  return (
    <article
      data-cms-view="full"
      data-cms-content-type={contentType}
      style={{
        background: 'var(--cms-color-surface)',
        border: '1px solid var(--cms-color-border)',
        borderRadius: 'var(--cms-radius-md)',
        padding: '2rem',
        boxShadow: '0 8px 24px -16px rgba(15, 23, 42, 0.25)',
        display: 'grid',
        gap: '1.25rem',
      }}
    >
      <header style={{ display: 'grid', gap: '0.5rem' }}>
        <span
          style={{
            width: 'fit-content',
            fontSize: '0.72rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.07em',
            color: 'var(--cms-color-primary)',
            background: '#f0fdfa',
            border: '1px solid #99f6e4',
            padding: '0.2rem 0.55rem',
            borderRadius: '999px',
          }}
        >
          Article · Thème acme.corporate
        </span>
        <h1 style={{ margin: 0, fontSize: '1.9rem', lineHeight: 1.25, color: '#0f172a' }}>
          {typeof fields.title === 'string' && fields.title.length > 0 ? fields.title : name}
        </h1>
      </header>

      {summaryDef && fields.summary ? (
        <div
          style={{
            padding: '1rem 1.25rem',
            borderLeft: '4px solid var(--cms-color-primary)',
            background: '#f8fafc',
            borderRadius: '0 var(--cms-radius-sm) var(--cms-radius-sm) 0',
            fontSize: '1.05rem',
            lineHeight: 1.6,
            color: '#334155',
          }}
        >
          <FieldRenderer contentType={contentType} field={summaryDef} value={fields.summary} />
        </div>
      ) : null}

      {bodyDef && fields.body ? (
        <div style={{ fontSize: '1rem', lineHeight: 1.75, color: '#1e293b' }}>
          <FieldRenderer contentType={contentType} field={bodyDef} value={fields.body} />
        </div>
      ) : null}

      {otherDefs.map((def) => (
        <section key={def.identifier} data-cms-field={def.identifier}>
          <FieldRenderer contentType={contentType} field={def} value={fields[def.identifier]} />
        </section>
      ))}
    </article>
  );
}

/**
 * Vue spécialisée `content.full.folder` du thème **`acme.corporate`**.
 */
function CorporateFolderFullView({ contentType, name }: ContentTemplateProps): ReactElement {
  return (
    <section
      data-cms-view="full"
      data-cms-content-type={contentType}
      style={{
        padding: '1.5rem 1.75rem',
        borderRadius: 'var(--cms-radius-md)',
        background: '#ffffff',
        border: '1px solid var(--cms-color-border)',
        borderTop: '4px solid var(--cms-color-primary)',
      }}
    >
      <span
        style={{
          fontSize: '0.75rem',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.07em',
          color: 'var(--cms-color-primary)',
        }}
      >
        Rubrique / Dossier
      </span>
      <h1 style={{ margin: '0.35rem 0 0', fontSize: '1.75rem', color: '#0f172a' }}>{name}</h1>
    </section>
  );
}

/**
 * Thème enfant de démonstration **`acme.corporate`** étendant `core.default` (`#24`).
 *
 * Démontre la surcharge sélective :
 * - Surcharge `layout.site.header`, `content.full.site_root`, `content.full.article`, `content.full.folder`
 *   et la palette de Design Tokens.
 * - Hérite automatiquement de `core.default` pour tous les autres `ContentTypes` et les 20 `FieldTypes`.
 */
export const corporateDemoTheme: CmsThemeDefinition = {
  id: 'acme.corporate',
  name: 'Acme Corporate Demo Theme',
  version: '0.2.0',
  extends: CORE_DEFAULT_THEME_ID,
  tokens: {
    'color-primary': '#0f766e',
    'color-secondary': '#1e293b',
    'color-background': '#f1f5f9',
    'color-surface': '#ffffff',
    'color-border': '#cbd5e1',
    'radius-md': '0.75rem',
  },
  templates: {
    'layout.site.header': CorporateSiteHeader,
    'content.full.site_root': CorporateSiteRootHero,
    'content.full.article': CorporateArticleFullView,
    'content.full.folder': CorporateFolderFullView,
  },
};
