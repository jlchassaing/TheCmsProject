import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';

/**
 * Écran d'administration Utilisateurs, Groupes (`/1/2/`), Modules/Fonctions et Rôles RBAC/ABAC (`#13`).
 */
export function RbacPanel(): ReactElement {
  const queryClient = useQueryClient();
  const [roleIdentifier, setRoleIdentifier] = useState('');
  const [roleName, setRoleName] = useState('');
  const [selectedModule, setSelectedModule] = useState('content');
  const [selectedAction, setSelectedAction] = useState('edit');
  const [subtreePath, setSubtreePath] = useState('/1/4/');
  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [assignRoleId, setAssignRoleId] = useState('');
  const [assignGroupId, setAssignGroupId] = useState('');
  const [assignUserId, setAssignUserId] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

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
      setFeedback('Rôle RBAC/ABAC créé avec succès.');
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur création rôle.');
    }
  };

  const handleAssignToGroup = async (): Promise<void> => {
    if (!assignRoleId || !assignGroupId) return;
    setFeedback(null);
    try {
      await adminApi.assignRoleToGroup(assignRoleId, assignGroupId);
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
      setFeedback('Rôle associé directement à l’utilisateur.');
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError ? err.problem.detail : 'Erreur attribution utilisateur.',
      );
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      <h2 style={{ margin: 0 }}>
        Utilisateurs, Groupes (`/1/2/`) &amp; Rôles (Modules / Fonctions)
      </h2>
      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {feedback}
        </div>
      ) : null}

      <section>
        <h3>Groupes d&apos;utilisateurs dans l&apos;arbre ({groupsQuery.data?.length ?? 0})</h3>
        <ul>
          {(groupsQuery.data ?? []).map((g) => (
            <li key={g.contentId}>
              <strong>{g.name}</strong> (<code>{g.pathString}</code>) — Rôles :{' '}
              {g.roles.map((r) => r.name).join(', ') || 'Aucun'}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Utilisateurs ({usersQuery.data?.length ?? 0})</h3>
        <ul>
          {(usersQuery.data ?? []).map((u) => (
            <li key={u.id}>
              <strong>{u.displayName}</strong> ({u.email}) —{' '}
              {u.isAnonymous
                ? 'Utilisateur anonyme (sans session — accès site public)'
                : u.mfaEnabled
                  ? '2FA'
                  : 'Sans 2FA'}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Rôles &amp; Politiques ({rolesQuery.data?.length ?? 0})</h3>
        <ul>
          {(rolesQuery.data ?? []).map((r) => (
            <li key={r.id}>
              <strong>{r.name}</strong> (<code>{r.identifier}</code>) —{' '}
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
                .join(', ') || 'Aucune politique'}
            </li>
          ))}
        </ul>
      </section>

      <form
        onSubmit={(e) => void handleCreateScopedRole(e)}
        style={{
          padding: '1rem',
          background: 'var(--cms-color-surface)',
          border: '1px solid var(--cms-color-border)',
          borderRadius: 'var(--cms-radius-md)',
          display: 'grid',
          gap: '0.65rem',
        }}
      >
        <h3 style={{ margin: 0 }}>
          Créer un rôle (Module + Fonction + Restrictions section / sous-arbre)
        </h3>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            type="text"
            required
            placeholder="identifiant_role"
            value={roleIdentifier}
            onChange={(e) => setRoleIdentifier(e.target.value)}
          />
          <input
            type="text"
            required
            placeholder="Nom du rôle"
            value={roleName}
            onChange={(e) => setRoleName(e.target.value)}
          />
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
          <select value={selectedAction} onChange={(e) => setSelectedAction(e.target.value)}>
            {(activeModuleSpec?.functions ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label} ({f.id})
              </option>
            ))}
            <option value="*">Toutes les fonctions (*)</option>
          </select>
          <select value={selectedSectionId} onChange={(e) => setSelectedSectionId(e.target.value)}>
            <option value="">Toutes sections</option>
            {(sectionsQuery.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                Section : {s.name} ({s.identifier})
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Sous-arbre optionnel ex: /1/4/"
            value={subtreePath}
            onChange={(e) => setSubtreePath(e.target.value)}
          />
          <button type="submit">Créer le rôle</button>
        </div>
      </form>

      <section
        style={{
          padding: '1rem',
          background: 'var(--cms-color-surface)',
          border: '1px solid var(--cms-color-border)',
          borderRadius: 'var(--cms-radius-md)',
          display: 'grid',
          gap: '0.65rem',
        }}
      >
        <h3 style={{ margin: 0 }}>Associer un rôle à un Groupe ou à un Utilisateur</h3>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <select value={assignRoleId} onChange={(e) => setAssignRoleId(e.target.value)}>
            <option value="">Choisir un rôle…</option>
            {(rolesQuery.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>

          <select value={assignGroupId} onChange={(e) => setAssignGroupId(e.target.value)}>
            <option value="">Choisir un groupe (/1/2/…)…</option>
            {(groupsQuery.data ?? []).map((g) => (
              <option key={g.contentId} value={g.contentId}>
                {g.name} ({g.pathString})
              </option>
            ))}
          </select>
          <button type="button" onClick={() => void handleAssignToGroup()}>
            Attribuer au groupe
          </button>

          <select value={assignUserId} onChange={(e) => setAssignUserId(e.target.value)}>
            <option value="">Ou choisir un utilisateur…</option>
            {(usersQuery.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName} ({u.email})
              </option>
            ))}
          </select>
          <button type="button" onClick={() => void handleAssignToUser()}>
            Attribuer à l&apos;utilisateur
          </button>
        </div>
      </section>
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
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0 }}>Journal d&apos;audit (append-only)</h2>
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
      </div>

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
