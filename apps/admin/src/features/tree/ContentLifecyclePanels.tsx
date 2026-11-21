import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import type { LocationDto } from '@cms/shared-types';
import { adminApi, ApiProblemError, type ContentDetailsResponse } from '../../api/client';
import {
  DynamicFieldInput,
  type FieldTypeUiRegistry,
} from '../../plugin-registry/field-ui-registry';
import type { TreeSectionKey } from './LocationTreePanel';

/** Propriétés du panneau de cycle de vie éditorial (M3). */
export interface ContentLifecyclePanelsProps {
  readonly sectionKey: TreeSectionKey;
  readonly activeLocation: LocationDto;
  readonly contentDetails: ContentDetailsResponse;
  readonly fieldUiRegistry: FieldTypeUiRegistry;
  readonly onChanged: () => Promise<void>;
}

const DEFAULT_LANGUAGES = ['fr-FR', 'en-US'] as const;

const cardStyle = {
  padding: '1.1rem',
  background: 'var(--cms-color-surface)',
  border: '1px solid var(--cms-color-border)',
  borderRadius: 'var(--cms-radius-md)',
  display: 'grid',
  gap: '0.85rem',
} as const;

/**
 * Panneaux M3 intégrés à l'espace de travail d'une `Location` :
 * - **Versioning, Multi-langue (i18n) & Diff** (historique, brouillon, restauration, traductions, diff).
 * - **Workflow éditorial & Publication programmée** (`DRAFT -> IN_REVIEW -> APPROVED -> PUBLISHED`).
 * - **URL Aliases & Redirections 301** (chemins canoniques et historique 301 sans boucle).
 * - **Médiathèque sécurisée** (téléversement multipart dans la section `media`).
 */
export function ContentLifecyclePanels({
  sectionKey,
  activeLocation,
  contentDetails,
  fieldUiRegistry,
  onChanged,
}: ContentLifecyclePanelsProps): ReactElement {
  const queryClient = useQueryClient();
  const contentId = contentDetails.content.id;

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

  const [aliasLang, setAliasLang] = useState<string>('fr-FR');
  const [aliasPath, setAliasPath] = useState<string>('');

  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaTitle, setMediaTitle] = useState<string>('');
  const [mediaAlt, setMediaAlt] = useState<string>('');
  const [uploadingMedia, setUploadingMedia] = useState<boolean>(false);

  const versionsQuery = useQuery({
    queryKey: ['content-versions', contentId],
    queryFn: () => adminApi.listContentVersions(contentId),
  });

  const aliasesQuery = useQuery({
    queryKey: ['location-aliases', activeLocation.publicId],
    queryFn: () => adminApi.listLocationAliases(activeLocation.publicId),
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
    setFeedback(null);
    setDiffResult([]);
    setWorkflowComment('');
    setAliasPath('');
  }, [contentId, activeLocation.publicId]);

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
    if (!activeDraft) {
      return;
    }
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

  const invalidateLifecycle = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['content-versions', contentId] });
    await queryClient.invalidateQueries({
      queryKey: ['location-aliases', activeLocation.publicId],
    });
    await onChanged();
  };

  const handleCreateDraft = async (fromVersionNo?: number): Promise<void> => {
    setFeedback(null);
    try {
      const created = await adminApi.createContentDraft(
        contentId,
        fromVersionNo !== undefined
          ? { fromVersionNo, changeNote: `Restauré depuis v${fromVersionNo}` }
          : {},
      );
      setFeedback(`Brouillon v${created.versionNo} créé.`);
      await invalidateLifecycle();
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
        name: draftName,
        fields: draftFields,
        ...(changeNote.trim() ? { changeNote: changeNote.trim() } : {}),
      });
      setFeedback(
        `Traduction ${selectedLang} enregistrée sur le brouillon v${activeDraft.versionNo}.`,
      );
      await invalidateLifecycle();
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur sauvegarde traduction.',
      );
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
      setFeedback(`Action workflow "${action}" appliquée sur v${activeDraft.versionNo}.`);
      await invalidateLifecycle();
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
      await invalidateLifecycle();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur programmation.');
    }
  };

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
      setFeedback(
        res.createdRedirectFrom
          ? `URL canonique définie sur ${res.path} (redirection 301 créée depuis ${res.createdRedirectFrom}).`
          : `URL canonique définie sur ${res.path}.`,
      );
      await invalidateLifecycle();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur URL alias.');
    }
  };

  const handleUploadMedia = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!mediaFile) return;
    setFeedback(null);
    setUploadingMedia(true);
    try {
      const formData = new FormData();
      formData.append('parentLocationPublicId', activeLocation.publicId);
      if (mediaTitle.trim()) formData.append('title', mediaTitle.trim());
      if (mediaAlt.trim()) formData.append('alt', mediaAlt.trim());
      formData.append('file', mediaFile);

      const uploaded = await adminApi.uploadMedia(formData);
      setMediaFile(null);
      setMediaTitle('');
      setMediaAlt('');
      setFeedback(
        `Média téléversé (${uploaded.mimeType}) — variantes WebP générées : ${uploaded.variants.join(', ') || 'aucune'}.`,
      );
      await invalidateLifecycle();
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur lors du téléversement.',
      );
    } finally {
      setUploadingMedia(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      {feedback ? (
        <div
          role="status"
          aria-live="polite"
          className="cms-status-banner cms-status-success"
          style={{
            padding: '0.65rem 1rem',
            borderRadius: 'var(--cms-radius-sm)',
            background: '#ecfdf5',
            color: '#065f46',
            border: '1px solid #a7f3d0',
          }}
        >
          {feedback}
        </div>
      ) : null}

      {sectionKey === 'media' && activeLocation.isContainer !== false ? (
        <form onSubmit={(e) => void handleUploadMedia(e)} style={cardStyle}>
          <h3 style={{ margin: 0 }}>
            Téléverser un média sécurisé (Magic bytes + Sharp + S3/Local)
          </h3>
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}>
            SVG et HTML bloqués par défaut ; images ré-encodées sans métadonnées EXIF avec variantes
            WebP (<code>thumb_300</code>, <code>large_1200</code>).
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
              Titre du média
              <input
                type="text"
                value={mediaTitle}
                onChange={(e) => setMediaTitle(e.target.value)}
                placeholder="Ex. Bannière accueil"
                style={{ padding: '0.45rem' }}
              />
            </label>
            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
              Texte alternatif (accessibilité)
              <input
                type="text"
                value={mediaAlt}
                onChange={(e) => setMediaAlt(e.target.value)}
                placeholder="Description de l'image"
                style={{ padding: '0.45rem' }}
              />
            </label>
          </div>
          <input
            type="file"
            required
            aria-label="Fichier média à téléverser"
            accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,video/mp4,video/webm"
            onChange={(e) => setMediaFile(e.target.files?.[0] ?? null)}
          />
          <button
            type="submit"
            disabled={!mediaFile || uploadingMedia}
            style={{
              width: 'fit-content',
              padding: '0.5rem 1rem',
              background: 'var(--cms-color-primary)',
              color: '#ffffff',
              border: 'none',
              borderRadius: 'var(--cms-radius-sm)',
              cursor: uploadingMedia ? 'wait' : 'pointer',
              fontWeight: 600,
            }}
          >
            {uploadingMedia ? 'Téléversement en cours…' : 'Téléverser dans ce dossier'}
          </button>
        </form>
      ) : null}

      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>Versions & Multi-langue ({versions.length})</h3>
          <button type="button" onClick={() => void handleCreateDraft()}>
            + Nouveau brouillon
          </button>
        </div>

        <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.35rem' }}>
          {versions.map((v) => (
            <li key={v.id} style={{ fontSize: '0.875rem' }}>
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
                  onClick={() => void handleCreateDraft(v.versionNo)}
                  style={{ marginLeft: '0.5rem', fontSize: '0.8rem' }}
                >
                  Restaurer en brouillon
                </button>
              ) : null}
            </li>
          ))}
        </ul>

        {activeDraft ? (
          <div
            style={{
              display: 'grid',
              gap: '0.85rem',
              borderTop: '1px solid var(--cms-color-border)',
              paddingTop: '0.85rem',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <strong>Édition du brouillon v{activeDraft.versionNo} :</strong>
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
                placeholder="Autre langue (ex. de-DE)"
                value={customLangInput}
                onChange={(e) => setCustomLangInput(e.target.value)}
                style={{ width: '11rem', padding: '0.25rem 0.45rem' }}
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
                + Langue
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveTranslation(e)}
              style={{ display: 'grid', gap: '0.75rem' }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
                  Nom ({selectedLang})
                  <input
                    type="text"
                    required
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    style={{ padding: '0.45rem' }}
                  />
                </label>
                <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
                  Note de révision
                  <input
                    type="text"
                    value={changeNote}
                    onChange={(e) => setChangeNote(e.target.value)}
                    placeholder="Résumé des changements…"
                    style={{ padding: '0.45rem' }}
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

              <button
                type="submit"
                style={{
                  width: 'fit-content',
                  padding: '0.45rem 0.95rem',
                  background: 'var(--cms-color-primary)',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: 'var(--cms-radius-sm)',
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                Enregistrer la traduction ({selectedLang})
              </button>
            </form>

            <div
              style={{
                borderTop: '1px solid var(--cms-color-border)',
                paddingTop: '0.85rem',
                display: 'grid',
                gap: '0.65rem',
              }}
            >
              <h4 style={{ margin: 0 }}>
                Workflow éditorial (v{activeDraft.versionNo} — état :{' '}
                <code>{activeDraft.workflowState}</code>)
              </h4>
              <div
                style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}
              >
                <input
                  type="text"
                  aria-label="Commentaire de revue ou de rejet"
                  placeholder="Commentaire de revue / rejet…"
                  value={workflowComment}
                  onChange={(e) => setWorkflowComment(e.target.value)}
                  style={{ minWidth: '16rem', padding: '0.35rem' }}
                />
                <button type="button" onClick={() => void handleWorkflow('submit')}>
                  Soumettre en revue
                </button>
                <button type="button" onClick={() => void handleWorkflow('approve')}>
                  Approuver
                </button>
                <button type="button" onClick={() => void handleWorkflow('reject')}>
                  Rejeter
                </button>
                <button
                  type="button"
                  onClick={() => void handleWorkflow('publish')}
                  style={{ fontWeight: 600 }}
                >
                  Publier
                </button>
              </div>

              <form
                onSubmit={(e) => void handleSchedule(e)}
                style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}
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
                <button type="submit">Enregistrer la programmation</button>
              </form>
            </div>
          </div>
        ) : null}

        {versions.length >= 2 ? (
          <form
            onSubmit={(e) => void handleDiff(e)}
            style={{
              borderTop: '1px solid var(--cms-color-border)',
              paddingTop: '0.85rem',
              display: 'grid',
              gap: '0.65rem',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <strong>Comparer deux versions ({selectedLang}) :</strong>
              <select value={diffFrom} onChange={(e) => setDiffFrom(Number(e.target.value))}>
                {versions.map((v) => (
                  <option key={`from-${v.id}`} value={v.versionNo}>
                    De v{v.versionNo} ({v.status})
                  </option>
                ))}
              </select>
              <select value={diffTo} onChange={(e) => setDiffTo(Number(e.target.value))}>
                {versions.map((v) => (
                  <option key={`to-${v.id}`} value={v.versionNo}>
                    À v{v.versionNo} ({v.status})
                  </option>
                ))}
              </select>
              <button type="submit">Calculer le Diff</button>
            </div>
            {diffResult.length > 0 ? (
              <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.85rem' }}>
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
      </section>

      <section style={cardStyle}>
        <h3 style={{ margin: 0 }}>
          URL Aliases & Redirections 301 ({aliasesQuery.data?.length ?? 0})
        </h3>
        <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.875rem' }}>
          {(aliasesQuery.data ?? []).map((alias) => (
            <li key={alias.id}>
              <code>[{alias.languageCode}]</code> <code>{alias.path}</code>{' '}
              {alias.isCanonical ? (
                <strong>(Canonique)</strong>
              ) : (
                <span>(Redirection {alias.redirectStatus ?? 301})</span>
              )}
            </li>
          ))}
        </ul>
        <form
          onSubmit={(e) => void handleSetAlias(e)}
          style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}
        >
          <select
            aria-label="Langue de l’URL canonique"
            value={aliasLang}
            onChange={(e) => setAliasLang(e.target.value)}
          >
            {availableLanguages.map((lang) => (
              <option key={`alias-${lang}`} value={lang}>
                {lang}
              </option>
            ))}
          </select>
          <input
            type="text"
            aria-label="Chemin URL canonique"
            placeholder="/mon-url-canonique"
            value={aliasPath}
            onChange={(e) => setAliasPath(e.target.value)}
            style={{ minWidth: '18rem', padding: '0.35rem' }}
          />
          <button type="submit">Définir l&apos;URL canonique (+301)</button>
        </form>
      </section>
    </div>
  );
}
