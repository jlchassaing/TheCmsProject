import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';

/**
 * Écran d'administration Utilisateurs & Rôles/Politiques RBAC+ABAC par sous-arbre (`#13`).
 */
export function RbacPanel(): ReactElement {
  const queryClient = useQueryClient();
  const [roleIdentifier, setRoleIdentifier] = useState('');
  const [roleName, setRoleName] = useState('');
  const [subtreePath, setSubtreePath] = useState('/1/2/');
  const [feedback, setFeedback] = useState<string | null>(null);

  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: () => adminApi.listRoles() });
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: () => adminApi.listUsers() });

  const handleCreateScopedRole = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    try {
      await adminApi.createRole({
        identifier: roleIdentifier,
        name: roleName,
        policies: [
          {
            module: 'content',
            action: 'create',
            limitations: { subtreePaths: [subtreePath] },
          },
          {
            module: 'location',
            action: 'read',
            limitations: { subtreePaths: [subtreePath] },
          },
        ],
      });
      setRoleIdentifier('');
      setRoleName('');
      setFeedback('Rôle RBAC/ABAC créé avec limitation par sous-arbre.');
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur création rôle.');
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      <h2 style={{ margin: 0 }}>Utilisateurs &amp; Rôles (RBAC / ABAC)</h2>
      {feedback ? <p style={{ fontWeight: 600 }}>{feedback}</p> : null}

      <section>
        <h3>Utilisateurs ({usersQuery.data?.length ?? 0})</h3>
        <ul>
          {(usersQuery.data ?? []).map((u) => (
            <li key={u.id}>
              <strong>{u.displayName}</strong> ({u.email}) — {u.mfaEnabled ? '2FA' : 'Sans 2FA'}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Rôles &amp; Politiques ({rolesQuery.data?.length ?? 0})</h3>
        <ul>
          {(rolesQuery.data ?? []).map((r) => (
            <li key={r.id}>
              <strong>{r.name}</strong> (<code>{r.identifier}</code>) — {r.policies.length}{' '}
              politique(s)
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
          display: 'flex',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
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
        <input
          type="text"
          required
          placeholder="Sous-arbre ex: /1/2/"
          value={subtreePath}
          onChange={(e) => setSubtreePath(e.target.value)}
        />
        <button type="submit">Créer un rôle restreint au sous-arbre</button>
      </form>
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
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">Tous statuts</option>
          <option value="SUCCESS">SUCCESS</option>
          <option value="DENIED">DENIED</option>
          <option value="FAILURE">FAILURE</option>
        </select>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--cms-color-border)' }}>
            <th>Date (UTC)</th>
            <th>Action</th>
            <th>Cible</th>
            <th>Statut</th>
            <th>IP</th>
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
