import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';
import { DedicatedFormView, PageActionBar } from '../../components/AdminPrimitives';

interface DraftFieldRow {
  identifier: string;
  fieldType: string;
  labelFr: string;
  isRequired: boolean;
}

/**
 * Écran d'administration des `ContentTypes` (`#12`) avec séparation stricte entre :
 * - la vue liste (accompagnée de sa barre d'actions dédiée `PageActionBar`) ;
 * - la vue dédiée de création (`DedicatedFormView`).
 */
export function ContentTypesPanel(): ReactElement {
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<'list' | 'create'>('list');
  const [identifier, setIdentifier] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [isContainer, setIsContainer] = useState(false);
  const [allowedChildTypesRaw, setAllowedChildTypesRaw] = useState('');
  const [fields, setFields] = useState<DraftFieldRow[]>([
    { identifier: 'title', fieldType: 'core.text', labelFr: 'Titre', isRequired: true },
  ]);
  const [message, setMessage] = useState<string | null>(null);

  const typesQuery = useQuery({
    queryKey: ['content-types'],
    queryFn: () => adminApi.listContentTypes(),
  });
  const fieldTypesQuery = useQuery({
    queryKey: ['field-types'],
    queryFn: () => adminApi.listFieldTypes(),
  });

  const handleToggleContainer = async (ctIdentifier: string, nextValue: boolean): Promise<void> => {
    setMessage(null);
    try {
      await adminApi.updateContentTypeContainer(ctIdentifier, { isContainer: nextValue });
      setMessage(
        `ContentType « ${ctIdentifier} » mis à jour : ${nextValue ? 'Conteneur (accepte des sous-contenus)' : 'Feuille (ne peut pas contenir de sous-contenus)'}.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['content-types'] });
      await queryClient.invalidateQueries({ queryKey: ['location-children'] });
    } catch (err) {
      setMessage(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur mise à jour ContentType.',
      );
    }
  };

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setMessage(null);
    const parsedAllowed = allowedChildTypesRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    try {
      await adminApi.createContentType({
        identifier,
        name: { 'fr-FR': nameFr },
        isContainer,
        ...(isContainer && parsedAllowed.length > 0 ? { allowedChildTypes: parsedAllowed } : {}),
        fields: fields.map((f, index) => ({
          identifier: f.identifier,
          fieldType: f.fieldType,
          label: { 'fr-FR': f.labelFr },
          position: index,
          isRequired: f.isRequired,
        })),
      });
      setIdentifier('');
      setNameFr('');
      setIsContainer(false);
      setAllowedChildTypesRaw('');
      setFields([
        { identifier: 'title', fieldType: 'core.text', labelFr: 'Titre', isRequired: true },
      ]);
      setViewMode('list');
      setMessage('Type de contenu créé avec succès.');
      await queryClient.invalidateQueries({ queryKey: ['content-types'] });
    } catch (err) {
      setMessage(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur création ContentType.',
      );
    }
  };

  if (viewMode === 'create') {
    return (
      <DedicatedFormView
        title="Créer un type de contenu (ContentType)"
        description="Définissez le schéma de champs et indiquez si ce type peut contenir d’autres contenus dans l’arbre."
        backLabel="Retour aux types de contenus"
        onCancel={() => setViewMode('list')}
      >
        {message ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {message}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: '1.15rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Identifiant technique (snake_case) <span aria-hidden="true">*</span>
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
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Libellé FR <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                placeholder="ex. Page d’atterrissage"
                value={nameFr}
                onChange={(e) => setNameFr(e.target.value)}
              />
            </label>
          </div>

          <div style={{ display: 'grid', gap: '0.6rem' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
              <input
                type="checkbox"
                checked={isContainer}
                onChange={(e) => setIsContainer(e.target.checked)}
              />
              <span>
                Conteneur (peut contenir d&apos;autres contenus sous lui dans l&apos;arbre)
              </span>
            </label>

            {isContainer ? (
              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                Types enfants autorisés (optionnel, séparés par des virgules)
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
              Champs du type de contenu ({fields.length})
            </legend>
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
                  placeholder="field_id"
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
                  {(fieldTypesQuery.data?.fieldTypes ?? ['core.text']).map((ft) => (
                    <option key={ft} value={ft}>
                      {ft}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  aria-label={`Libellé du champ ${idx + 1}`}
                  placeholder="Libellé"
                  value={row.labelFr}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, labelFr: e.target.value } : item,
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
                  Requis
                </label>
                {fields.length > 1 ? (
                  <button
                    type="button"
                    aria-label={`Retirer le champ ${idx + 1}`}
                    onClick={() => setFields((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    Retirer
                  </button>
                ) : null}
              </div>
            ))}

            <button
              type="button"
              style={{ width: 'fit-content' }}
              onClick={() =>
                setFields((prev) => [
                  ...prev,
                  { identifier: '', fieldType: 'core.text', labelFr: '', isRequired: false },
                ])
              }
            >
              + Ajouter un champ
            </button>
          </fieldset>

          <div className="cms-form-footer">
            <button type="button" onClick={() => setViewMode('list')}>
              Annuler
            </button>
            <button type="submit" className="cms-btn-primary">
              Créer le type de contenu
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <PageActionBar
        title="Types de contenus"
        subtitle="Modélisez les schémas de champs et définissez quels types peuvent contenir d’autres contenus dans l’arbre."
        badges={[{ label: `${typesQuery.data?.length ?? 0} types`, tone: 'info' }]}
        primaryAction={
          <button
            type="button"
            className="cms-btn-primary"
            onClick={() => {
              setMessage(null);
              setViewMode('create');
            }}
          >
            <span aria-hidden="true">+</span>
            <span>Nouveau type de contenu</span>
          </button>
        }
      />

      {message ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {message}
        </div>
      ) : null}

      <div style={{ display: 'grid', gap: '0.75rem' }}>
        {(typesQuery.data ?? []).map((ct) => (
          <div key={ct.id} className="cms-card" style={{ gap: '0.5rem' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
              }}
            >
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
              >
                <strong>{ct.name['fr-FR'] ?? ct.identifier}</strong>
                <code>{ct.identifier}</code>
                {ct.isContainer ? (
                  <span className="cms-badge cms-badge-ok">✓ Conteneur</span>
                ) : (
                  <span className="cms-badge cms-badge-neutral">• Feuille</span>
                )}
                {ct.isContainer && ct.allowedChildTypes?.length ? (
                  <span style={{ fontSize: '0.82rem', color: 'var(--cms-color-muted)' }}>
                    Enfants autorisés : <code>{ct.allowedChildTypes.join(', ')}</code>
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void handleToggleContainer(ct.identifier, !ct.isContainer)}
              >
                {ct.isContainer ? 'Passer en Feuille' : 'Passer en Conteneur'}
              </button>
            </div>
            <div style={{ fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}>
              Champs :{' '}
              {ct.fields.map((f) => `${f.identifier} (${f.fieldType})`).join(' · ') || 'Aucun'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
