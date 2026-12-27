import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import type { LocationDto } from '@cms/shared-types';
import { adminApi, ApiProblemError, type ContentDetailsResponse } from '../../api/client';
import { DedicatedFormView } from '../../components/AdminPrimitives';
import { CrudIcon } from '../../components/CrudIcons';
import { resolveNameSchemaPreview, useAdminI18n } from '../../i18n/admin-i18n';
import {
  DynamicFieldInput,
  type FieldTypeUiRegistry,
} from '../../plugin-registry/field-ui-registry';

const DEFAULT_LANGUAGES = ['fr-FR', 'en-US'] as const;

/**
 * Vue dédiée au téléversement sécurisé d'un média dans un dossier de la Médiathèque (`/1/3/...`).
 */
export function MediaUploadFormView({
  activeLocation,
  onCancel,
  onUploaded,
}: {
  readonly activeLocation: LocationDto;
  readonly onCancel: () => void;
  readonly onUploaded: (message: string) => Promise<void>;
}): ReactElement {
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaTitle, setMediaTitle] = useState('');
  const [mediaAlt, setMediaAlt] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!mediaFile) return;
    setError(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('parentLocationPublicId', activeLocation.publicId);
      if (mediaTitle.trim()) formData.append('title', mediaTitle.trim());
      if (mediaAlt.trim()) formData.append('alt', mediaAlt.trim());
      formData.append('file', mediaFile);

      const uploaded = await adminApi.uploadMedia(formData);
      await onUploaded(
        `Média téléversé (${uploaded.mimeType}) — variantes WebP générées : ${uploaded.variants.join(', ') || 'aucune'}.`,
      );
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.problem.detail : 'Échec du téléversement.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <DedicatedFormView
      title={`Téléverser un média dans « ${activeLocation.contentName ?? activeLocation.pathString} »`}
      description="Validation par magic bytes, blocage SVG/HTML, ré-encodage sans EXIF via sharp et variantes WebP (thumb_300, large_1200)."
      backLabel="Retour au dossier média"
      onCancel={onCancel}
    >
      {error ? (
        <div role="alert" className="cms-status-banner cms-status-error">
          {error}
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
          <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
            Titre du média
            <input
              type="text"
              value={mediaTitle}
              onChange={(e) => setMediaTitle(e.target.value)}
              placeholder="Ex. Bannière d’accueil"
            />
          </label>
          <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
            Texte alternatif (accessibilité RGAA)
            <input
              type="text"
              value={mediaAlt}
              onChange={(e) => setMediaAlt(e.target.value)}
              placeholder="Description concise de l’image"
            />
          </label>
        </div>

        <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
          <span>
            Fichier à téléverser (JPEG, PNG, WebP, GIF, PDF, MP4, WebM){' '}
            <span aria-hidden="true">*</span>
          </span>
          <input
            type="file"
            required
            aria-required="true"
            accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,video/mp4,video/webm"
            onChange={(e) => setMediaFile(e.target.files?.[0] ?? null)}
          />
        </label>

        <div className="cms-form-footer">
          <button type="button" onClick={onCancel} disabled={uploading}>
            <CrudIcon name="close" />
            <span>Annuler</span>
          </button>
          <button type="submit" className="cms-btn-primary" disabled={!mediaFile || uploading}>
            <CrudIcon name="upload" />
            <span>{uploading ? 'Téléversement en cours…' : 'Téléverser le média'}</span>
          </button>
        </div>
      </form>
    </DedicatedFormView>
  );
}

/**
 * Onglet **Versions, Multi-langue (i18n) & Workflow éditorial** avec ouverture de l'éditeur
 * de brouillon dans une vue dédiée (`DedicatedFormView`).
 */
export function ContentVersionsAndWorkflowTab({
  contentDetails,
  contentTypeNameSchema,
  fieldUiRegistry,
  initialVersions,
  onChanged,
}: {
  readonly contentDetails: ContentDetailsResponse;
  readonly contentTypeNameSchema?: string | undefined;
  readonly fieldUiRegistry: FieldTypeUiRegistry;
  readonly initialVersions?: Awaited<ReturnType<typeof adminApi.listContentVersions>> | undefined;
  readonly onChanged: () => Promise<void>;
}): ReactElement {
  const queryClient = useQueryClient();
  const { t } = useAdminI18n();
  const contentId = contentDetails.content.id;

  const [editingDraft, setEditingDraft] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [selectedLang, setSelectedLang] = useState<string>('fr-FR');
  const [customLangInput, setCustomLangInput] = useState<string>('');
  const [draftName, setDraftName] = useState<string>('');
  const [draftFields, setDraftFields] = useState<Record<string, unknown>>({});
  const [changeNote, setChangeNote] = useState<string>('');

  const [diffFrom, setDiffFrom] = useState<number>(1);
  const [diffTo, setDiffTo] = useState<number>(1);
  const [diffResult, setDiffResult] = useState<
    readonly {
      fieldIdentifier: string;
      changeType: 'added' | 'removed' | 'changed' | 'unchanged';
      before: unknown;
      after: unknown;
    }[]
  >([]);

  const [workflowComment, setWorkflowComment] = useState<string>('');
  const [publishAtLocal, setPublishAtLocal] = useState<string>('');
  const [unpublishAtLocal, setUnpublishAtLocal] = useState<string>('');

  const versionsQuery = useQuery({
    queryKey: ['content-versions', contentId],
    queryFn: () => adminApi.listContentVersions(contentId),
    ...(initialVersions ? { initialData: initialVersions } : {}),
  });

  const versions = versionsQuery.data ?? [];
  const activeDraft = useMemo(() => versions.find((v) => v.status === 'DRAFT') ?? null, [versions]);

  const availableLanguages = useMemo(() => {
    const set = new Set<string>(DEFAULT_LANGUAGES);
    for (const version of versions) {
      for (const tr of version.translations) {
        set.add(tr.languageCode);
      }
    }
    if (selectedLang) set.add(selectedLang);
    return [...set];
  }, [versions, selectedLang]);

  useEffect(() => {
    setEditingDraft(false);
    setFeedback(null);
    setDiffResult([]);
  }, [contentId]);

  useEffect(() => {
    if (versions.length >= 2) {
      const oldest = versions[versions.length - 1];
      const newest = versions[0];
      if (oldest && newest) {
        setDiffFrom(oldest.versionNo);
        setDiffTo(newest.versionNo);
      }
    } else if (versions[0]) {
      setDiffFrom(versions[0].versionNo);
      setDiffTo(versions[0].versionNo);
    }
  }, [versions]);

  useEffect(() => {
    if (!activeDraft) return;
    const tr = activeDraft.translations.find((t) => t.languageCode === selectedLang);
    if (tr) {
      setDraftName(tr.name);
      setDraftFields({ ...tr.fields });
    } else {
      const fallbackTr = activeDraft.translations[0];
      setDraftName(fallbackTr?.name ?? '');
      setDraftFields(fallbackTr ? { ...fallbackTr.fields } : {});
    }
    setChangeNote(activeDraft.changeNote);
  }, [activeDraft, selectedLang]);

  const invalidateVersions = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['content-versions', contentId] });
    await onChanged();
  };

  const handleCreateDraft = async (fromVersionNo?: number, openEditor = false): Promise<void> => {
    setFeedback(null);
    try {
      const created = await adminApi.createContentDraft(
        contentId,
        fromVersionNo !== undefined
          ? { fromVersionNo, changeNote: `Restauré depuis v${fromVersionNo}` }
          : {},
      );
      setFeedback(`Brouillon v${created.versionNo} créé.`);
      await invalidateVersions();
      if (openEditor) {
        setEditingDraft(true);
      }
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur création brouillon.',
      );
    }
  };

  const handleSaveTranslation = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeDraft) return;
    setFeedback(null);
    try {
      await adminApi.saveDraftTranslation(contentId, activeDraft.versionNo, selectedLang, {
        ...(draftName.trim().length > 0 ? { name: draftName.trim() } : {}),
        fields: draftFields,
        ...(changeNote.trim() ? { changeNote: changeNote.trim() } : {}),
      });
      setEditingDraft(false);
      setFeedback(
        `Traduction ${selectedLang} enregistrée sur le brouillon v${activeDraft.versionNo}.`,
      );
      await invalidateVersions();
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur sauvegarde traduction.',
      );
    }
  };

  const handleWorkflow = async (
    action: 'submit' | 'approve' | 'reject' | 'publish',
  ): Promise<void> => {
    if (!activeDraft) return;
    setFeedback(null);
    try {
      await adminApi.runWorkflowAction(contentId, activeDraft.versionNo, {
        action,
        ...(workflowComment.trim() ? { comment: workflowComment.trim() } : {}),
      });
      setWorkflowComment('');
      setFeedback(`Action workflow « ${action} » appliquée sur v${activeDraft.versionNo}.`);
      await invalidateVersions();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Transition refusée.');
    }
  };

  const handleSchedule = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeDraft) return;
    setFeedback(null);
    try {
      await adminApi.scheduleContentVersion(contentId, activeDraft.versionNo, {
        publishAt: publishAtLocal ? new Date(publishAtLocal).toISOString() : null,
        unpublishAt: unpublishAtLocal ? new Date(unpublishAtLocal).toISOString() : null,
      });
      setFeedback(`Programmation enregistrée pour v${activeDraft.versionNo}.`);
      await invalidateVersions();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur programmation.');
    }
  };

  const handleDiff = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await adminApi.diffContentVersions(contentId, diffFrom, diffTo, selectedLang);
      setDiffResult(res.fields);
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur comparaison diff.');
    }
  };

  // --- Vue dédiée d'édition / traduction du brouillon ---
  if (editingDraft && activeDraft) {
    const trimmedSchema = (contentTypeNameSchema ?? '').trim();
    const hasNameSchema = trimmedSchema.length > 0;
    const computedDraftName = hasNameSchema
      ? resolveNameSchemaPreview(trimmedSchema, draftFields)
      : '';

    return (
      <DedicatedFormView
        title={`${t('ver.editDraft', { no: activeDraft.versionNo })} (${selectedLang})`}
        description="Les versions publiées ou archivées restent immuables ; vos modifications n’impactent que ce brouillon."
        backLabel={t('common.back')}
        onCancel={() => setEditingDraft(false)}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
          <strong>{t('ver.addLanguage')} :</strong>
          {availableLanguages.map((lang) => (
            <button
              key={lang}
              type="button"
              aria-pressed={selectedLang === lang}
              className={selectedLang === lang ? 'cms-btn-primary' : undefined}
              onClick={() => setSelectedLang(lang)}
            >
              {lang}
            </button>
          ))}
          <input
            type="text"
            aria-label="Code d’une autre langue (ex. de-DE)"
            placeholder="de-DE"
            value={customLangInput}
            onChange={(e) => setCustomLangInput(e.target.value)}
            style={{ width: '10rem' }}
          />
          <button
            type="button"
            onClick={() => {
              const trimmed = customLangInput.trim();
              if (trimmed.length >= 2) {
                setSelectedLang(trimmed);
                setCustomLangInput('');
              }
            }}
          >
            <CrudIcon name="create" />
            <span>{t('ver.addLanguage')}</span>
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSaveTranslation(e)}
          style={{ display: 'grid', gap: '0.85rem' }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                {hasNameSchema
                  ? t('tree.contentNameAuto', { schema: trimmedSchema })
                  : `${t('tree.contentName')} (${selectedLang})`}{' '}
                {!hasNameSchema ? <span aria-hidden="true">*</span> : null}
              </span>
              <input
                type="text"
                required={!hasNameSchema}
                aria-required={!hasNameSchema || undefined}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder={hasNameSchema ? t('tree.contentNameFallbackHint') : undefined}
              />
              {hasNameSchema ? (
                <small style={{ color: 'var(--cms-color-muted)' }}>
                  {t('tree.contentNamePreview')} <strong>{computedDraftName || '—'}</strong>
                </small>
              ) : null}
            </label>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Note de révision
              <input
                type="text"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                placeholder="Résumé des changements…"
              />
            </label>
          </div>

          {contentDetails.fieldDefinitions.map((def) => (
            <DynamicFieldInput
              key={`${selectedLang}-${def.identifier}`}
              registry={fieldUiRegistry}
              definition={def}
              value={draftFields[def.identifier]}
              onChange={(val) => setDraftFields((prev) => ({ ...prev, [def.identifier]: val }))}
            />
          ))}

          <div className="cms-form-footer">
            <button type="button" onClick={() => setEditingDraft(false)}>
              <CrudIcon name="close" />
              <span>{t('common.cancel')}</span>
            </button>
            <button type="submit" className="cms-btn-primary">
              <CrudIcon name="save" />
              <span>{t('ver.saveTranslation', { lang: selectedLang })}</span>
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-success">
          {feedback}
        </div>
      ) : null}

      <section className="cms-card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
            Historique des versions ({versions.length})
          </h2>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {activeDraft ? (
              <button
                type="button"
                className="cms-btn-primary"
                onClick={() => setEditingDraft(true)}
              >
                <CrudIcon name="edit" />
                <span>Éditer le brouillon v{activeDraft.versionNo}</span>
              </button>
            ) : (
              <button
                type="button"
                className="cms-btn-primary"
                onClick={() => void handleCreateDraft(undefined, true)}
              >
                <CrudIcon name="create" />
                <span>Créer &amp; éditer un nouveau brouillon</span>
              </button>
            )}
          </div>
        </div>

        <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.45rem' }}>
          {versions.map((v) => (
            <li key={v.id} style={{ fontSize: '0.9rem' }}>
              <strong>v{v.versionNo}</strong> — <code>{v.status}</code> /{' '}
              <code>{v.workflowState}</code> — langues :{' '}
              {v.translations.map((t) => t.languageCode).join(', ') || 'aucune'}
              {v.publishAt
                ? ` — programmée : ${new Date(v.publishAt).toLocaleString('fr-FR')}`
                : ''}
              {v.changeNote ? ` — « ${v.changeNote} »` : ''}{' '}
              {v.status !== 'DRAFT' ? (
                <button
                  type="button"
                  className="cms-btn-icon"
                  title={t('ver.restoreDraft')}
                  aria-label={`${t('ver.restoreDraft')} (v${v.versionNo})`}
                  onClick={() => void handleCreateDraft(v.versionNo, true)}
                  style={{ marginLeft: '0.5rem' }}
                >
                  <CrudIcon name="restore" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {activeDraft ? (
        <section className="cms-card">
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
            Workflow éditorial &amp; Publication programmée (v{activeDraft.versionNo} —{' '}
            <code>{activeDraft.workflowState}</code>)
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <input
              type="text"
              aria-label="Commentaire de revue ou de rejet"
              placeholder="Commentaire de revue / rejet…"
              value={workflowComment}
              onChange={(e) => setWorkflowComment(e.target.value)}
              style={{ minWidth: '18rem' }}
            />
            <button type="button" onClick={() => void handleWorkflow('submit')}>
              <CrudIcon name="send" />
              <span>Soumettre en revue</span>
            </button>
            <button type="button" onClick={() => void handleWorkflow('approve')}>
              <CrudIcon name="check" />
              <span>Approuver</span>
            </button>
            <button
              type="button"
              className="cms-btn-danger"
              onClick={() => void handleWorkflow('reject')}
            >
              <CrudIcon name="close" />
              <span>Rejeter</span>
            </button>
            <button
              type="button"
              className="cms-btn-primary"
              onClick={() => void handleWorkflow('publish')}
            >
              <CrudIcon name="check" />
              <span>Publier maintenant</span>
            </button>
          </div>

          <form
            onSubmit={(e) => void handleSchedule(e)}
            style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', alignItems: 'center' }}
          >
            <label style={{ fontSize: '0.85rem' }}>
              Publier le :{' '}
              <input
                type="datetime-local"
                value={publishAtLocal}
                onChange={(e) => setPublishAtLocal(e.target.value)}
              />
            </label>
            <label style={{ fontSize: '0.85rem' }}>
              Dépublier le :{' '}
              <input
                type="datetime-local"
                value={unpublishAtLocal}
                onChange={(e) => setUnpublishAtLocal(e.target.value)}
              />
            </label>
            <button type="submit">
              <CrudIcon name="save" />
              <span>Enregistrer la programmation</span>
            </button>
          </form>
        </section>
      ) : null}

      {versions.length >= 2 ? (
        <form onSubmit={(e) => void handleDiff(e)} className="cms-card">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
            Comparateur de versions ({selectedLang})
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <select
              aria-label="Version source du diff"
              value={diffFrom}
              onChange={(e) => setDiffFrom(Number(e.target.value))}
            >
              {versions.map((v) => (
                <option key={`from-${v.id}`} value={v.versionNo}>
                  De v{v.versionNo} ({v.status})
                </option>
              ))}
            </select>
            <select
              aria-label="Version cible du diff"
              value={diffTo}
              onChange={(e) => setDiffTo(Number(e.target.value))}
            >
              {versions.map((v) => (
                <option key={`to-${v.id}`} value={v.versionNo}>
                  À v{v.versionNo} ({v.status})
                </option>
              ))}
            </select>
            <button type="submit">
              <CrudIcon name="read" />
              <span>Calculer le Diff</span>
            </button>
          </div>
          {diffResult.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.875rem' }}>
              {diffResult.map((entry) => (
                <li key={entry.fieldIdentifier}>
                  <code>{entry.fieldIdentifier}</code> — <strong>{entry.changeType}</strong>
                  {entry.changeType !== 'unchanged' ? (
                    <span>
                      {' '}
                      ({JSON.stringify(entry.before)} → {JSON.stringify(entry.after)})
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}

/**
 * Onglet **URL Aliases & Redirections 301** d'une `Location`.
 */
export function LocationAliasesTab({
  activeLocation,
  initialAliases,
  onChanged,
}: {
  readonly activeLocation: LocationDto;
  readonly initialAliases?: Awaited<ReturnType<typeof adminApi.listLocationAliases>> | undefined;
  readonly onChanged: () => Promise<void>;
}): ReactElement {
  const queryClient = useQueryClient();
  const [addingAlias, setAddingAlias] = useState(false);
  const [aliasLang, setAliasLang] = useState('fr-FR');
  const [aliasPath, setAliasPath] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const aliasesQuery = useQuery({
    queryKey: ['location-aliases', activeLocation.publicId],
    queryFn: () => adminApi.listLocationAliases(activeLocation.publicId),
    ...(initialAliases ? { initialData: initialAliases } : {}),
  });

  const handleSetAlias = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!aliasPath.trim()) return;
    setFeedback(null);
    try {
      const res = await adminApi.setLocationAlias(activeLocation.publicId, {
        languageCode: aliasLang,
        path: aliasPath.trim(),
      });
      setAliasPath('');
      setAddingAlias(false);
      setFeedback(
        res.createdRedirectFrom
          ? `URL canonique définie sur ${res.path} (redirection 301 créée depuis ${res.createdRedirectFrom}).`
          : `URL canonique définie sur ${res.path}.`,
      );
      await queryClient.invalidateQueries({
        queryKey: ['location-aliases', activeLocation.publicId],
      });
      await onChanged();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur URL alias.');
    }
  };

  if (addingAlias) {
    return (
      <DedicatedFormView
        title="Définir une nouvelle URL canonique"
        description="L’ancien chemin canonique sera automatiquement conservé comme redirection permanente 301 sans boucle."
        backLabel="Retour aux URL Aliases"
        onCancel={() => setAddingAlias(false)}
      >
        <form onSubmit={(e) => void handleSetAlias(e)} style={{ display: 'grid', gap: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '12rem 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Langue
              <select value={aliasLang} onChange={(e) => setAliasLang(e.target.value)}>
                {DEFAULT_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Chemin URL canonique <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                placeholder="/mon-url-canonique"
                value={aliasPath}
                onChange={(e) => setAliasPath(e.target.value)}
              />
            </label>
          </div>

          <div className="cms-form-footer">
            <button type="button" onClick={() => setAddingAlias(false)}>
              <CrudIcon name="close" />
              <span>Annuler</span>
            </button>
            <button type="submit" className="cms-btn-primary">
              <CrudIcon name="save" />
              <span>Définir l&apos;URL canonique (+301)</span>
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  return (
    <section className="cms-card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.5rem',
        }}
      >
        <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
          URL Aliases &amp; Redirections 301 ({aliasesQuery.data?.length ?? 0})
        </h2>
        <button type="button" className="cms-btn-primary" onClick={() => setAddingAlias(true)}>
          <CrudIcon name="create" />
          <span>Définir une URL canonique</span>
        </button>
      </div>

      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-success">
          {feedback}
        </div>
      ) : null}

      <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.35rem' }}>
        {(aliasesQuery.data ?? []).map((alias) => (
          <li key={alias.id}>
            <code>[{alias.languageCode}]</code> <code>{alias.path}</code>{' '}
            {alias.isCanonical ? (
              <span className="cms-badge cms-badge-ok">Canonique</span>
            ) : (
              <span className="cms-badge cms-badge-warn">
                Redirection {alias.redirectStatus ?? 301}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
