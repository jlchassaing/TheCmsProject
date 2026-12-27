import type { ReactElement } from 'react';
import type { DeliveryNavigationNodeDto } from '@cms/shared-types';
import {
  CORE_DEFAULT_THEME_ID,
  FieldRenderer,
  type CmsThemeDefinition,
  type ContentTemplateProps,
  type FieldTemplateProps,
} from '@cms/theme-engine';
import { isSafePublicUrl } from '@cms/validation';

/**
 * Vue générique `full` par défaut : sait rendre n'importe quel `ContentType`
 * en itérant sur ses `FieldDefinitions` et en déléguant chaque champ à `<FieldRenderer />`.
 */
function DefaultFullContentView({
  contentType,
  name,
  fieldDefinitions,
  fields,
}: ContentTemplateProps): ReactElement {
  return (
    <article
      data-cms-view="full"
      data-cms-content-type={contentType}
      style={{
        background: 'var(--cms-color-surface)',
        color: 'var(--cms-color-text)',
        border: '1px solid var(--cms-color-border)',
        borderRadius: 'var(--cms-radius-md)',
        padding: '1.5rem',
      }}
    >
      <header style={{ marginBottom: '1rem' }}>
        <h1 style={{ fontFamily: 'var(--cms-font-heading)', margin: 0 }}>{name}</h1>
      </header>
      <div style={{ display: 'grid', gap: '1rem' }}>
        {fieldDefinitions.map((def) => (
          <section key={def.identifier} data-cms-field={def.identifier}>
            <FieldRenderer contentType={contentType} field={def} value={fields[def.identifier]} />
          </section>
        ))}
      </div>
    </article>
  );
}

/** Vue générique `card` par défaut applicable à tout `ContentType`. */
function DefaultCardContentView({ contentType, name }: ContentTemplateProps): ReactElement {
  return (
    <article
      data-cms-view="card"
      data-cms-content-type={contentType}
      style={{
        background: 'var(--cms-color-surface)',
        border: '1px solid var(--cms-color-border)',
        borderRadius: 'var(--cms-radius-md)',
        padding: '1rem',
      }}
    >
      <h3 style={{ margin: 0, fontFamily: 'var(--cms-font-heading)' }}>{name}</h3>
      <small style={{ color: 'var(--cms-color-muted)' }}>{contentType}</small>
    </article>
  );
}

/** Vue générique `line` par défaut applicable à tout `ContentType`. */
function DefaultLineContentView({ contentType, name }: ContentTemplateProps): ReactElement {
  return (
    <div data-cms-view="line" data-cms-content-type={contentType} style={{ padding: '0.5rem 0' }}>
      <strong>{name}</strong>{' '}
      <span style={{ color: 'var(--cms-color-muted)' }}>({contentType})</span>
    </div>
  );
}

/** Template de champ fallback générique. */
function DefaultFallbackField({ value }: FieldTemplateProps): ReactElement {
  if (value === null || value === undefined) {
    return <span />;
  }
  return <span>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</span>;
}

/** Template par défaut pour `core.text`. */
function DefaultTextField({ value }: FieldTemplateProps): ReactElement {
  return <span>{typeof value === 'string' ? value : ''}</span>;
}

/** Template par défaut pour `core.textarea`. */
function DefaultTextareaField({ value }: FieldTemplateProps): ReactElement {
  return (
    <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{typeof value === 'string' ? value : ''}</p>
  );
}

/**
 * Template par défaut pour `core.rich_text`.
 *
 * @security Consomme exclusivement du HTML préalablement validé côté serveur par
 *           `RichTextServerValidator` et encadré par la CSP stricte du site.
 */
function DefaultRichTextField({ value }: FieldTemplateProps): ReactElement {
  const html = typeof value === 'string' ? value : '';
  return <div className="cms-richtext" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Template par défaut pour `core.url` avec vérification défensive du protocole. */
function DefaultUrlField({ value }: FieldTemplateProps): ReactElement | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const { href, label, openInNewTab } = value as {
    href?: unknown;
    label?: unknown;
    openInNewTab?: unknown;
  };
  if (typeof href !== 'string' || !isSafePublicUrl(href)) {
    return null;
  }
  return (
    <a
      href={href}
      target={openInNewTab === true ? '_blank' : undefined}
      rel={openInNewTab === true ? 'noopener noreferrer' : undefined}
      style={{ color: 'var(--cms-color-primary)' }}
    >
      {typeof label === 'string' && label.length > 0 ? label : href}
    </a>
  );
}

/** Template par défaut pour `core.boolean`. */
function DefaultBooleanField({ value }: FieldTemplateProps): ReactElement {
  return <span>{value === true ? 'Oui' : 'Non'}</span>;
}

/** Template par défaut pour `core.date` et `core.datetime`. */
function DefaultDateField({ value }: FieldTemplateProps): ReactElement {
  const iso =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object' && 'isoUtc' in value
        ? String((value as { isoUtc: unknown }).isoUtc)
        : '';
  return <time dateTime={iso}>{iso}</time>;
}

/** Template par défaut pour `core.color`. */
function DefaultColorField({ value }: FieldTemplateProps): ReactElement {
  const color = typeof value === 'string' ? value : '#000000';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
      <span
        style={{
          display: 'inline-block',
          width: '1rem',
          height: '1rem',
          borderRadius: '0.25rem',
          backgroundColor: color,
          border: '1px solid var(--cms-color-border)',
        }}
      />
      <code>{color}</code>
    </span>
  );
}

/** Élément d'interface par défaut `ui.breadcrumb` (liens `href` côté Web ou boutons `onClick` côté Admin). */
function DefaultBreadcrumb({
  items,
}: {
  readonly items: readonly {
    readonly id: string;
    readonly label: string;
    readonly href?: string;
    readonly onClick?: () => void;
  }[];
}): ReactElement {
  return (
    <nav
      aria-label="Fil d'Ariane"
      style={{ fontSize: '0.875rem', color: 'var(--cms-color-muted)' }}
    >
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <span key={item.id}>
            {idx > 0 ? <span aria-hidden="true"> / </span> : ''}
            {!isLast && item.href ? (
              <a
                href={item.href}
                style={{ color: 'var(--cms-color-primary)', textDecoration: 'none' }}
              >
                {item.label}
              </a>
            ) : !isLast && item.onClick ? (
              <button
                type="button"
                className="cms-breadcrumb-btn"
                onClick={item.onClick}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: '0.1rem 0.2rem',
                  color: 'var(--cms-color-primary)',
                  font: 'inherit',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                {item.label}
              </button>
            ) : (
              <span
                aria-current={isLast ? 'page' : undefined}
                style={{ fontWeight: isLast ? 600 : 400, color: 'var(--cms-color-text)' }}
              >
                {item.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}

function containsLocation(node: DeliveryNavigationNodeDto, targetPublicId?: string): boolean {
  if (!targetPublicId) return false;
  if (node.publicId === targetPublicId) return true;
  return node.children.some((child) => containsLocation(child, targetPublicId));
}

function buildSafeNavHref(url: string, langParam?: string): string {
  const href = langParam ? `${url}?lang=${langParam}` : url;
  return isSafePublicUrl(href) || href.startsWith('/') ? href : '/';
}

function HorizontalSubmenuItems({
  nodes,
  currentPublicId,
  langParam,
  depth = 0,
}: {
  readonly nodes: readonly DeliveryNavigationNodeDto[];
  readonly currentPublicId?: string | undefined;
  readonly langParam?: string | undefined;
  readonly depth?: number;
}): ReactElement {
  return (
    <ul
      style={{
        margin: 0,
        padding: depth > 0 ? '0.2rem 0 0 0.75rem' : 0,
        display: 'grid',
        gap: '0.15rem',
      }}
    >
      {nodes.map((node) => {
        const isCurrent = node.publicId === currentPublicId;
        return (
          <li key={node.publicId} style={{ listStyle: 'none', margin: 0 }}>
            <a
              href={buildSafeNavHref(node.url, langParam)}
              aria-current={isCurrent ? 'page' : undefined}
              style={{
                display: 'block',
                padding: '0.35rem 0.65rem',
                borderRadius: 'var(--cms-radius-sm)',
                textDecoration: 'none',
                fontSize: '0.84rem',
                fontWeight: isCurrent ? 700 : 500,
                color: isCurrent ? '#ffffff' : 'var(--cms-color-text)',
                background: isCurrent ? 'var(--cms-color-primary)' : 'transparent',
                whiteSpace: 'nowrap',
              }}
            >
              {node.name}
            </a>
            {node.children.length > 0 ? (
              <HorizontalSubmenuItems
                nodes={node.children}
                currentPublicId={currentPublicId}
                langParam={langParam}
                depth={depth + 1}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Élément d'interface par défaut `ui.sitemap` : menu horizontal cliquable basé sur le chemin de fer. */
function DefaultSitemap({
  tree,
  currentPublicId,
  language,
}: {
  readonly tree: DeliveryNavigationNodeDto | null;
  readonly currentPublicId?: string;
  readonly language?: string;
}): ReactElement | null {
  if (!tree) return null;
  const isEnglish = language?.startsWith('en') ?? false;
  const langParam = language ? encodeURIComponent(language) : undefined;
  const isRootCurrent = tree.publicId === currentPublicId;

  return (
    <nav
      aria-label={isEnglish ? 'Main navigation' : 'Navigation principale'}
      style={{
        background: 'var(--cms-color-surface)',
        border: '1px solid var(--cms-color-border)',
        borderRadius: 'var(--cms-radius-md)',
        padding: '0.5rem 0.75rem',
      }}
    >
      <ul
        style={{
          margin: 0,
          padding: 0,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '0.35rem',
        }}
      >
        <li style={{ listStyle: 'none', margin: 0 }}>
          <a
            href={buildSafeNavHref(tree.url, langParam)}
            aria-current={isRootCurrent ? 'page' : undefined}
            style={{
              display: 'inline-block',
              padding: '0.4rem 0.75rem',
              borderRadius: 'var(--cms-radius-sm)',
              textDecoration: 'none',
              fontSize: '0.875rem',
              fontWeight: isRootCurrent ? 700 : 600,
              color: isRootCurrent ? '#ffffff' : 'var(--cms-color-text)',
              background: isRootCurrent ? 'var(--cms-color-primary)' : 'transparent',
            }}
          >
            {tree.name}
          </a>
        </li>

        {tree.children.map((item) => {
          const isCurrent = item.publicId === currentPublicId;
          const isBranchActive = containsLocation(item, currentPublicId);

          if (item.children.length === 0) {
            return (
              <li key={item.publicId} style={{ listStyle: 'none', margin: 0 }}>
                <a
                  href={buildSafeNavHref(item.url, langParam)}
                  aria-current={isCurrent ? 'page' : undefined}
                  style={{
                    display: 'inline-block',
                    padding: '0.4rem 0.75rem',
                    borderRadius: 'var(--cms-radius-sm)',
                    textDecoration: 'none',
                    fontSize: '0.875rem',
                    fontWeight: isCurrent ? 700 : 500,
                    color: isCurrent ? '#ffffff' : 'var(--cms-color-text)',
                    background: isCurrent ? 'var(--cms-color-primary)' : 'transparent',
                  }}
                >
                  {item.name}
                </a>
              </li>
            );
          }

          return (
            <li key={item.publicId} style={{ listStyle: 'none', margin: 0, position: 'relative' }}>
              <details style={{ position: 'relative' }}>
                <summary
                  style={{
                    listStyle: 'none',
                    cursor: 'pointer',
                    padding: '0.4rem 0.75rem',
                    borderRadius: 'var(--cms-radius-sm)',
                    fontSize: '0.875rem',
                    fontWeight: isBranchActive ? 700 : 500,
                    color: isCurrent
                      ? '#ffffff'
                      : isBranchActive
                        ? 'var(--cms-color-primary)'
                        : 'var(--cms-color-text)',
                    background: isCurrent ? 'var(--cms-color-primary)' : 'transparent',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    userSelect: 'none',
                  }}
                >
                  <span>{item.name}</span>
                  <span aria-hidden="true" style={{ fontSize: '0.7rem' }}>
                    ▾
                  </span>
                </summary>
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 0.35rem)',
                    left: 0,
                    zIndex: 20,
                    minWidth: '14rem',
                    padding: '0.45rem',
                    background: 'var(--cms-color-surface)',
                    border: '1px solid var(--cms-color-border)',
                    borderRadius: 'var(--cms-radius-md)',
                    boxShadow: '0 10px 24px -10px rgba(15, 23, 42, 0.25)',
                    display: 'grid',
                    gap: '0.2rem',
                  }}
                >
                  <a
                    href={buildSafeNavHref(item.url, langParam)}
                    aria-current={isCurrent ? 'page' : undefined}
                    style={{
                      display: 'block',
                      padding: '0.35rem 0.65rem',
                      borderRadius: 'var(--cms-radius-sm)',
                      textDecoration: 'none',
                      fontSize: '0.84rem',
                      fontWeight: 700,
                      color: isCurrent ? '#ffffff' : 'var(--cms-color-primary)',
                      background: isCurrent ? 'var(--cms-color-primary)' : 'transparent',
                      borderBottom: '1px solid var(--cms-color-border)',
                      marginBottom: '0.15rem',
                    }}
                  >
                    {item.name}
                  </a>
                  <HorizontalSubmenuItems
                    nodes={item.children}
                    currentPublicId={currentPublicId}
                    langParam={langParam}
                  />
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Thème universel par défaut **`core.default`**.
 *
 * Toujours présent en fin de chaîne de résolution de tout `Design`, il garantit
 * un affichage propre et sécurisé pour n'importe quel `ContentType` et tous les `FieldTypes`.
 */
export const coreDefaultTheme: CmsThemeDefinition = {
  id: CORE_DEFAULT_THEME_ID,
  name: 'Core Default Theme',
  version: '0.1.0',
  tokens: {
    'color-primary': '#1d4ed8',
    'color-secondary': '#475569',
    'color-surface': '#ffffff',
    'color-background': '#f8fafc',
    'color-text': '#0f172a',
    'color-muted': '#64748b',
    'color-border': '#e2e8f0',
    'color-danger': '#dc2626',
    'color-success': '#16a34a',
    'font-sans': 'system-ui, -apple-system, sans-serif',
    'font-heading': 'system-ui, -apple-system, sans-serif',
    'font-mono': 'ui-monospace, monospace',
    'radius-sm': '0.25rem',
    'radius-md': '0.5rem',
    'radius-lg': '0.75rem',
    'spacing-unit': '1rem',
  },
  templates: {
    'content.full.default': DefaultFullContentView,
    'content.card.default': DefaultCardContentView,
    'content.line.default': DefaultLineContentView,
    'content.embed.default': DefaultCardContentView,
    'content.preview.default': DefaultFullContentView,
    'field.default': DefaultFallbackField,
    'field.core.text': DefaultTextField,
    'field.core.textarea': DefaultTextareaField,
    'field.core.rich_text': DefaultRichTextField,
    'field.core.url': DefaultUrlField,
    'field.core.boolean': DefaultBooleanField,
    'field.core.date': DefaultDateField,
    'field.core.datetime': DefaultDateField,
    'field.core.color': DefaultColorField,
    'ui.breadcrumb': DefaultBreadcrumb,
    'ui.sitemap': DefaultSitemap,
  },
};
