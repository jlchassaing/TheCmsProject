import { lazy, Suspense, useId, type ComponentType, type ReactElement } from 'react';
import type { RichTextFieldSettings } from '@cms/richtext-ckeditor';
import type { FieldDefinitionDto } from '@cms/shared-types';
import { ThemeErrorBoundary } from '@cms/theme-engine';
import { useAdminI18n } from '../i18n/admin-i18n';

/** Chargement paresseux de CKEditor 5 afin de ne pas alourdir le bundle initial du Back-office. */
const LazyCkEditorField = lazy(async () => {
  const mod = await import('@cms/richtext-ckeditor/react');
  return { default: mod.CkEditorField };
});

/** Props standard de tout composant d'édition enregistré dans `FieldTypeUiRegistry`. */
export interface FieldInputProps {
  /** Identifiant HTML unique reliant explicitement `<label htmlFor>` et le champ (RGAA 11.1). */
  readonly inputId: string;
  readonly definition: FieldDefinitionDto;
  readonly value: unknown;
  readonly onChange: (next: unknown) => void;
}

const inputStyle = {
  width: '100%',
  padding: '0.5rem 0.65rem',
  borderRadius: 'var(--cms-radius-sm)',
  border: '1px solid var(--cms-color-border)',
  background: 'var(--cms-color-surface)',
  color: 'var(--cms-color-text)',
  boxSizing: 'border-box' as const,
};

function TextInput({ inputId, definition, value, onChange }: FieldInputProps): ReactElement {
  return (
    <input
      id={inputId}
      type={definition.fieldType === 'core.email' ? 'email' : 'text'}
      required={definition.isRequired}
      aria-required={definition.isRequired || undefined}
      style={inputStyle}
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function TextareaInput({ inputId, definition, value, onChange }: FieldInputProps): ReactElement {
  return (
    <textarea
      id={inputId}
      rows={4}
      required={definition.isRequired}
      aria-required={definition.isRequired || undefined}
      style={inputStyle}
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function RichTextInput({ definition, value, onChange }: FieldInputProps): ReactElement {
  return (
    <Suspense
      fallback={
        <div role="status" style={{ padding: '0.75rem' }}>
          Chargement de CKEditor 5…
        </div>
      }
    >
      <LazyCkEditorField
        value={typeof value === 'string' ? value : ''}
        onChange={(html) => onChange(html)}
        settings={definition.settings as RichTextFieldSettings}
      />
    </Suspense>
  );
}

function NumberInput({ inputId, definition, value, onChange }: FieldInputProps): ReactElement {
  const isInt = definition.fieldType === 'core.integer';
  return (
    <input
      id={inputId}
      type="number"
      step={isInt ? 1 : 'any'}
      required={definition.isRequired}
      aria-required={definition.isRequired || undefined}
      style={inputStyle}
      value={typeof value === 'number' ? value : ''}
      onChange={(e) => {
        const raw = e.target.value;
        onChange(raw === '' ? undefined : isInt ? Number.parseInt(raw, 10) : Number(raw));
      }}
    />
  );
}

function BooleanInput({ inputId, value, onChange }: FieldInputProps): ReactElement {
  return (
    <input
      id={inputId}
      type="checkbox"
      checked={value === true}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

function DateInput({ inputId, definition, value, onChange }: FieldInputProps): ReactElement {
  return (
    <input
      id={inputId}
      type="date"
      required={definition.isRequired}
      aria-required={definition.isRequired || undefined}
      style={inputStyle}
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function ColorInput({ inputId, value, onChange }: FieldInputProps): ReactElement {
  return (
    <input
      id={inputId}
      type="color"
      value={typeof value === 'string' && value.startsWith('#') ? value : '#1d4ed8'}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function UrlInput({ inputId, definition, value, onChange }: FieldInputProps): ReactElement {
  const current =
    value && typeof value === 'object'
      ? (value as { href?: string; label?: string; openInNewTab?: boolean })
      : {};
  return (
    <div style={{ display: 'grid', gap: '0.4rem' }}>
      <input
        id={inputId}
        type="url"
        aria-label="Adresse URL"
        required={definition.isRequired}
        aria-required={definition.isRequired || undefined}
        placeholder="https://example.com ou /chemin-interne"
        style={inputStyle}
        value={current.href ?? ''}
        onChange={(e) =>
          onChange({
            ...current,
            href: e.target.value,
            openInNewTab: Boolean(current.openInNewTab),
          })
        }
      />
      <input
        type="text"
        aria-label="Libellé optionnel du lien"
        placeholder="Libellé optionnel"
        style={inputStyle}
        value={current.label ?? ''}
        onChange={(e) =>
          onChange({
            ...current,
            href: current.href ?? '',
            label: e.target.value,
            openInNewTab: Boolean(current.openInNewTab),
          })
        }
      />
    </div>
  );
}

function JsonFallbackInput({ inputId, value, onChange }: FieldInputProps): ReactElement {
  return (
    <textarea
      id={inputId}
      rows={3}
      style={{ ...inputStyle, fontFamily: 'var(--cms-font-mono)' }}
      value={typeof value === 'string' ? value : JSON.stringify(value ?? '', null, 2)}
      onChange={(e) => {
        try {
          onChange(JSON.parse(e.target.value));
        } catch {
          onChange(e.target.value);
        }
      }}
    />
  );
}

/**
 * Registre modulaire associant chaque `FieldType` à son widget React d'édition Back-office.
 * Extensible par n'importe quel plugin déclarant `admin-ui:register`.
 */
export class FieldTypeUiRegistry {
  private readonly inputs = new Map<string, ComponentType<FieldInputProps>>();

  public registerInput(fieldType: string, component: ComponentType<FieldInputProps>): void {
    this.inputs.set(fieldType, component);
  }

  public getInput(fieldType: string): ComponentType<FieldInputProps> {
    return this.inputs.get(fieldType) ?? JsonFallbackInput;
  }
}

/** Crée le registre UI pré-rempli avec tous les `FieldTypes` du cœur. */
export function createDefaultFieldTypeUiRegistry(): FieldTypeUiRegistry {
  const registry = new FieldTypeUiRegistry();
  registry.registerInput('core.text', TextInput);
  registry.registerInput('core.slug', TextInput);
  registry.registerInput('core.email', TextInput);
  registry.registerInput('core.textarea', TextareaInput);
  registry.registerInput('core.rich_text', RichTextInput);
  registry.registerInput('core.integer', NumberInput);
  registry.registerInput('core.float', NumberInput);
  registry.registerInput('core.boolean', BooleanInput);
  registry.registerInput('core.date', DateInput);
  registry.registerInput('core.color', ColorInput);
  registry.registerInput('core.url', UrlInput);
  return registry;
}

/**
 * Rend le widget d'édition d'une `FieldDefinition` isolé dans un `<ThemeErrorBoundary>`.
 */
export function DynamicFieldInput({
  registry,
  definition,
  value,
  onChange,
}: {
  readonly registry: FieldTypeUiRegistry;
  readonly definition: FieldDefinitionDto;
  readonly value: unknown;
  readonly onChange: (next: unknown) => void;
}): ReactElement {
  const inputId = useId();
  const { pickLocalized, getFieldTypeLabel } = useAdminI18n();
  const InputComponent = registry.getInput(definition.fieldType);
  const label = pickLocalized(definition.label, definition.identifier);
  const fieldTypeLabel = getFieldTypeLabel(definition.fieldType);

  return (
    <div style={{ display: 'grid', gap: '0.35rem' }}>
      <label htmlFor={inputId} style={{ fontWeight: 600, fontSize: '0.875rem' }}>
        {label}
        {definition.isRequired ? (
          <span aria-hidden="true" style={{ color: 'var(--cms-color-danger)' }}>
            {' '}
            *
          </span>
        ) : null}{' '}
        <small style={{ fontWeight: 400, color: 'var(--cms-color-muted)' }}>
          ({fieldTypeLabel})
        </small>
      </label>
      <ThemeErrorBoundary
        fallback={
          <div role="alert" style={{ color: 'var(--cms-color-danger)', fontSize: '0.875rem' }}>
            Erreur de rendu sur le widget {definition.fieldType}.
          </div>
        }
      >
        <InputComponent
          inputId={inputId}
          definition={definition}
          value={value}
          onChange={onChange}
        />
      </ThemeErrorBoundary>
    </div>
  );
}
