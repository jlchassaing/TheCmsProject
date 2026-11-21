import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';
import { DedicatedFormView, PageActionBar, TabBar } from '../../components/AdminPrimitives';

type RbacViewMode = 'list' | 'create-role' | 'create-user' | 'assign-role';
type RbacTab = 'roles' | 'groups' | 'users';

/**
 * Écran d'administration RBAC/ABAC (`#13`) avec zone dédiée aux actions importantes
 * (`+ Nouveau rôle`, `+ Nouvel utilisateur`, `Attribuer un rôle`), onglets clairs et
 * formulaires isolés dans des vues à part.
 */
export function RbacPanel(): ReactElement {
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<RbacViewMode>('list');
  const [activeTab, setActiveTab] = useState<RbacTab>('roles');
  const [feedback, setFeedback] = useState<string | null>(null);

  const [roleIdentifier, setRoleIdentifier] = useState('');
  const [roleName, setRoleName] = useState('');
  const [selectedModule, setSelectedModule] = useState('content');
  const [selectedAction, setSelectedAction] = useState('edit');
  const [subtreePath, setSubtreePath] = useState('/1/4/');
  const [selectedSectionId, setSelectedSectionId] = useState('');

  const [userEmail, setUserEmail] = useState('');
  const [userDisplayName, setUserDisplayName] = useState('');
  const [userPassword, setUserPassword] = useState('');
  const [userRoleId, setUserRoleId] = useState('');

  const [assignRoleId, setAssignRoleId] = useState('');
  const [assignGroupId, setAssignGroupId] = useState('');
  const [assignUserId, setAssignUserId] = useState('');

  const modulesQuery = useQuery({
    queryKey: ['permission-modules'],
    queryFn: () => adminApi.listPermissionModules(),
  });
  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: () => adminApi.listRoles() });
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: () => adminApi.listUsers() });
  const sectionsQuery = useQuery({
    queryKey: ['sections'],
    queryFn: () => adminApi.listSections(),
  });
  const groupsQuery = useQuery({
    queryKey: ['user-groups'],
    queryFn: () => adminApi.listUserGroups(),
  });

  const activeModuleSpec = modulesQuery.data?.find((m) => m.module === selectedModule);
  const sectionNameById = new Map((sectionsQuery.data ?? []).map((s) => [s.id, s.identifier]));

  const handleCreateScopedRole = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    const limitations: { subtreePaths?: string[]; sectionIds?: string[] } = {};
    if (subtreePath.trim().length > 0) {
      limitations.subtreePaths = [subtreePath.trim()];
    }
    if (selectedSectionId) {
      limitations.sectionIds = [selectedSectionId];
    }
    try {
      await adminApi.createRole({
        identifier: roleIdentifier,
        name: roleName,
        policies: [
          {
            module: selectedModule,
            action: selectedAction,
            ...(Object.keys(limitations).length > 0 ? { limitations } : {}),
          },
        ],
      });
      setRoleIdentifier('');
      setRoleName('');
      setViewMode('list');
      setActiveTab('roles');
      setFeedback('Rôle RBAC/ABAC créé avec succès.');
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur création rôle.');
    }
  };

  const handleCreateUser = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    try {
      await adminApi.createUser({
        email: userEmail.trim(),
        displayName: userDisplayName.trim(),
        password: userPassword,
        roleIds: userRoleId ? [userRoleId] : [],
      });
      setUserEmail('');
      setUserDisplayName('');
      setUserPassword('');
      setUserRoleId('');
      setViewMode('list');
      setActiveTab('users');
      setFeedback('Compte utilisateur créé avec succès (hachage Argon2id).');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur création utilisateur.',
      );
    }
  };

  const handleAssignToGroup = async (): Promise<void> => {
    if (!assignRoleId || !assignGroupId) return;
    setFeedback(null);
    try {
      await adminApi.assignRoleToGroup(assignRoleId, assignGroupId);
      setViewMode('list');
      setActiveTab('groups');
      setFeedback('Rôle associé au groupe (hérité par tous ses membres).');
      await queryClient.invalidateQueries({ queryKey: ['user-groups'] });
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur attribution groupe.',
      );
    }
  };

  const handleAssignToUser = async (): Promise<void> => {
    if (!assignRoleId || !assignUserId) return;
    setFeedback(null);
    try {
      await adminApi.assignRoleToUser(assignRoleId, assignUserId);
      setViewMode('list');
      setActiveTab('users');
      setFeedback('Rôle associé directement à l’utilisateur.');
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur attribution utilisateur.',
      );
    }
  };

  if (viewMode === 'create-role') {
    return (
      <DedicatedFormView
        title="Créer un rôle (Module + Fonction + Limitations)"
        description="Modèle Deny-by-default avec contrôle anti-élévation de privilèges côté serveur."
        backLabel="Retour aux Rôles & Droits"
        onCancel={() => setViewMode('list')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <form
          onSubmit={(e) => void handleCreateScopedRole(e)}
          style={{ display: 'grid', gap: '1rem' }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Identifiant du rôle <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                placeholder="ex. redacteur_blog"
                value={roleIdentifier}
                onChange={(e) => setRoleIdentifier(e.target.value)}
              />
            </label>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Nom du rôle <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                placeholder="ex. Rédacteur Blog"
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Module
              <select
                value={selectedModule}
                onChange={(e) => {
                  const nextMod = e.target.value;
                  setSelectedModule(nextMod);
                  const firstFn = modulesQuery.data?.find((m) => m.module === nextMod)?.functions[0]
                    ?.id;
                  if (firstFn) setSelectedAction(firstFn);
                }}
              >
                {(modulesQuery.data ?? []).map((m) => (
                  <option key={m.module} value={m.module}>
                    {m.label} ({m.module})
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Fonction
              <select value={selectedAction} onChange={(e) => setSelectedAction(e.target.value)}>
                {(activeModuleSpec?.functions ?? []).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label} ({f.id})
                  </option>
                ))}
                <option value="*">Toutes les fonctions (*)</option>
              </select>
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Limitation sur une section (optionnel)
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
              >
                <option value="">Toutes sections</option>
                {(sectionsQuery.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.identifier})
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Limitation sur un sous-arbre (optionnel)
              <input
                type="text"
                placeholder="ex. /1/4/"
                value={subtreePath}
                onChange={(e) => setSubtreePath(e.target.value)}
              />
            </label>
          </div>

          <div className="cms-form-footer">
            <button type="button" onClick={() => setViewMode('list')}>
              Annuler
            </button>
            <button type="submit" className="cms-btn-primary">
              Créer le rôle
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  if (viewMode === 'create-user') {
    return (
      <DedicatedFormView
        title="Créer un compte utilisateur"
        description="Mot de passe robuste (>= 12 caractères) haché en Argon2id côté serveur."
        backLabel="Retour aux Rôles & Droits"
        onCancel={() => setViewMode('list')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleCreateUser(e)} style={{ display: 'grid', gap: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Nom affiché <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                placeholder="ex. Alice Martin"
                value={userDisplayName}
                onChange={(e) => setUserDisplayName(e.target.value)}
              />
            </label>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Adresse e-mail <span aria-hidden="true">*</span>
              </span>
              <input
                type="email"
                required
                aria-required="true"
                placeholder="alice@cms.local"
                value={userEmail}
                onChange={(e) => setUserEmail(e.target.value)}
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Mot de passe (12 caractères min.) <span aria-hidden="true">*</span>
              </span>
              <input
                type="password"
                required
                minLength={12}
                aria-required="true"
                autoComplete="new-password"
                value={userPassword}
                onChange={(e) => setUserPassword(e.target.value)}
              />
            </label>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Rôle initial (optionnel)
              <select value={userRoleId} onChange={(e) => setUserRoleId(e.target.value)}>
                <option value="">Aucun rôle direct</option>
                {(rolesQuery.data ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.identifier})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="cms-form-footer">
            <button type="button" onClick={() => setViewMode('list')}>
              Annuler
            </button>
            <button type="submit" className="cms-btn-primary">
              Créer l&apos;utilisateur
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  if (viewMode === 'assign-role') {
    return (
      <DedicatedFormView
        title="Attribuer un rôle à un groupe ou à un utilisateur"
        description="Les rôles attribués à un groupe (/1/2/…) sont hérités automatiquement par tous ses sous-groupes et utilisateurs."
        backLabel="Retour aux Rôles & Droits"
        onCancel={() => setViewMode('list')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <div style={{ display: 'grid', gap: '1.1rem' }}>
          <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
            Rôle à attribuer
            <select value={assignRoleId} onChange={(e) => setAssignRoleId(e.target.value)}>
              <option value="">Choisir un rôle…</option>
              {(rolesQuery.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.identifier})
                </option>
              ))}
            </select>
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div className="cms-card" style={{ gap: '0.65rem' }}>
              <h2 style={{ margin: 0, fontSize: '1rem' }}>Option 1 — Attribuer à un groupe</h2>
              <select
                aria-label="Choisir un groupe d’utilisateurs"
                value={assignGroupId}
                onChange={(e) => setAssignGroupId(e.target.value)}
              >
                <option value="">Choisir un groupe (/1/2/…)…</option>
                {(groupsQuery.data ?? []).map((g) => (
                  <option key={g.contentId} value={g.contentId}>
                    {g.name} ({g.pathString})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="cms-btn-primary"
                disabled={!assignRoleId || !assignGroupId}
                onClick={() => void handleAssignToGroup()}
              >
                Attribuer au groupe
              </button>
            </div>

            <div className="cms-card" style={{ gap: '0.65rem' }}>
              <h2 style={{ margin: 0, fontSize: '1rem' }}>Option 2 — Attribuer à un utilisateur</h2>
              <select
                aria-label="Choisir un utilisateur"
                value={assignUserId}
                onChange={(e) => setAssignUserId(e.target.value)}
              >
                <option value="">Choisir un utilisateur…</option>
                {(usersQuery.data ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({u.email})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="cms-btn-primary"
                disabled={!assignRoleId || !assignUserId}
                onClick={() => void handleAssignToUser()}
              >
                Attribuer à l&apos;utilisateur
              </button>
            </div>
          </div>

          <div className="cms-form-footer">
            <button type="button" onClick={() => setViewMode('list')}>
              Retour
            </button>
          </div>
        </div>
      </DedicatedFormView>
    );
  }

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <PageActionBar
        title="Rôles, Groupes & Utilisateurs"
        subtitle="Gérez les permissions par modules/fonctions, les limitations ABAC et les attributions aux groupes (/1/2/) ou comptes."
        primaryAction={
          <button
            type="button"
            className="cms-btn-primary"
            onClick={() => {
              setFeedback(null);
              setViewMode('create-role');
            }}
          >
            <span aria-hidden="true">+</span>
            <span>Nouveau rôle</span>
          </button>
        }
        secondaryActions={
          <>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setViewMode('create-user');
              }}
            >
              <span aria-hidden="true">+</span>
              <span>Nouvel utilisateur</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setViewMode('assign-role');
              }}
            >
              <span aria-hidden="true">⇄</span>
              <span>Attribuer un rôle</span>
            </button>
          </>
        }
      />

      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {feedback}
        </div>
      ) : null}

      <TabBar<RbacTab>
        label="Onglets Rôles, Groupes et Utilisateurs"
        activeTab={activeTab}
        onSelect={setActiveTab}
        tabs={[
          { id: 'roles', label: 'Rôles & Politiques', count: rolesQuery.data?.length ?? 0 },
          { id: 'groups', label: 'Groupes (/1/2/)', count: groupsQuery.data?.length ?? 0 },
          { id: 'users', label: 'Utilisateurs', count: usersQuery.data?.length ?? 0 },
        ]}
      />

      {activeTab === 'roles' ? (
        <section
          role="tabpanel"
          aria-label="Rôles et politiques"
          style={{ display: 'grid', gap: '0.75rem' }}
        >
          {(rolesQuery.data ?? []).map((r) => (
            <div key={r.id} className="cms-card" style={{ gap: '0.4rem' }}>
              <div>
                <strong>{r.name}</strong> (<code>{r.identifier}</code>)
              </div>
              <div style={{ fontSize: '0.875rem', color: 'var(--cms-color-muted)' }}>
                {r.policies
                  .map((p) => {
                    const parts: string[] = [];
                    if (p.limitations?.sectionIds?.length) {
                      const names = p.limitations.sectionIds.map(
                        (id) => sectionNameById.get(id) ?? id,
                      );
                      parts.push(`section=${names.join(',')}`);
                    }
                    if (p.limitations?.subtreePaths?.length) {
                      parts.push(`subtree=${p.limitations.subtreePaths.join(',')}`);
                    }
                    return parts.length > 0
                      ? `${p.module}:${p.action} [${parts.join('; ')}]`
                      : `${p.module}:${p.action}`;
                  })
                  .join(' · ') || 'Aucune politique'}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {activeTab === 'groups' ? (
        <section
          role="tabpanel"
          aria-label="Groupes d’utilisateurs"
          style={{ display: 'grid', gap: '0.75rem' }}
        >
          {(groupsQuery.data ?? []).map((g) => (
            <div key={g.contentId} className="cms-card" style={{ gap: '0.35rem' }}>
              <div>
                <strong>{g.name}</strong> (<code>{g.pathString}</code>)
              </div>
              <div style={{ fontSize: '0.875rem', color: 'var(--cms-color-muted)' }}>
                Rôles hérités par ses membres : {g.roles.map((r) => r.name).join(', ') || 'Aucun'}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {activeTab === 'users' ? (
        <section
          role="tabpanel"
          aria-label="Comptes utilisateurs"
          style={{ display: 'grid', gap: '0.75rem' }}
        >
          {(usersQuery.data ?? []).map((u) => (
            <div
              key={u.id}
              className="cms-card"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.5rem',
              }}
            >
              <div>
                <strong>{u.displayName}</strong> ({u.email})
              </div>
              {u.isAnonymous ? (
                <span className="cms-badge cms-badge-info">
                  Anonyme (sans session — accès site public)
                </span>
              ) : (
                <span className={`cms-badge ${u.mfaEnabled ? 'cms-badge-ok' : 'cms-badge-warn'}`}>
                  {u.mfaEnabled ? '✓ 2FA active' : '⚠ Sans 2FA'}
                </span>
              )}
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

/**
 * Écran de consultation filtrable du journal d'audit immuable (`audit_logs`, `#13`).
 */
export function AuditLogsPanel(): ReactElement {
  const [statusFilter, setStatusFilter] = useState('');
  const logsQuery = useQuery({
    queryKey: ['audit-logs', statusFilter],
    queryFn: () => adminApi.listAuditLogs(statusFilter ? { status: statusFilter } : undefined),
  });

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <PageActionBar
        title="Journal d’audit (append-only)"
        subtitle="Traçabilité immuable des connexions, mutations RBAC, publications et blocages sécurité."
        badges={[{ label: `${logsQuery.data?.length ?? 0} entrées`, tone: 'info' }]}
        secondaryActions={
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              fontSize: '0.85rem',
            }}
          >
            Filtrer par statut :
            <select
              aria-label="Filtrer les journaux d’audit par statut"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Tous statuts</option>
              <option value="SUCCESS">SUCCESS</option>
              <option value="DENIED">DENIED</option>
              <option value="FAILURE">FAILURE</option>
            </select>
          </label>
        }
      />

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
        <caption
          style={{ textAlign: 'left', marginBottom: '0.5rem', color: 'var(--cms-color-muted)' }}
        >
          Historique immuable des opérations sensibles enregistrées par le CMS
        </caption>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--cms-color-border)' }}>
            <th scope="col">Date (UTC)</th>
            <th scope="col">Action</th>
            <th scope="col">Cible</th>
            <th scope="col">Statut</th>
            <th scope="col">IP</th>
          </tr>
        </thead>
        <tbody>
          {(logsQuery.data ?? []).map((entry) => (
            <tr key={entry.id} style={{ borderBottom: '1px solid var(--cms-color-border)' }}>
              <td>{entry.occurredAt}</td>
              <td>
                <code>{entry.action}</code>
              </td>
              <td>
                {entry.targetType}:{entry.targetId ?? '-'}
              </td>
              <td>{entry.status}</td>
              <td>{entry.actorIp ?? '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
