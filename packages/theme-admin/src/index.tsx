import type { ReactElement, ReactNode } from 'react';
import { CORE_DEFAULT_THEME_ID, type CmsThemeDefinition } from '@cms/theme-engine';

/** Props du shell principal du Back-office (`layout.admin.shell`). */
export interface AdminShellSlotProps {
  readonly title: string;
  readonly userEmail: string;
  readonly mfaEnabled: boolean;
  readonly activeNav: string;
  readonly onNavigate: (section: string) => void;
  readonly onLogout: () => void;
  readonly sidebar?: ReactNode;
  readonly children: ReactNode;
}

/**
 * Template `layout.admin.shell` du thème Back-office `core.admin`.
 * Surchargeable par n'importe quel thème d'entreprise placé au-dessus dans `admin_design`.
 */
function AdminShellLayout({
  title,
  userEmail,
  mfaEnabled,
  activeNav,
  onNavigate,
  onLogout,
  sidebar,
  children,
}: AdminShellSlotProps): ReactElement {
  const navItems = [
    { id: 'content', label: 'Contenus' },
    { id: 'media', label: 'Médias' },
    { id: 'users', label: 'Utilisateurs' },
    { id: 'sites', label: 'Sites & Designs' },
    { id: 'content-types', label: 'Types de contenus' },
    { id: 'rbac', label: 'Rôles & Droits' },
    { id: 'audit', label: 'Journal d’audit' },
    { id: 'security', label: 'Sécurité / 2FA' },
  ];

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateRows: '56px 1fr',
        background: 'var(--cms-color-background)',
        color: 'var(--cms-color-text)',
        fontFamily: 'var(--cms-font-sans)',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 1.25rem',
          background: 'var(--cms-color-surface)',
          borderBottom: '1px solid var(--cms-color-border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.5rem' }}>
          <strong style={{ color: 'var(--cms-color-primary)', fontSize: '1.05rem' }}>
            {title}
          </strong>
          <nav aria-label="Navigation principale" style={{ display: 'flex', gap: '0.5rem' }}>
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                style={{
                  padding: '0.4rem 0.75rem',
                  borderRadius: 'var(--cms-radius-sm)',
                  border: '1px solid transparent',
                  cursor: 'pointer',
                  fontWeight: activeNav === item.id ? 600 : 400,
                  background: activeNav === item.id ? 'var(--cms-color-primary)' : 'transparent',
                  color: activeNav === item.id ? '#ffffff' : 'var(--cms-color-text)',
                }}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <div
          style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.875rem' }}
        >
          <span
            style={{
              padding: '0.2rem 0.5rem',
              borderRadius: 'var(--cms-radius-sm)',
              background: mfaEnabled ? '#dcfce7' : '#fef3c7',
              color: mfaEnabled ? '#166534' : '#92400e',
              fontSize: '0.75rem',
            }}
          >
            {mfaEnabled ? '2FA Active' : '2FA Inactive'}
          </span>
          <span>{userEmail}</span>
          <button
            type="button"
            onClick={onLogout}
            style={{
              padding: '0.35rem 0.75rem',
              borderRadius: 'var(--cms-radius-sm)',
              border: '1px solid var(--cms-color-border)',
              background: 'var(--cms-color-surface)',
              cursor: 'pointer',
            }}
          >
            Déconnexion
          </button>
        </div>
      </header>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: sidebar ? '300px 1fr' : '1fr',
          minHeight: 0,
        }}
      >
        {sidebar ? (
          <aside
            style={{
              background: 'var(--cms-color-surface)',
              borderRight: '1px solid var(--cms-color-border)',
              padding: '1rem',
              overflowY: 'auto',
            }}
          >
            {sidebar}
          </aside>
        ) : null}
        <main style={{ padding: '1.5rem', overflowY: 'auto' }}>{children}</main>
      </div>
    </div>
  );
}

/**
 * Thème Back-office **`core.admin`** étendant explicitement le thème universel `core.default`.
 *
 * Hérite automatiquement de tous les templates de champs et de contenus de `core.default`,
 * tout en spécialisant la palette et la mise en page du Back-office.
 */
export const coreAdminTheme: CmsThemeDefinition = {
  id: 'core.admin',
  name: 'Core Admin Theme',
  version: '0.1.0',
  extends: CORE_DEFAULT_THEME_ID,
  tokens: {
    'color-primary': '#4338ca',
    'color-background': '#f1f5f9',
    'color-surface': '#ffffff',
    'color-border': '#cbd5e1',
  },
  templates: {
    'layout.admin.shell': AdminShellLayout,
  },
};
