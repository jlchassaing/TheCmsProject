import { useState, type ReactElement, type ReactNode } from 'react';
import type { DesignConfigDto } from '@cms/shared-types';
import type { CmsThemeDefinition } from '@cms/theme-engine';
import { ADMIN_LOCALES, useAdminI18n, type AdminMessageKey } from '../i18n/admin-i18n';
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

const NAV_GROUPS: readonly {
  readonly labelKey: AdminMessageKey;
  readonly items: readonly {
    readonly id: string;
    readonly labelKey: AdminMessageKey;
    readonly icon: string;
  }[];
}[] = [
  {
    labelKey: 'nav.group.tree',
    items: [
      { id: 'content', labelKey: 'nav.content', icon: '📄' },
      { id: 'media', labelKey: 'nav.media', icon: '🖼' },
      { id: 'users', labelKey: 'nav.users', icon: '👥' },
    ],
  },
  {
    labelKey: 'nav.group.admin',
    items: [
      { id: 'sites', labelKey: 'nav.sites', icon: '🌐' },
      { id: 'content-types', labelKey: 'nav.contentTypes', icon: '🧩' },
      { id: 'rbac', labelKey: 'nav.rbac', icon: '🛡' },
      { id: 'audit', labelKey: 'nav.audit', icon: '📜' },
      { id: 'security', labelKey: 'nav.security', icon: '🔐' },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function readInitialNavCollapsed(): boolean {
  try {
    return window.localStorage.getItem('cms_ui_nav_collapsed') === 'true';
  } catch {
    return false;
  }
}

/**
 * Template `layout.admin.shell` du thème enfant **`core.admin-modern`** :
 * - Conforme **RGAA 4.1 Niveau AA (2 étoiles)** : liens d'évitement clavier, landmarks ARIA
 *   (`banner`, `navigation`, `complementary`, `main`, `contentinfo`), `aria-current="page"`,
 *   contrastes AA vérifiés en mode clair et en mode sombre, focus haute visibilité.
 * - Intègre le commutateur **Dark / Light Mode**, le sélecteur de langue **FR / EN** et un
 *   sélecteur rapide pour comparer `admin_modern_design` et `admin_design` (`core.admin` intact).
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
  const { locale, setLocale, t } = useAdminI18n();
  const [navCollapsed, setNavCollapsed] = useState<boolean>(readInitialNavCollapsed);
  const isDark = colorScheme === 'dark';
  const activeItem = ALL_NAV_ITEMS.find((item) => item.id === activeNav);
  const activeLabel = activeItem ? t(activeItem.labelKey) : t('nav.group.admin');

  const handleToggleNavCollapsed = (): void => {
    setNavCollapsed((prev) => {
      const next = !prev;
      try {
        // Préférence visuelle non sensible uniquement
        window.localStorage.setItem('cms_ui_nav_collapsed', String(next));
      } catch {
        // Ignorer si le stockage local est bloqué
      }
      return next;
    });
  };

  return (
    <div className="cms-admin-shell">
      {/* RGAA 12.7 : Liens d'évitement accessibles au clavier */}
      <nav aria-label="Accès rapide" className="cms-skip-links">
        <a href="#admin-main-content" className="cms-skip-link">
          {t('shell.skipMain')}
        </a>
        <a href="#admin-main-nav" className="cms-skip-link">
          {t('shell.skipNav')}
        </a>
        {sidebar ? (
          <a href="#admin-sidebar-tree" className="cms-skip-link">
            {t('shell.skipTree')}
          </a>
        ) : null}
      </nav>

      <header role="banner" className="cms-admin-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
          <span className="cms-admin-brand">
            <span aria-hidden="true">◆</span>
            <span>{title}</span>
          </span>
          <span className="cms-badge cms-badge-info">{activeLabel}</span>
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
          <select
            aria-label={t('shell.languageAria')}
            value={locale}
            onChange={(e) => setLocale(e.target.value as 'fr-FR' | 'en-US')}
            style={{ minHeight: '2.2rem', padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
          >
            {ADMIN_LOCALES.map((loc) => (
              <option key={loc.code} value={loc.code}>
                {loc.shortLabel} — {loc.label}
              </option>
            ))}
          </select>

          {onToggleColorScheme ? (
            <button
              type="button"
              aria-pressed={isDark}
              aria-label={isDark ? t('shell.toLightAria') : t('shell.toDarkAria')}
              onClick={onToggleColorScheme}
            >
              <span aria-hidden="true">{isDark ? '☀️' : '🌙'}</span>
              <span>{isDark ? t('shell.light') : t('shell.dark')}</span>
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
              <span className="cms-sr-label">{t('shell.themeLabel')}</span>
              <select
                aria-label={t('shell.themeAria')}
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
            <span>{mfaEnabled ? t('shell.mfaActive') : t('shell.mfaInactive')}</span>
          </span>

          <span style={{ fontWeight: 600 }}>{userEmail}</span>

          <button type="button" onClick={onLogout}>
            {t('shell.logout')}
          </button>
        </div>
      </header>

      <div
        className={[
          'cms-admin-body',
          !sidebar ? 'cms-admin-body--no-sidebar' : '',
          navCollapsed ? 'cms-admin-body--nav-collapsed' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <nav
          id="admin-main-nav"
          aria-label={t('shell.mainNavAria')}
          className={
            navCollapsed ? 'cms-admin-nav-rail cms-admin-nav-rail--collapsed' : 'cms-admin-nav-rail'
          }
        >
          <button
            type="button"
            className="cms-nav-btn cms-nav-collapse-btn"
            aria-expanded={!navCollapsed}
            aria-label={navCollapsed ? t('shell.expandNav') : t('shell.collapseNav')}
            title={navCollapsed ? t('shell.expandNav') : t('shell.collapseNav')}
            onClick={handleToggleNavCollapsed}
          >
            <svg
              className="cms-icon"
              width={16}
              height={16}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              {navCollapsed ? <path d="m9 18 6-6-6-6" /> : <path d="m15 18-6-6 6-6" />}
            </svg>
            {!navCollapsed ? <span>{t('shell.collapseNav')}</span> : null}
          </button>

          {NAV_GROUPS.map((group) => (
            <div key={group.labelKey} className="cms-nav-group">
              <div className="cms-nav-group-title">{t(group.labelKey)}</div>
              {navCollapsed ? <hr className="cms-nav-divider" aria-hidden="true" /> : null}
              <div className="cms-admin-nav">
                {group.items.map((item) => {
                  const isCurrent = activeNav === item.id;
                  const label = t(item.labelKey);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="cms-nav-btn"
                      aria-current={isCurrent ? 'page' : undefined}
                      aria-label={navCollapsed ? label : undefined}
                      title={navCollapsed ? label : undefined}
                      onClick={() => onNavigate(item.id)}
                    >
                      <span aria-hidden="true">{item.icon}</span>
                      <span className="cms-nav-label">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {sidebar ? (
          <aside
            id="admin-sidebar-tree"
            aria-label={t('shell.treeSidebarAria')}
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
          {t('shell.footerA11y')} <strong>{t('shell.footerA11yValue')}</strong>
        </span>
        <span>
          Design : <code>admin_modern_design</code> (
          <code>core.admin-modern → core.admin → core.default</code>) · {t('shell.footerMode')}{' '}
          <strong>{isDark ? t('shell.dark') : t('shell.light')}</strong>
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
