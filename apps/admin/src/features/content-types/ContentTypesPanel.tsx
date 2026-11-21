import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';

interface DraftFieldRow {
  identifier: string;
  fieldType: string;
  labelFr: string;
  isRequired: boolean;
}

/**
 * Écran d'administration des `ContentTypes` et de leurs `FieldDefinitions` (`#12`).
 */
export function ContentTypesPanel(): ReactElement {
  const queryClient = useQueryClient();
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
        `ContentType "${ctIdentifier}" mis à jour : ${nextValue ? 'Conteneur (accepte des sous-contenus)' : 'Feuille (ne peut pas contenir de sous-contenus)'}.`,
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
      setAllowedChildTypesRaw('');
      setMessage('ContentType créé avec succès.');
      await queryClient.invalidateQueries({ queryKey: ['content-types'] });
    } catch (err) {
      setMessage(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur création ContentType.',
      );
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      <h2 style={{ margin: 0 }}>Types de contenus ({typesQuery.data?.length ?? 0})</h2>
      {message ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {message}
        </div>
      ) : null}

      <div style={{ display: 'grid', gap: '0.75rem' }}>
        {(typesQuery.data ?? []).map((ct) => (
          <div
            key={ct.id}
            style={{
              padding: '0.85rem 1rem',
              background: 'var(--cms-color-surface)',
              border: '1px solid var(--cms-color-border)',
              borderRadius: 'var(--cms-radius-md)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <strong>{ct.name['fr-FR'] ?? ct.identifier}</strong> (<code>{ct.identifier}</code>)
                {' — '}
                {ct.isContainer ? (
                  <span className="cms-badge cms-badge-ok">
                    ✓ Conteneur (peut contenir d&apos;autres contenus)
                  </span>
                ) : (
                  <span style={{ color: 'var(--cms-color-muted)' }}>
                    • Feuille (ne peut pas contenir de sous-contenus)
                  </span>
                )}
                {ct.isContainer && ct.allowedChildTypes?.length ? (
                  <span style={{ fontSize: '0.8rem', marginLeft: '0.5rem' }}>
                    — Enfants autorisés : <code>{ct.allowedChildTypes.join(', ')}</code>
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void handleToggleContainer(ct.identifier, !ct.isContainer)}
                style={{ fontSize: '0.8rem' }}
              >
                {ct.isContainer ? 'Passer en Feuille' : 'Passer en Conteneur'}
              </button>
            </div>
            <div
              style={{ fontSize: '0.85rem', color: 'var(--cms-color-muted)', marginTop: '0.35rem' }}
            >
              Champs :{' '}
              {ct.fields.map((f) => `${f.identifier}:${f.fieldType}`).join(', ') || 'Aucun'}
            </div>
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        style={{
          padding: '1.25rem',
          background: 'var(--cms-color-surface)',
          border: '1px solid var(--cms-color-border)',
          borderRadius: 'var(--cms-radius-md)',
          display: 'grid',
          gap: '0.85rem',
        }}
      >
        <h3 style={{ margin: 0 }}>Nouveau ContentType</h3>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            required
            placeholder="identifiant (snake_case)"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
          <input
            type="text"
            required
            placeholder="Libellé FR"
            value={nameFr}
            onChange={(e) => setNameFr(e.target.value)}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <input
              type="checkbox"
              checked={isContainer}
              onChange={(e) => setIsContainer(e.target.checked)}
            />
            Conteneur (peut contenir d&apos;autres contenus dans l&apos;arbre)
          </label>
          {isContainer ? (
            <input
              type="text"
              placeholder="Types enfants autorisés (optionnel, ex: folder, article)"
              value={allowedChildTypesRaw}
              onChange={(e) => setAllowedChildTypesRaw(e.target.value)}
              style={{ minWidth: '20rem' }}
            />
          ) : null}
        </div>

        {fields.map((row, idx) => (
          <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              type="text"
              required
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
              placeholder="Libellé"
              value={row.labelFr}
              onChange={(e) =>
                setFields((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, labelFr: e.target.value } : item)),
                )
              }
            />
            <label>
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
          </div>
        ))}

        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            onClick={() =>
              setFields((prev) => [
                ...prev,
                { identifier: '', fieldType: 'core.text', labelFr: '', isRequired: false },
              ])
            }
          >
            + Ajouter un champ
          </button>
          <button type="submit">Créer le ContentType</button>
        </div>
      </form>
    </div>
  );
}
