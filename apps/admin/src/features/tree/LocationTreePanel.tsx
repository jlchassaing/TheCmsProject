import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import type { LocationDto } from '@cms/shared-types';
import { ContentRenderer, SlotRenderer } from '@cms/theme-engine';
import { adminApi, ApiProblemError } from '../../api/client';
import {
  ConfirmDangerDialog,
  DedicatedFormView,
  PageActionBar,
  TabBar,
  type StatusPill,
} from '../../components/AdminPrimitives';
import { CrudIcon } from '../../components/CrudIcons';
import {
  resolveNameSchemaPreview,
  useAdminI18n,
  type AdminMessageKey,
} from '../../i18n/admin-i18n';
import {
  DynamicFieldInput,
  type FieldTypeUiRegistry,
} from '../../plugin-registry/field-ui-registry';
import {
  ContentVersionsAndWorkflowTab,
  LocationAliasesTab,
  MediaUploadFormView,
} from './ContentLifecyclePanels';

/** Zone arborescente affichée dans le Back-office (`content` par défaut, `media` ou `users`). */
export type TreeSectionKey = 'content' | 'media' | 'users';

const SECTION_META: Readonly<
  Record<
    TreeSectionKey,
    {
      readonly titleKey: AdminMessageKey;
      readonly createLabelKey: AdminMessageKey;
      readonly defaultContentType: string;
      readonly sectionIdentifier: string;
    }
  >
> = {
  content: {
    titleKey: 'tree.section.content',
    createLabelKey: 'tree.create.content',
    defaultContentType: 'article',
    sectionIdentifier: 'content',
  },
  media: {
    titleKey: 'tree.section.media',
    createLabelKey: 'tree.create.media',
    defaultContentType: 'folder',
    sectionIdentifier: 'media',
  },
  users: {
    titleKey: 'tree.section.users',
    createLabelKey: 'tree.create.users',
    defaultContentType: 'user_group',
    sectionIdentifier: 'users',
  },
};

const PROTECTED_ROOT_PATHS = new Set(['/1/', '/1/2/', '/1/3/', '/1/4/']);

/** Nœud récursif lazy-loaded dans la barre latérale de la zone active. */
function LocationTreeNode({
  location,
  rootDepth,
  selectedId,
  onSelect,
}: {
  readonly location: LocationDto;
  readonly rootDepth: number;
  readonly selectedId: string | null;
  readonly onSelect: (loc: LocationDto) => void;
}): ReactElement {
  const isContainer = location.isContainer !== false;
  const [expanded, setExpanded] = useState(isContainer && location.depth === rootDepth);

  const childrenQuery = useQuery({
    queryKey: ['location-children', location.publicId],
    queryFn: () => adminApi.listChildren(location.publicId),
    enabled: isContainer && expanded,
  });

  const isSelected = selectedId === location.publicId;
  const relativeIndent = Math.max(0, location.depth - rootDepth);

  return (
    <div style={{ marginLeft: relativeIndent > 0 ? '0.85rem' : 0 }}>
      <div
        className="cms-tree-row"
        data-selected={isSelected ? 'true' : 'false'}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.35rem',
          padding: '0.2rem 0.35rem',
          borderRadius: 'var(--cms-radius-sm)',
          background: isSelected ? '#e0e7ff' : 'transparent',
        }}
      >
        {isContainer ? (
          <button
            type="button"
            className="cms-tree-toggle"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? `Replier ${location.contentName ?? location.pathString}`
                : `Déplier ${location.contentName ?? location.pathString}`
            }
            onClick={() => setExpanded((prev) => !prev)}
            style={{
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              width: '1.25rem',
            }}
          >
            <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
          </button>
        ) : (
          <span
            aria-hidden="true"
            style={{
              width: '1.25rem',
              textAlign: 'center',
              color: 'var(--cms-color-muted)',
              fontSize: '0.75rem',
            }}
          >
            •
          </span>
        )}
        <button
          type="button"
          className="cms-tree-node-btn"
          aria-current={isSelected ? 'location' : undefined}
          onClick={() => onSelect(location)}
          style={{
            border: 'none',
            background: 'transparent',
            cursor: 'pointer',
            textAlign: 'left',
            fontWeight: isSelected ? 600 : 400,
            opacity: location.invisible ? 0.65 : 1,
            fontSize: '0.875rem',
          }}
        >
          <span>{location.contentName ?? location.pathString}</span>{' '}
          <small style={{ color: 'var(--cms-color-muted)' }}>
            ({location.contentTypeIdentifier ?? 'node'})
          </small>
          {location.hidden ? ' [masqué]' : ''}
          {!location.isMain ? ' [secondaire]' : ''}
        </button>
      </div>
      {expanded && childrenQuery.data
        ? childrenQuery.data.map((child) => (
            <LocationTreeNode
              key={child.publicId}
              location={child}
              rootDepth={rootDepth}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          ))
        : null}
    </div>
  );
}

/**
 * Barre latérale affichant l'arbre de contenus de la section active (`content` par défaut,
 * `media` ou `users`).
 */
export function LocationTreeSidebar({
  sectionKey,
  rootLocation,
  loading,
  selectedLocation,
  onSelectLocation,
}: {
  readonly sectionKey: TreeSectionKey;
  readonly rootLocation: LocationDto | null;
  readonly loading: boolean;
  readonly selectedLocation: LocationDto | null;
  readonly onSelectLocation: (loc: LocationDto) => void;
}): ReactElement {
  const { t } = useAdminI18n();
  const meta = SECTION_META[sectionKey];
  const sectionTitle = t(meta.titleKey);

  if (loading) {
    return (
      <div role="status" aria-live="polite">
        {t('tree.loading')}
      </div>
    );
  }
  if (!rootLocation) {
    return (
      <div style={{ color: 'var(--cms-color-muted)', fontSize: '0.875rem' }}>
        {sectionTitle} — {t('common.none')}
      </div>
    );
  }

  return (
    <div>
      <h2 style={{ marginTop: 0, fontSize: '0.95rem' }}>{sectionTitle}</h2>
      <LocationTreeNode
        key={rootLocation.publicId}
        location={rootLocation}
        rootDepth={rootLocation.depth}
        selectedId={selectedLocation?.publicId ?? rootLocation.publicId}
        onSelect={onSelectLocation}
      />
    </div>
  );
}

type WorkspaceViewMode = 'overview' | 'create-child' | 'upload-media';
type OverviewTab = 'preview' | 'versions' | 'locations' | 'aliases';

/**
 * Espace de travail principal d'une `Location` :
 * - **Barre d'actions dédiée** (`PageActionBar`) regroupant Création, Édition, Visibilité et Suppression.
 * - **Vues de création séparées** (`DedicatedFormView` pour création de contenu et téléversement média).
 * - **Onglets de consultation** (`Aperçu`, `Versions & Workflow`, `Locations`, `URLs & 301`) réduisant la charge cognitive.
 * - **Modale de confirmation** avant suppression (prévention des erreurs).
 */
export function LocationWorkspacePanel({
  sectionKey,
  rootLocation,
  selectedLocation,
  contentTypes,
  sections,
  onSelectLocation,
  fieldUiRegistry,
}: {
  readonly sectionKey: TreeSectionKey;
  readonly rootLocation: LocationDto | null;
  readonly selectedLocation: LocationDto | null;
  readonly contentTypes: Awaited<ReturnType<typeof adminApi.listContentTypes>>;
  readonly sections: Awaited<ReturnType<typeof adminApi.listSections>>;
  readonly onSelectLocation: (loc: LocationDto) => void;
  readonly fieldUiRegistry: FieldTypeUiRegistry;
}): ReactElement {
  const queryClient = useQueryClient();
  const { t, pickLocalized } = useAdminI18n();
  const meta = SECTION_META[sectionKey];

  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('overview');
  const [activeTab, setActiveTab] = useState<OverviewTab>('preview');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [targetParentId, setTargetParentId] = useState('');
  const [newContentType, setNewContentType] = useState(meta.defaultContentType);
  const [newName, setNewName] = useState('');
  const [newFields, setNewFields] = useState<Record<string, unknown>>({});

  const activeLocation = selectedLocation ?? rootLocation;

  useEffect(() => {
    setNewContentType(meta.defaultContentType);
    setNewFields({});
    setNewName('');
    setViewMode('overview');
    setActiveTab('preview');
    setFeedback(null);
  }, [meta.defaultContentType, sectionKey, activeLocation?.publicId]);

  const workspaceQuery = useQuery({
    queryKey: ['bff-location-workspace', activeLocation?.publicId],
    queryFn: () => adminApi.getBffLocationWorkspace(activeLocation!.publicId),
    enabled: activeLocation !== null,
  });

  const breadcrumbsQuery = { data: workspaceQuery.data?.breadcrumbs };
  const contentQuery = { data: workspaceQuery.data?.contentDetails ?? undefined };
  const contentTypesQuery = { data: contentTypes };
  const sectionsQuery = { data: sections };

  if (!activeLocation) {
    return (
      <p>
        {t(meta.titleKey)} — {t('common.none')}
      </p>
    );
  }

  const activeContentTypeDef = contentTypesQuery.data?.find(
    (ct) =>
      ct.identifier ===
      (contentQuery.data?.content.contentTypeIdentifier ?? activeLocation.contentTypeIdentifier),
  );
  const activeIsContainer = activeContentTypeDef?.isContainer ?? activeLocation.isContainer ?? true;
  const allowedChildContentTypes = (contentTypesQuery.data ?? []).filter((ct) =>
    activeContentTypeDef?.allowedChildTypes?.length
      ? activeContentTypeDef.allowedChildTypes.includes(ct.identifier)
      : true,
  );
  const effectiveNewContentType = allowedChildContentTypes.some(
    (ct) => ct.identifier === newContentType,
  )
    ? newContentType
    : (allowedChildContentTypes[0]?.identifier ?? newContentType);
  const selectedTypeDef = contentTypesQuery.data?.find(
    (ct) => ct.identifier === effectiveNewContentType,
  );
  const isProtectedRoot = PROTECTED_ROOT_PATHS.has(activeLocation.pathString);

  const refreshTree = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['location-children'] });
    await queryClient.invalidateQueries({ queryKey: ['bff-location-workspace'] });
    await queryClient.invalidateQueries({ queryKey: ['bff-shell'] });
    await queryClient.invalidateQueries({ queryKey: ['bff-rbac-workspace'] });
    await queryClient.invalidateQueries({ queryKey: ['content-versions'] });
    await queryClient.invalidateQueries({ queryKey: ['location-aliases'] });
  };

  const handleCreateChild = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    const matchingSection =
      sectionsQuery.data?.find((s) => s.identifier === meta.sectionIdentifier) ??
      sectionsQuery.data?.[0];
    if (!matchingSection) {
      setFeedback('Aucune section disponible.');
      return;
    }
    try {
      await adminApi.createContent({
        parentPublicId: activeLocation.publicId,
        contentTypeIdentifier: effectiveNewContentType,
        sectionId: matchingSection.id,
        languageCode: 'fr-FR',
        ...(newName.trim().length > 0 ? { name: newName.trim() } : {}),
        fields: newFields,
      });
      setNewName('');
      setNewFields({});
      setViewMode('overview');
      setFeedback('Contenu créé avec sa Location principale.');
      await refreshTree();
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur lors de la création.',
      );
    }
  };

  const handleToggleVisibility = async (): Promise<void> => {
    setFeedback(null);
    try {
      await adminApi.setLocationHidden(activeLocation.publicId, !activeLocation.hidden);
      setFeedback(activeLocation.hidden ? 'Location réaffichée.' : 'Location masquée.');
      await refreshTree();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur visibilité.');
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    setDeleting(true);
    setFeedback(null);
    try {
      await adminApi.deleteLocation(activeLocation.publicId);
      setDeleteDialogOpen(false);
      setFeedback('Location supprimée avec succès.');
      await refreshTree();
    } catch (err) {
      setDeleteDialogOpen(false);
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Suppression refusée.');
    } finally {
      setDeleting(false);
    }
  };

  const handleAddSecondary = async (): Promise<void> => {
    if (!targetParentId.trim()) return;
    setFeedback(null);
    try {
      await adminApi.addSecondaryLocation(activeLocation.contentId, targetParentId.trim());
      setTargetParentId('');
      setFeedback('Location secondaire ajoutée (multi-placement).');
      await refreshTree();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur multi-placement.');
    }
  };

  const handleMove = async (): Promise<void> => {
    if (!targetParentId.trim()) return;
    setFeedback(null);
    try {
      await adminApi.moveLocation(activeLocation.publicId, targetParentId.trim());
      setTargetParentId('');
      setFeedback('Sous-arbre déplacé.');
      await refreshTree();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur déplacement.');
    }
  };

  const firstTranslation = contentQuery.data?.translations[0];
  const displayName =
    firstTranslation?.name ?? activeLocation.contentName ?? activeLocation.pathString;

  // --- Vue dédiée 1 : Création d'un contenu enfant ---
  if (viewMode === 'create-child') {
    const selectedNameSchema = selectedTypeDef?.nameSchema?.trim() ?? '';
    const hasNameSchema = selectedNameSchema.length > 0;
    const computedAutoName = hasNameSchema
      ? resolveNameSchemaPreview(selectedNameSchema, newFields)
      : '';

    return (
      <DedicatedFormView
        title={`${t(meta.createLabelKey)} — « ${displayName} »`}
        description={`Section : ${meta.sectionIdentifier} · Path : ${activeLocation.pathString}`}
        backLabel={`${t('common.back')} (« ${displayName} »)`}
        onCancel={() => setViewMode('overview')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleCreateChild(e)} style={{ display: 'grid', gap: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                {t('tree.contentType')} <span aria-hidden="true">*</span>
              </span>
              <select
                value={effectiveNewContentType}
                onChange={(e) => {
                  setNewContentType(e.target.value);
                  setNewFields({});
                }}
              >
                {allowedChildContentTypes.map((ct) => (
                  <option key={ct.id} value={ct.identifier}>
                    {pickLocalized(ct.name, ct.identifier)} ({ct.identifier})
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                {hasNameSchema
                  ? t('tree.contentNameAuto', { schema: selectedNameSchema })
                  : t('tree.contentName')}{' '}
                {!hasNameSchema ? <span aria-hidden="true">*</span> : null}
              </span>
              <input
                type="text"
                required={!hasNameSchema}
                aria-required={!hasNameSchema || undefined}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={
                  hasNameSchema ? t('tree.contentNameFallbackHint') : 'Ex. Mon nouvel article'
                }
              />
              {hasNameSchema ? (
                <small style={{ color: 'var(--cms-color-muted)' }}>
                  {t('tree.contentNamePreview')} <strong>{computedAutoName || '—'}</strong>
                </small>
              ) : null}
            </label>
          </div>

          {(selectedTypeDef?.fields ?? []).map((def) => (
            <DynamicFieldInput
              key={def.identifier}
              registry={fieldUiRegistry}
              definition={def}
              value={newFields[def.identifier]}
              onChange={(val) => setNewFields((prev) => ({ ...prev, [def.identifier]: val }))}
            />
          ))}

          <div className="cms-form-footer">
            <button type="button" onClick={() => setViewMode('overview')}>
              <CrudIcon name="close" />
              <span>{t('common.cancel')}</span>
            </button>
            <button type="submit" className="cms-btn-primary">
              <CrudIcon name="save" />
              <span>{t('tree.saveDraft')}</span>
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  // --- Vue dédiée 2 : Upload média sécurisé ---
  if (viewMode === 'upload-media') {
    return (
      <MediaUploadFormView
        activeLocation={activeLocation}
        onCancel={() => setViewMode('overview')}
        onUploaded={async (msg) => {
          setViewMode('overview');
          setFeedback(msg);
          await refreshTree();
        }}
      />
    );
  }

  // --- Vue principale de consultation avec barre d'actions & onglets ---
  const statusBadges: StatusPill[] = [
    {
      label:
        contentQuery.data?.content.contentTypeIdentifier ??
        activeLocation.contentTypeIdentifier ??
        'node',
      tone: 'info',
    },
    ...(contentQuery.data
      ? [
          {
            label: contentQuery.data.content.status,
            tone: (contentQuery.data.content.status === 'PUBLISHED' ? 'ok' : 'warn') as
              'ok' | 'warn',
          },
        ]
      : []),
    {
      label: activeIsContainer ? t('ct.container') : t('ct.leaf'),
      tone: 'neutral',
    },
    ...(activeLocation.hidden ? [{ label: 'Masqué', tone: 'warn' as const }] : []),
  ];

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      {breadcrumbsQuery.data ? (
        <SlotRenderer
          slotKey="ui.breadcrumb"
          slotProps={{
            items: breadcrumbsQuery.data.map((b) => ({
              id: b.publicId,
              label: b.contentName ?? b.pathString,
              onClick: () => onSelectLocation(b),
            })),
          }}
        />
      ) : null}

      <PageActionBar
        title={displayName}
        subtitle={`Emplacement : ${activeLocation.pathString} · UUID : ${activeLocation.publicId}`}
        badges={statusBadges}
        primaryAction={
          activeIsContainer ? (
            <button
              type="button"
              className="cms-btn-primary"
              onClick={() => setViewMode('create-child')}
            >
              <CrudIcon name="create" />
              <span>{t(meta.createLabelKey)}</span>
            </button>
          ) : undefined
        }
        secondaryActions={
          <>
            {sectionKey === 'media' && activeIsContainer ? (
              <button
                type="button"
                title={t('tree.uploadMedia')}
                aria-label={t('tree.uploadMedia')}
                onClick={() => setViewMode('upload-media')}
              >
                <CrudIcon name="upload" />
                <span className="cms-btn-label-responsive">{t('tree.uploadMedia')}</span>
              </button>
            ) : null}
            <button
              type="button"
              title={t('common.view')}
              aria-label={t('common.view')}
              onClick={() => setActiveTab('preview')}
            >
              <CrudIcon name="read" />
              <span className="cms-btn-label-responsive">{t('common.view')}</span>
            </button>
            <button
              type="button"
              title={t('tree.editVersions')}
              aria-label={t('tree.editVersions')}
              onClick={() => setActiveTab('versions')}
            >
              <CrudIcon name="edit" />
              <span className="cms-btn-label-responsive">{t('tree.editVersions')}</span>
            </button>
            <button
              type="button"
              title={activeLocation.hidden ? t('tree.show') : t('tree.hide')}
              aria-label={activeLocation.hidden ? t('tree.show') : t('tree.hide')}
              onClick={() => void handleToggleVisibility()}
            >
              <CrudIcon name={activeLocation.hidden ? 'read' : 'hide'} />
              <span className="cms-btn-label-responsive">
                {activeLocation.hidden ? t('tree.show') : t('tree.hide')}
              </span>
            </button>
          </>
        }
        dangerAction={
          !isProtectedRoot ? (
            <button
              type="button"
              className="cms-btn-danger"
              title={t('common.delete')}
              aria-label={t('common.delete')}
              onClick={() => setDeleteDialogOpen(true)}
            >
              <CrudIcon name="delete" />
              <span className="cms-btn-label-responsive">{t('common.delete')}</span>
            </button>
          ) : undefined
        }
      />

      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {feedback}
        </div>
      ) : null}

      {!activeIsContainer ? (
        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}>
          {t('tree.leafNotice', {
            type:
              contentQuery.data?.content.contentTypeIdentifier ??
              activeLocation.contentTypeIdentifier ??
              'node',
          })}
        </p>
      ) : null}

      <TabBar<OverviewTab>
        label="Vues du contenu sélectionné"
        activeTab={activeTab}
        onSelect={setActiveTab}
        tabs={[
          { id: 'preview', label: t('tree.tab.preview') },
          { id: 'versions', label: t('tree.tab.versions') },
          {
            id: 'locations',
            label: t('tree.tab.locations'),
            ...(contentQuery.data ? { count: contentQuery.data.locations.length } : {}),
          },
          { id: 'aliases', label: t('tree.tab.aliases') },
        ]}
      />

      {activeTab === 'preview' && contentQuery.data ? (
        <section role="tabpanel" aria-label="Aperçu du contenu">
          <ContentRenderer
            viewType="full"
            contentType={contentQuery.data.content.contentTypeIdentifier}
            name={firstTranslation?.name ?? contentQuery.data.content.id}
            fieldDefinitions={contentQuery.data.fieldDefinitions}
            fields={firstTranslation?.fields ?? {}}
          />
        </section>
      ) : null}

      {activeTab === 'versions' && contentQuery.data ? (
        <section role="tabpanel" aria-label="Versions, traductions et workflow">
          <ContentVersionsAndWorkflowTab
            contentDetails={contentQuery.data}
            contentTypeNameSchema={activeContentTypeDef?.nameSchema}
            fieldUiRegistry={fieldUiRegistry}
            initialVersions={workspaceQuery.data?.versions}
            onChanged={refreshTree}
          />
        </section>
      ) : null}

      {activeTab === 'locations' && contentQuery.data ? (
        <section role="tabpanel" aria-label="Emplacements associés" className="cms-card">
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
            Emplacements (Locations) de ce contenu ({contentQuery.data.locations.length})
          </h2>
          <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.35rem' }}>
            {contentQuery.data.locations.map((loc) => (
              <li key={loc.publicId}>
                <code>{loc.pathString}</code> — UUID : <code>{loc.publicId}</code>{' '}
                {loc.isMain ? <strong>(Principale)</strong> : '(Secondaire)'}
                {loc.hidden ? ' [masqué]' : ''}
                {loc.invisible ? ' [invisible]' : ''}
              </li>
            ))}
          </ul>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
            <input
              type="text"
              aria-label="UUID publicId de la Location parente cible"
              placeholder="UUID publicId parent cible…"
              value={targetParentId}
              onChange={(e) => setTargetParentId(e.target.value)}
              style={{ minWidth: '20rem' }}
            />
            <button type="button" onClick={() => void handleAddSecondary()}>
              <CrudIcon name="create" />
              <span>{t('tree.addSecondary')}</span>
            </button>
            <button type="button" onClick={() => void handleMove()}>
              <CrudIcon name="move" />
              <span>{t('tree.moveSubtree')}</span>
            </button>
          </div>
        </section>
      ) : null}

      {activeTab === 'aliases' ? (
        <section role="tabpanel" aria-label="URLs et redirections 301">
          <LocationAliasesTab
            activeLocation={activeLocation}
            initialAliases={workspaceQuery.data?.aliases}
            onChanged={refreshTree}
          />
        </section>
      ) : null}

      <ConfirmDangerDialog
        open={deleteDialogOpen}
        title={`Supprimer « ${displayName} » ?`}
        message={
          (contentQuery.data?.locations.length ?? 1) > 1
            ? 'Ce contenu possède plusieurs emplacements : seule cette Location sera retirée de l’arbre, le contenu restera accessible sur ses autres emplacements.'
            : 'Cette Location est l’unique emplacement de ce contenu : le contenu sera retiré de l’arbre et déplacé en corbeille.'
        }
        confirmLabel="Supprimer définitivement ce nœud"
        busy={deleting}
        onCancel={() => setDeleteDialogOpen(false)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
