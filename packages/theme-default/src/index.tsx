import type { ReactElement } from 'react';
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

/** Élément d'interface par défaut `ui.breadcrumb`. */
function DefaultBreadcrumb({
  items,
}: {
  readonly items: readonly {
    readonly id: string;
    readonly label: string;
    readonly href?: string;
  }[];
}): ReactElement {
  return (
    <nav
      aria-label="Fil d'Ariane"
      style={{ fontSize: '0.875rem', color: 'var(--cms-color-muted)' }}
    >
      {items.map((item, idx) => (
        <span key={item.id}>
          {idx > 0 ? ' / ' : ''}
          {item.href && idx < items.length - 1 ? (
            <a
              href={item.href}
              style={{ color: 'var(--cms-color-primary)', textDecoration: 'none' }}
            >
              {item.label}
            </a>
          ) : (
            <span>{item.label}</span>
          )}
        </span>
      ))}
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
  },
};
