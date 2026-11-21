import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import type { LocationDto } from '@cms/shared-types';
import { ContentRenderer, SlotRenderer } from '@cms/theme-engine';
import { adminApi, ApiProblemError } from '../../api/client';
import {
  DynamicFieldInput,
  type FieldTypeUiRegistry,
} from '../../plugin-registry/field-ui-registry';
import { ContentLifecyclePanels } from './ContentLifecyclePanels';

/** Zone arborescente affichée dans le Back-office (`content` par défaut, `media` ou `users`). */
export type TreeSectionKey = 'content' | 'media' | 'users';

const SECTION_META: Readonly<
  Record<
    TreeSectionKey,
    {
      readonly title: string;
      readonly defaultContentType: string;
      readonly sectionIdentifier: string;
    }
  >
> = {
  content: {
    title: 'Contenus (Section content)',
    defaultContentType: 'article',
    sectionIdentifier: 'content',
  },
  media: {
    title: 'Médiathèque (Section media)',
    defaultContentType: 'image',
    sectionIdentifier: 'media',
  },
  users: {
    title: 'Utilisateurs & Groupes (Section users)',
    defaultContentType: 'user_group',
    sectionIdentifier: 'users',
  },
};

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
 * ou `media` / `users` lorsqu'on clique sur l'entrée correspondante du menu).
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
  const meta = SECTION_META[sectionKey];

  if (loading) {
    return <div>Chargement de l&apos;arborescence…</div>;
  }
  if (!rootLocation) {
    return (
      <div style={{ color: 'var(--cms-color-muted)', fontSize: '0.875rem' }}>
        Aucun accès ou racine indisponible pour {meta.title}.
      </div>
    );
  }

  return (
    <div>
      <h2 style={{ marginTop: 0, fontSize: '0.95rem' }}>{meta.title}</h2>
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

/**
 * Panneau principal d'inspection d'une `Location` de la section active (`content`, `media` ou `users`) :
 * fil d'Ariane, aperçu thématisé `<ContentRenderer />`, gestion multi-locations, déplacement,
 * visibilité et création d'un contenu enfant dans la section correspondante.
 */
export function LocationWorkspacePanel({
  sectionKey,
  rootLocation,
  selectedLocation,
  fieldUiRegistry,
}: {
  readonly sectionKey: TreeSectionKey;
  readonly rootLocation: LocationDto | null;
  readonly selectedLocation: LocationDto | null;
  readonly fieldUiRegistry: FieldTypeUiRegistry;
}): ReactElement {
  const queryClient = useQueryClient();
  const meta = SECTION_META[sectionKey];
  const [feedback, setFeedback] = useState<string | null>(null);
  const [targetParentId, setTargetParentId] = useState('');
  const [newContentType, setNewContentType] = useState(meta.defaultContentType);
  const [newName, setNewName] = useState('');
  const [newFields, setNewFields] = useState<Record<string, unknown>>({});

  useEffect(() => {
    setNewContentType(meta.defaultContentType);
    setNewFields({});
    setFeedback(null);
  }, [meta.defaultContentType, sectionKey]);

  const activeLocation = selectedLocation ?? rootLocation;

  const breadcrumbsQuery = useQuery({
    queryKey: ['location-breadcrumbs', activeLocation?.publicId],
    queryFn: () => adminApi.getBreadcrumbs(activeLocation!.publicId),
    enabled: activeLocation !== null,
  });

  const contentQuery = useQuery({
    queryKey: ['content-details', activeLocation?.contentId],
    queryFn: () => adminApi.getContentDetails(activeLocation!.contentId),
    enabled: activeLocation !== null,
  });

  const contentTypesQuery = useQuery({
    queryKey: ['content-types'],
    queryFn: () => adminApi.listContentTypes(),
  });

  const sectionsQuery = useQuery({
    queryKey: ['sections'],
    queryFn: () => adminApi.listSections(),
  });

  if (!activeLocation) {
    return <p>Aucune Location accessible dans la zone {meta.title}.</p>;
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

  const refreshTree = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['location-children'] });
    await queryClient.invalidateQueries({ queryKey: ['content-details'] });
    await queryClient.invalidateQueries({ queryKey: ['location-breadcrumbs'] });
    await queryClient.invalidateQueries({ queryKey: ['user-groups'] });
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
        name: newName,
        fields: newFields,
      });
      setNewName('');
      setNewFields({});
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
    await adminApi.setLocationHidden(activeLocation.publicId, !activeLocation.hidden);
    setFeedback(activeLocation.hidden ? 'Location réaffichée.' : 'Location masquée.');
    await refreshTree();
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

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      {breadcrumbsQuery.data ? (
        <SlotRenderer
          slotKey="ui.breadcrumb"
          slotProps={{
            items: breadcrumbsQuery.data.map((b) => ({
              id: b.publicId,
              label: b.contentName ?? b.pathString,
            })),
          }}
        />
      ) : null}

      {feedback ? (
        <div
          role="status"
          aria-live="polite"
          className="cms-status-banner cms-status-info"
          style={{
            padding: '0.65rem 1rem',
            borderRadius: 'var(--cms-radius-sm)',
            background: '#e0f2fe',
            color: '#075985',
          }}
        >
          {feedback}
        </div>
      ) : null}

      {contentQuery.data ? (
        <section style={{ display: 'grid', gap: '1rem' }}>
          <ContentRenderer
            viewType="full"
            contentType={contentQuery.data.content.contentTypeIdentifier}
            name={firstTranslation?.name ?? contentQuery.data.content.id}
            fieldDefinitions={contentQuery.data.fieldDefinitions}
            fields={firstTranslation?.fields ?? {}}
          />

          <div
            style={{
              padding: '1rem',
              background: 'var(--cms-color-surface)',
              border: '1px solid var(--cms-color-border)',
              borderRadius: 'var(--cms-radius-md)',
              display: 'grid',
              gap: '0.75rem',
            }}
          >
            <h3 style={{ margin: 0 }}>
              Locations associées à ce Content ({contentQuery.data.locations.length})
            </h3>
            <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {contentQuery.data.locations.map((loc) => (
                <li key={loc.publicId}>
                  <code>{loc.pathString}</code> — UUID: <code>{loc.publicId}</code>{' '}
                  {loc.isMain ? <strong>(Principale)</strong> : '(Secondaire)'}
                  {loc.hidden ? ' [hidden]' : ''}
                  {loc.invisible ? ' [invisible]' : ''}
                </li>
              ))}
            </ul>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <button type="button" onClick={() => void handleToggleVisibility()}>
                {activeLocation.hidden ? 'Réafficher ce nœud' : 'Masquer ce nœud'}
              </button>
              <input
                type="text"
                aria-label="UUID publicId de la Location parente cible"
                placeholder="UUID publicId parent cible…"
                value={targetParentId}
                onChange={(e) => setTargetParentId(e.target.value)}
                style={{ minWidth: '18rem', padding: '0.35rem' }}
              />
              <button type="button" onClick={() => void handleAddSecondary()}>
                + Location secondaire
              </button>
              <button type="button" onClick={() => void handleMove()}>
                Déplacer sous-arbre
              </button>
            </div>
          </div>

          <ContentLifecyclePanels
            sectionKey={sectionKey}
            activeLocation={activeLocation}
            contentDetails={contentQuery.data}
            fieldUiRegistry={fieldUiRegistry}
            onChanged={refreshTree}
          />
        </section>
      ) : null}

      {activeIsContainer ? (
        <form
          onSubmit={(e) => void handleCreateChild(e)}
          style={{
            padding: '1.25rem',
            background: 'var(--cms-color-surface)',
            border: '1px solid var(--cms-color-border)',
            borderRadius: 'var(--cms-radius-md)',
            display: 'grid',
            gap: '1rem',
          }}
        >
          <h3 style={{ margin: 0 }}>
            Créer un élément sous {activeLocation.contentName ?? activeLocation.pathString} (section{' '}
            <code>{meta.sectionIdentifier}</code>)
          </h3>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
              Type de contenu
              <select
                value={effectiveNewContentType}
                onChange={(e) => {
                  setNewContentType(e.target.value);
                  setNewFields({});
                }}
                style={{ padding: '0.45rem' }}
              >
                {allowedChildContentTypes.map((ct) => (
                  <option key={ct.id} value={ct.identifier}>
                    {ct.name['fr-FR'] ?? ct.identifier} ({ct.identifier})
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
              Nom du contenu
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                style={{ padding: '0.45rem' }}
              />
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

          <button
            type="submit"
            style={{
              width: 'fit-content',
              padding: '0.55rem 1.1rem',
              background: 'var(--cms-color-primary)',
              color: '#ffffff',
              border: 'none',
              borderRadius: 'var(--cms-radius-sm)',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            Enregistrer le brouillon
          </button>
        </form>
      ) : (
        <div
          style={{
            padding: '1rem',
            background: 'var(--cms-color-surface)',
            border: '1px solid var(--cms-color-border)',
            borderRadius: 'var(--cms-radius-md)',
            fontSize: '0.875rem',
            color: 'var(--cms-color-muted)',
          }}
        >
          Le type de contenu{' '}
          <code>
            {contentQuery.data?.content.contentTypeIdentifier ??
              activeLocation.contentTypeIdentifier}
          </code>{' '}
          n&apos;est pas un conteneur : il ne peut pas contenir d&apos;autres contenus sous lui dans
          l&apos;arbre.
        </div>
      )}
    </div>
  );
}
