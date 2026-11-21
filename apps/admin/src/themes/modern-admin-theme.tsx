import type { ReactElement, ReactNode } from 'react';
import type { DesignConfigDto } from '@cms/shared-types';
import type { CmsThemeDefinition } from '@cms/theme-engine';
import './modern-admin.css';

/** Identifiant du thème enfant Admin moderne & RGAA AA. */
export const CORE_ADMIN_MODERN_THEME_ID = 'core.admin-modern';

/** Schéma de couleur de l'interface Admin (`light` ou `dark`). */
export type AdminColorScheme = 'light' | 'dark';

/** Design Admin moderne empilant 3 niveaux : `core.admin-modern` -> `core.admin` -> `core.default`. */
export const ADMIN_MODERN_DESIGN: DesignConfigDto = {
  identifier: 'admin_modern_design',
  target: 'admin',
  themes: [CORE_ADMIN_MODERN_THEME_ID, 'core.admin', 'core.default'],
  tokenOverrides: {},
};

/** Props étendues du shell Admin moderne (compatibles avec `AdminShellSlotProps` de `core.admin`). */
export interface ModernAdminShellProps {
  readonly title: string;
  readonly userEmail: string;
  readonly mfaEnabled: boolean;
  readonly activeNav: string;
  readonly onNavigate: (section: string) => void;
  readonly onLogout: () => void;
  readonly sidebar?: ReactNode;
  readonly children: ReactNode;
  readonly colorScheme?: AdminColorScheme;
  readonly onToggleColorScheme?: () => void;
  readonly adminDesignId?: 'admin_modern_design' | 'admin_design';
  readonly onSwitchAdminDesign?: (next: 'admin_modern_design' | 'admin_design') => void;
}

const NAV_ITEMS = [
  { id: 'content', label: 'Contenus' },
  { id: 'media', label: 'Médias' },
  { id: 'users', label: 'Utilisateurs' },
  { id: 'sites', label: 'Sites & Designs' },
  { id: 'content-types', label: 'Types de contenus' },
  { id: 'rbac', label: 'Rôles & Droits' },
  { id: 'audit', label: 'Journal d’audit' },
  { id: 'security', label: 'Sécurité / 2FA' },
] as const;

/**
 * Template `layout.admin.shell` du thème enfant **`core.admin-modern`** :
 * - Conforme **RGAA 4.1 Niveau AA (2 étoiles)** : liens d'évitement clavier, landmarks ARIA
 *   (`banner`, `navigation`, `complementary`, `main`, `contentinfo`), `aria-current="page"`,
 *   contrastes AA vérifiés en mode clair et en mode sombre, focus haute visibilité.
 * - Intègre le commutateur **Dark / Light Mode** et un sélecteur rapide pour comparer
 *   `admin_modern_design` et `admin_design` (`core.admin` intact).
 */
function ModernAdminShellLayout({
  title,
  userEmail,
  mfaEnabled,
  activeNav,
  onNavigate,
  onLogout,
  sidebar,
  children,
  colorScheme = 'light',
  onToggleColorScheme,
  adminDesignId = 'admin_modern_design',
  onSwitchAdminDesign,
}: ModernAdminShellProps): ReactElement {
  const isDark = colorScheme === 'dark';

  return (
    <div className="cms-admin-shell">
      {/* RGAA 12.7 : Liens d'évitement accessibles au clavier */}
      <nav aria-label="Accès rapide" className="cms-skip-links">
        <a href="#admin-main-content" className="cms-skip-link">
          Aller au contenu principal
        </a>
        {sidebar ? (
          <a href="#admin-sidebar-tree" className="cms-skip-link">
            Aller à l&apos;arborescence
          </a>
        ) : null}
        <a href="#admin-main-nav" className="cms-skip-link">
          Aller à la navigation principale
        </a>
      </nav>

      <header role="banner" className="cms-admin-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
          <span className="cms-admin-brand">
            <span aria-hidden="true">◆</span>
            <span>{title}</span>
          </span>

          <nav id="admin-main-nav" aria-label="Navigation principale" className="cms-admin-nav">
            {NAV_ITEMS.map((item) => {
              const isCurrent = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="cms-nav-btn"
                  aria-current={isCurrent ? 'page' : undefined}
                  onClick={() => onNavigate(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.55rem',
            flexWrap: 'wrap',
            fontSize: '0.85rem',
          }}
        >
          {onToggleColorScheme ? (
            <button
              type="button"
              aria-pressed={isDark}
              aria-label={
                isDark
                  ? 'Activer le mode clair (actuellement mode sombre)'
                  : 'Activer le mode sombre (actuellement mode clair)'
              }
              onClick={onToggleColorScheme}
            >
              <span aria-hidden="true">{isDark ? '☀️' : '🌙'}</span>
              <span>{isDark ? 'Clair' : 'Sombre'}</span>
            </button>
          ) : null}

          {onSwitchAdminDesign ? (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontSize: '0.8rem',
              }}
            >
              <span className="cms-sr-label">Thème :</span>
              <select
                aria-label="Sélectionner le Design du Back-office"
                value={adminDesignId}
                onChange={(e) =>
                  onSwitchAdminDesign(e.target.value as 'admin_modern_design' | 'admin_design')
                }
                style={{ minHeight: '2.2rem', padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
              >
                <option value="admin_modern_design">Admin Moderne (RGAA AA)</option>
                <option value="admin_design">Core Admin (Défaut)</option>
              </select>
            </label>
          ) : null}

          <span className={`cms-badge ${mfaEnabled ? 'cms-badge-ok' : 'cms-badge-warn'}`}>
            <span aria-hidden="true">{mfaEnabled ? '✓' : '⚠'}</span>
            <span>{mfaEnabled ? '2FA active' : '2FA inactive'}</span>
          </span>

          <span style={{ fontWeight: 600 }}>{userEmail}</span>

          <button type="button" onClick={onLogout}>
            Déconnexion
          </button>
        </div>
      </header>

      <div className={sidebar ? 'cms-admin-body' : 'cms-admin-body cms-admin-body--no-sidebar'}>
        {sidebar ? (
          <aside
            id="admin-sidebar-tree"
            aria-label="Arborescence des contenus"
            className="cms-admin-sidebar"
          >
            {sidebar}
          </aside>
        ) : null}

        <main id="admin-main-content" tabIndex={-1} className="cms-admin-main">
          {children}
        </main>
      </div>

      <footer role="contentinfo" className="cms-admin-footer">
        <span>
          Accessibilité : <strong>RGAA 4.1 Niveau AA (2 étoiles)</strong> · Navigation clavier &amp;
          contrastes vérifiés
        </span>
        <span>
          Design actif : <code>admin_modern_design</code> (
          <code>core.admin-modern → core.admin → core.default</code>) · Mode :{' '}
          <strong>{isDark ? 'Sombre' : 'Clair'}</strong>
        </span>
      </footer>
    </div>
  );
}

/**
 * Thème enfant **`core.admin-modern`** étendant explicitement `core.admin` (qui étend `core.default`).
 *
 * Ne modifie aucun fichier de `core.admin` ni `core.default` : illustre l'héritage hiérarchique
 * à 3 niveaux tout en apportant un design modernisé, le Dark Mode et la conformité RGAA AA.
 */
export const coreAdminModernTheme: CmsThemeDefinition = {
  id: CORE_ADMIN_MODERN_THEME_ID,
  name: 'Core Admin Modern Theme (RGAA AA + Dark Mode)',
  version: '0.1.0',
  extends: 'core.admin',
  tokens: {
    'color-primary': '#3730a3',
    'color-background': '#f1f5f9',
    'color-surface': '#ffffff',
    'color-text': '#0f172a',
    'color-muted': '#475569',
    'color-border': '#94a3b8',
    'radius-sm': '0.45rem',
    'radius-md': '0.7rem',
    'radius-lg': '0.9rem',
  },
  templates: {
    'layout.admin.shell': ModernAdminShellLayout,
  },
};
