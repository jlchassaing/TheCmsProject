import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError, type AdminContentTypeDto } from '../../api/client';
import {
  ConfirmDangerDialog,
  DedicatedFormView,
  PageActionBar,
} from '../../components/AdminPrimitives';
import { CrudIcon } from '../../components/CrudIcons';
import { ADMIN_LOCALES, useAdminI18n, type AdminLocale } from '../../i18n/admin-i18n';

interface DraftFieldRow {
  identifier: string;
  fieldType: string;
  originalFieldType?: string;
  labels: Record<string, string>;
  fieldGroup?: string;
  isRequired: boolean;
  isTranslatable?: boolean;
  isSearchable?: boolean;
  settings?: Record<string, unknown>;
}

const DEFAULT_CREATE_FIELDS: readonly DraftFieldRow[] = [
  {
    identifier: 'title',
    fieldType: 'core.text',
    labels: { 'fr-FR': 'Titre', 'en-US': 'Title' },
    isRequired: true,
  },
];

function parseAllowedChildTypes(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function cleanLocalizedMap(
  map: Readonly<Record<string, string>>,
  fallback: string,
): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    const trimmed = v.trim();
    if (trimmed.length > 0) {
      cleaned[k] = trimmed;
    }
  }
  if (Object.keys(cleaned).length === 0) {
    cleaned['fr-FR'] = fallback;
  }
  return cleaned;
}

/**
 * Écran d'administration des `ContentTypes` (`#12`) :
 * - vue liste en tableau accessible (`PageActionBar` + `<table>`) avec libellés traduits ;
 * - vues dédiées de création et d'édition complète (libellés FR/EN, modèle de nommage `nameSchema`,
 *   basculement Conteneur/Feuille, champs avec libellés traduits des `FieldTypes`).
 */
export function ContentTypesPanel(): ReactElement {
  const queryClient = useQueryClient();
  const { locale, t, pickLocalized, getFieldTypeLabel } = useAdminI18n();

  const [viewMode, setViewMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingCt, setEditingCt] = useState<AdminContentTypeDto | null>(null);
  const [editLocale, setEditLocale] = useState<AdminLocale>(locale);
  const [identifier, setIdentifier] = useState('');
  const [nameLabels, setNameLabels] = useState<Record<string, string>>({});
  const [nameSchema, setNameSchema] = useState('');
  const [isContainer, setIsContainer] = useState(false);
  const [allowedChildTypesRaw, setAllowedChildTypesRaw] = useState('');
  const [fields, setFields] = useState<DraftFieldRow[]>(
    DEFAULT_CREATE_FIELDS.map((f) => ({ ...f, labels: { ...f.labels } })),
  );
  const [isTogglingContainer, setIsTogglingContainer] = useState(false);
  const [deletingCt, setDeletingCt] = useState<AdminContentTypeDto | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);

  const typesQuery = useQuery({
    queryKey: ['content-types'],
    queryFn: () => adminApi.listContentTypes(),
  });
  const fieldTypesQuery = useQuery({
    queryKey: ['field-types'],
    queryFn: () => adminApi.listFieldTypes(),
  });

  const serverFieldTypeLabels = fieldTypesQuery.data?.fieldTypeLabels;

  const invalidateContentTypeQueries = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['content-types'] });
    await queryClient.invalidateQueries({ queryKey: ['bff-shell'] });
    await queryClient.invalidateQueries({ queryKey: ['location-children'] });
    await queryClient.invalidateQueries({ queryKey: ['bff-location-workspace'] });
  };

  const openCreate = (): void => {
    setMessage(null);
    setEditingCt(null);
    setEditLocale(locale);
    setIdentifier('');
    setNameLabels({});
    setNameSchema('<title>');
    setIsContainer(false);
    setAllowedChildTypesRaw('');
    setFields(DEFAULT_CREATE_FIELDS.map((f) => ({ ...f, labels: { ...f.labels } })));
    setViewMode('create');
  };

  const openEdit = (ct: AdminContentTypeDto): void => {
    setMessage(null);
    setEditingCt(ct);
    setEditLocale(locale);
    setIdentifier(ct.identifier);
    setNameLabels({ ...ct.name });
    setNameSchema(ct.nameSchema ?? '');
    setIsContainer(ct.isContainer);
    setAllowedChildTypesRaw(ct.allowedChildTypes?.join(', ') ?? '');
    setFields(
      ct.fields.map((f) => ({
        identifier: f.identifier,
        fieldType: f.fieldType,
        originalFieldType: f.fieldType,
        labels: { ...f.label },
        fieldGroup: f.fieldGroup,
        isRequired: f.isRequired,
        isTranslatable: f.isTranslatable,
        isSearchable: f.isSearchable,
        settings: f.settings,
      })),
    );
    setViewMode('edit');
  };

  const moveField = (index: number, delta: -1 | 1): void => {
    setFields((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) {
        return prev;
      }
      const next = [...prev];
      const currentItem = next[index];
      const targetItem = next[target];
      if (!currentItem || !targetItem) {
        return prev;
      }
      next[index] = targetItem;
      next[target] = currentItem;
      return next;
    });
  };

  const insertFieldIntoNameSchema = (fieldIdent: string): void => {
    const trimmedIdent = fieldIdent.trim();
    if (!trimmedIdent) return;
    setNameSchema((prev) => {
      const current = prev.trim();
      return current.length === 0 ? `<${trimmedIdent}>` : `${current} <${trimmedIdent}>`;
    });
  };

  const handleToggleContainerInEdit = async (nextValue: boolean): Promise<void> => {
    if (!editingCt) {
      return;
    }
    setMessage(null);
    setIsTogglingContainer(true);
    try {
      const parsedAllowed = parseAllowedChildTypes(allowedChildTypesRaw);
      const updated = await adminApi.updateContentType(editingCt.identifier, {
        isContainer: nextValue,
        allowedChildTypes: nextValue && parsedAllowed.length > 0 ? parsedAllowed : null,
      });
      setEditingCt(updated);
      setIsContainer(updated.isContainer);
      setAllowedChildTypesRaw(updated.allowedChildTypes?.join(', ') ?? '');
      setMessage({
        tone: 'info',
        text: t('ct.switchedMsg', {
          id: editingCt.identifier,
          mode: updated.isContainer ? t('ct.containerDesc') : t('ct.leafDesc'),
        }),
      });
      await invalidateContentTypeQueries();
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof ApiProblemError ? err.problem.detail : 'Error updating ContentType.',
      });
    } finally {
      setIsTogglingContainer(false);
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deletingCt) {
      return;
    }
    setMessage(null);
    setIsDeleting(true);
    try {
      await adminApi.deleteContentType(deletingCt.identifier);
      const deletedId = deletingCt.identifier;
      setDeletingCt(null);
      if (editingCt?.identifier === deletedId) {
        setEditingCt(null);
        setViewMode('list');
      }
      setMessage({ tone: 'info', text: t('ct.deletedOk', { id: deletedId }) });
      await invalidateContentTypeQueries();
    } catch (err) {
      setDeletingCt(null);
      setMessage({
        tone: 'error',
        text: err instanceof ApiProblemError ? err.problem.detail : 'Error deleting ContentType.',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const serializeFields = () =>
    fields.map((f, index) => ({
      identifier: f.identifier.trim(),
      fieldType: f.fieldType,
      label: cleanLocalizedMap(f.labels, f.identifier.trim()),
      ...(f.fieldGroup !== undefined ? { fieldGroup: f.fieldGroup } : {}),
      position: index,
      isRequired: f.isRequired,
      ...(f.isTranslatable !== undefined ? { isTranslatable: f.isTranslatable } : {}),
      ...(f.isSearchable !== undefined ? { isSearchable: f.isSearchable } : {}),
      ...(f.settings !== undefined && f.fieldType === f.originalFieldType
        ? { settings: f.settings }
        : {}),
    }));

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setMessage(null);
    const parsedAllowed = parseAllowedChildTypes(allowedChildTypesRaw);

    try {
      if (viewMode === 'create') {
        const cleanedId = identifier.trim();
        await adminApi.createContentType({
          identifier: cleanedId,
          name: cleanLocalizedMap(nameLabels, cleanedId),
          nameSchema: nameSchema.trim(),
          isContainer,
          ...(isContainer && parsedAllowed.length > 0 ? { allowedChildTypes: parsedAllowed } : {}),
          fields: serializeFields(),
        });
        setViewMode('list');
        setMessage({ tone: 'info', text: t('ct.createdOk') });
      } else if (viewMode === 'edit' && editingCt) {
        await adminApi.updateContentType(editingCt.identifier, {
          name: cleanLocalizedMap(nameLabels, editingCt.identifier),
          nameSchema: nameSchema.trim(),
          isContainer,
          allowedChildTypes: isContainer && parsedAllowed.length > 0 ? parsedAllowed : null,
          fields: serializeFields(),
        });
        setEditingCt(null);
        setViewMode('list');
        setMessage({
          tone: 'info',
          text: t('ct.updatedOk', { id: editingCt.identifier }),
        });
      }
      await invalidateContentTypeQueries();
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof ApiProblemError ? err.problem.detail : 'Error saving ContentType.',
      });
    }
  };

  if (viewMode === 'create' || viewMode === 'edit') {
    const isEdit = viewMode === 'edit' && editingCt !== null;
    const registeredFieldTypes = fieldTypesQuery.data?.fieldTypes ?? ['core.text'];
    const currentNameValue = nameLabels[editLocale] ?? '';

    return (
      <DedicatedFormView
        title={
          isEdit
            ? t('ct.editTitle', { name: pickLocalized(editingCt.name, editingCt.identifier) })
            : t('ct.createTitle')
        }
        description={isEdit ? t('ct.editDesc') : t('ct.createDesc')}
        backLabel={t('ct.backToList')}
        onCancel={() => {
          setMessage(null);
          setEditingCt(null);
          setViewMode('list');
        }}
      >
        {message ? (
          <div
            role={message.tone === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`cms-status-banner ${message.tone === 'error' ? 'cms-status-error' : 'cms-status-info'}`}
          >
            {message.text}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: '1.15rem' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              flexWrap: 'wrap',
              fontSize: '0.875rem',
            }}
          >
            <span style={{ fontWeight: 600 }}>{t('ct.labelLocaleHeading')}</span>
            {ADMIN_LOCALES.map((loc) => (
              <button
                key={loc.code}
                type="button"
                aria-pressed={editLocale === loc.code}
                className={editLocale === loc.code ? 'cms-btn-primary' : undefined}
                onClick={() => setEditLocale(loc.code)}
              >
                {loc.shortLabel} — {loc.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            {isEdit ? (
              <div style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                <span style={{ fontWeight: 500 }}>{t('ct.identifierReadonly')}</span>
                <div style={{ display: 'flex', alignItems: 'center', minHeight: '2.45rem' }}>
                  <code>{editingCt.identifier}</code>
                </div>
              </div>
            ) : (
              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                <span>
                  {t('ct.identifierLabel')} <span aria-hidden="true">*</span>
                </span>
                <input
                  type="text"
                  required
                  aria-required="true"
                  placeholder="ex. landing_page"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                />
              </label>
            )}
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                {t('ct.nameLabel', { locale: editLocale })} <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required={!Object.values(nameLabels).some((v) => v.trim().length > 0)}
                placeholder={
                  editLocale === 'en-US' ? 'e.g. Landing page' : 'ex. Page d’atterrissage'
                }
                value={currentNameValue}
                onChange={(e) =>
                  setNameLabels((prev) => ({ ...prev, [editLocale]: e.target.value }))
                }
              />
            </label>
          </div>

          <div
            style={{
              display: 'grid',
              gap: '0.5rem',
              padding: '0.9rem 1rem',
              border: '1px solid var(--cms-color-border)',
              borderRadius: 'var(--cms-radius-sm)',
              background: 'var(--cms-color-surface-subtle)',
            }}
          >
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span style={{ fontWeight: 600 }}>{t('ct.nameSchemaLabel')}</span>
              <input
                type="text"
                placeholder={t('ct.nameSchemaPlaceholder')}
                value={nameSchema}
                onChange={(e) => setNameSchema(e.target.value)}
              />
            </label>
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--cms-color-muted)' }}>
              {t('ct.nameSchemaHelp')}
            </p>
            {fields.some((f) => f.identifier.trim().length > 0) ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {fields
                  .filter((f) => f.identifier.trim().length > 0)
                  .map((f, idx) => (
                    <button
                      key={`${f.identifier}-${idx}`}
                      type="button"
                      style={{
                        minHeight: '1.85rem',
                        padding: '0.2rem 0.55rem',
                        fontSize: '0.8rem',
                      }}
                      onClick={() => insertFieldIntoNameSchema(f.identifier)}
                    >
                      <CrudIcon name="create" size={13} />
                      <code>{`<${f.identifier.trim()}>`}</code>
                    </button>
                  ))}
              </div>
            ) : null}
          </div>

          <div
            style={{
              display: 'grid',
              gap: '0.75rem',
              padding: '0.9rem 1rem',
              border: '1px solid var(--cms-color-border)',
              borderRadius: 'var(--cms-radius-sm)',
              background: 'var(--cms-color-surface-subtle)',
            }}
          >
            {isEdit ? (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.75rem',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>{t('ct.natureLabel')}</span>
                  {isContainer ? (
                    <span className="cms-badge cms-badge-ok">✓ {t('ct.container')}</span>
                  ) : (
                    <span className="cms-badge cms-badge-neutral">• {t('ct.leaf')}</span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isTogglingContainer}
                  onClick={() => void handleToggleContainerInEdit(!isContainer)}
                >
                  <CrudIcon name="swap" />
                  <span>{isContainer ? t('ct.switchToLeaf') : t('ct.switchToContainer')}</span>
                </button>
              </div>
            ) : (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  type="checkbox"
                  checked={isContainer}
                  onChange={(e) => setIsContainer(e.target.checked)}
                />
                <span>{t('ct.containerCheckbox')}</span>
              </label>
            )}

            {isContainer ? (
              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                {t('ct.allowedChildLabel')}
                <input
                  type="text"
                  placeholder="ex. folder, article, page"
                  value={allowedChildTypesRaw}
                  onChange={(e) => setAllowedChildTypesRaw(e.target.value)}
                />
              </label>
            ) : null}
          </div>

          <fieldset
            style={{
              border: '1px solid var(--cms-color-border)',
              borderRadius: 'var(--cms-radius-sm)',
              padding: '1rem',
              display: 'grid',
              gap: '0.75rem',
            }}
          >
            <legend style={{ fontWeight: 700, padding: '0 0.4rem' }}>
              {t('ct.fieldsLegend', { count: fields.length })}
            </legend>
            {fields.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--cms-color-muted)' }}>
                {t('ct.noFields')}
              </p>
            ) : null}
            {fields.map((row, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  gap: '0.5rem',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                }}
              >
                <input
                  type="text"
                  required
                  aria-label={`Identifiant du champ ${idx + 1}`}
                  placeholder={t('ct.fieldIdPlaceholder')}
                  value={row.identifier}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, identifier: e.target.value } : item,
                      ),
                    )
                  }
                />
                <select
                  aria-label={`Type du champ ${idx + 1}`}
                  value={row.fieldType}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, fieldType: e.target.value } : item,
                      ),
                    )
                  }
                >
                  {registeredFieldTypes.includes(row.fieldType) ? null : (
                    <option value={row.fieldType}>
                      {getFieldTypeLabel(row.fieldType, serverFieldTypeLabels)} ({row.fieldType})
                    </option>
                  )}
                  {registeredFieldTypes.map((ft) => (
                    <option key={ft} value={ft}>
                      {getFieldTypeLabel(ft, serverFieldTypeLabels)} ({ft})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required={!Object.values(row.labels).some((v) => v.trim().length > 0)}
                  aria-label={`Libellé du champ ${idx + 1} (${editLocale})`}
                  placeholder={t('ct.fieldLabelPlaceholder', { locale: editLocale })}
                  value={row.labels[editLocale] ?? ''}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, labels: { ...item.labels, [editLocale]: e.target.value } }
                          : item,
                      ),
                    )
                  }
                />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  <input
                    type="checkbox"
                    checked={row.isRequired}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, isRequired: e.target.checked } : item,
                        ),
                      )
                    }
                  />
                  {t('ct.fieldRequired')}
                </label>
                <div style={{ display: 'inline-flex', gap: '0.25rem' }}>
                  <button
                    type="button"
                    className="cms-btn-icon"
                    disabled={idx === 0}
                    title={`Monter le champ ${idx + 1}`}
                    aria-label={`Monter le champ ${idx + 1}`}
                    onClick={() => moveField(idx, -1)}
                  >
                    <CrudIcon name="up" />
                  </button>
                  <button
                    type="button"
                    className="cms-btn-icon"
                    disabled={idx === fields.length - 1}
                    title={`Descendre le champ ${idx + 1}`}
                    aria-label={`Descendre le champ ${idx + 1}`}
                    onClick={() => moveField(idx, 1)}
                  >
                    <CrudIcon name="down" />
                  </button>
                  <button
                    type="button"
                    className="cms-btn-danger cms-btn-icon"
                    title={`${t('common.remove')} (${idx + 1})`}
                    aria-label={`${t('common.remove')} ${idx + 1}`}
                    onClick={() => setFields((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <CrudIcon name="delete" />
                  </button>
                </div>
              </div>
            ))}

            <button
              type="button"
              style={{ width: 'fit-content' }}
              onClick={() =>
                setFields((prev) => [
                  ...prev,
                  { identifier: '', fieldType: 'core.text', labels: {}, isRequired: false },
                ])
              }
            >
              <CrudIcon name="create" />
              <span>{t('ct.addField')}</span>
            </button>
          </fieldset>

          <div className="cms-form-footer">
            {isEdit ? (
              <button
                type="button"
                className="cms-btn-danger"
                style={{ marginRight: 'auto' }}
                disabled={(editingCt.contentCount ?? 0) > 0}
                title={
                  (editingCt.contentCount ?? 0) > 0
                    ? t('ct.deleteDisabledHint', { count: editingCt.contentCount ?? 0 })
                    : undefined
                }
                onClick={() => setDeletingCt(editingCt)}
              >
                <CrudIcon name="delete" />
                <span>{t('common.delete')}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setMessage(null);
                setEditingCt(null);
                setViewMode('list');
              }}
            >
              <CrudIcon name="close" />
              <span>{t('common.cancel')}</span>
            </button>
            <button type="submit" className="cms-btn-primary">
              <CrudIcon name={isEdit ? 'save' : 'create'} />
              <span>{isEdit ? t('ct.saveChanges') : t('ct.createSubmit')}</span>
            </button>
          </div>
        </form>

        <ConfirmDangerDialog
          open={deletingCt !== null}
          title={
            deletingCt
              ? t('ct.deleteDialogTitle', {
                  name: pickLocalized(deletingCt.name, deletingCt.identifier),
                })
              : ''
          }
          message={t('ct.deleteDialogMessage')}
          busy={isDeleting}
          onCancel={() => setDeletingCt(null)}
          onConfirm={() => void handleConfirmDelete()}
        />
      </DedicatedFormView>
    );
  }

  const contentTypes = typesQuery.data ?? [];

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <PageActionBar
        title={t('ct.title')}
        subtitle={t('ct.subtitle')}
        badges={[{ label: t('ct.countBadge', { count: contentTypes.length }), tone: 'info' }]}
        primaryAction={
          <button type="button" className="cms-btn-primary" onClick={openCreate}>
            <CrudIcon name="create" />
            <span>{t('ct.newButton')}</span>
          </button>
        }
      />

      {message ? (
        <div
          role={message.tone === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`cms-status-banner ${message.tone === 'error' ? 'cms-status-error' : 'cms-status-info'}`}
        >
          {message.text}
        </div>
      ) : null}

      <div style={{ overflowX: 'auto' }}>
        <table aria-label={t('ct.tableAria')}>
          <thead>
            <tr>
              <th scope="col">{t('ct.col.type')}</th>
              <th scope="col">{t('ct.col.identifier')}</th>
              <th scope="col">{t('ct.col.nature')}</th>
              <th scope="col">{t('ct.col.nameSchema')}</th>
              <th scope="col">{t('ct.col.fields')}</th>
              <th scope="col">{t('ct.col.contents')}</th>
              <th scope="col">{t('ct.col.allowedChildren')}</th>
              <th scope="col">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {contentTypes.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ color: 'var(--cms-color-muted)' }}>
                  {t('ct.empty')}
                </td>
              </tr>
            ) : (
              contentTypes.map((ct) => {
                const ctDisplayName = pickLocalized(ct.name, ct.identifier);
                const contentCount = ct.contentCount ?? 0;
                const canDelete = contentCount === 0;
                return (
                  <tr key={ct.id}>
                    <td>
                      <button
                        type="button"
                        className="cms-breadcrumb-btn"
                        style={{ fontWeight: 700, fontSize: '0.92rem' }}
                        onClick={() => openEdit(ct)}
                      >
                        {ctDisplayName}
                      </button>
                    </td>
                    <td>
                      <code>{ct.identifier}</code>
                    </td>
                    <td>
                      {ct.isContainer ? (
                        <span className="cms-badge cms-badge-ok">✓ {t('ct.container')}</span>
                      ) : (
                        <span className="cms-badge cms-badge-neutral">• {t('ct.leaf')}</span>
                      )}
                    </td>
                    <td style={{ fontSize: '0.84rem', color: 'var(--cms-color-muted)' }}>
                      {ct.nameSchema ? <code>{ct.nameSchema}</code> : '—'}
                    </td>
                    <td style={{ fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}>
                      <strong style={{ color: 'var(--cms-color-text)' }}>{ct.fields.length}</strong>
                      {ct.fields.length > 0
                        ? ` — ${ct.fields
                            .map(
                              (f) =>
                                `${pickLocalized(f.label, f.identifier)} (${getFieldTypeLabel(f.fieldType, serverFieldTypeLabels)})`,
                            )
                            .join(' · ')}`
                        : ` — ${t('common.none')}`}
                    </td>
                    <td>
                      <span
                        className={`cms-badge ${contentCount > 0 ? 'cms-badge-info' : 'cms-badge-neutral'}`}
                      >
                        {contentCount}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}>
                      {ct.isContainer ? (
                        ct.allowedChildTypes?.length ? (
                          <code>{ct.allowedChildTypes.join(', ')}</code>
                        ) : (
                          t('common.all')
                        )
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'inline-flex', gap: '0.35rem', flexWrap: 'nowrap' }}>
                        <button
                          type="button"
                          className="cms-btn-icon"
                          title={`${t('common.edit')} ${ctDisplayName}`}
                          aria-label={`${t('common.edit')} ${ctDisplayName}`}
                          onClick={() => openEdit(ct)}
                        >
                          <CrudIcon name="edit" />
                        </button>
                        <button
                          type="button"
                          className="cms-btn-danger cms-btn-icon"
                          disabled={!canDelete}
                          title={
                            canDelete
                              ? `${t('common.delete')} ${ctDisplayName}`
                              : t('ct.deleteDisabledHint', { count: contentCount })
                          }
                          aria-label={`${t('common.delete')} ${ctDisplayName}`}
                          onClick={() => setDeletingCt(ct)}
                        >
                          <CrudIcon name="delete" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDangerDialog
        open={deletingCt !== null}
        title={
          deletingCt
            ? t('ct.deleteDialogTitle', {
                name: pickLocalized(deletingCt.name, deletingCt.identifier),
              })
            : ''
        }
        message={t('ct.deleteDialogMessage')}
        busy={isDeleting}
        onCancel={() => setDeletingCt(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
