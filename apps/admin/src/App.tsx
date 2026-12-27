import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { DesignConfigDto, LocationDto } from '@cms/shared-types';
import { coreAdminTheme } from '@cms/theme-admin';
import { coreDefaultTheme } from '@cms/theme-default';
import { SlotRenderer, ThemeProvider, ThemeRegistry } from '@cms/theme-engine';
import { adminApi, type AdminSessionUser } from './api/client';
import { LoginScreen, MfaSecurityPanel } from './features/auth/AuthScreens';
import { ContentTypesPanel } from './features/content-types/ContentTypesPanel';
import { AuditLogsPanel, RbacPanel } from './features/rbac/RbacAndAuditPanels';
import { SitesAndDesignsPanel } from './features/sites/SitesAndDesignsPanel';
import {
  LocationTreeSidebar,
  LocationWorkspacePanel,
  type TreeSectionKey,
} from './features/tree/LocationTreePanel';
import { AdminI18nProvider, useAdminI18n, type AdminMessageKey } from './i18n/admin-i18n';
import { createDefaultFieldTypeUiRegistry } from './plugin-registry/field-ui-registry';
import {
  ADMIN_MODERN_DESIGN,
  coreAdminModernTheme,
  type AdminColorScheme,
} from './themes/modern-admin-theme';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 10_000,
    },
  },
});

/** Design système historique par défaut (`core.admin` étendant `core.default` — préservé intact). */
const ADMIN_DEFAULT_DESIGN: DesignConfigDto = {
  identifier: 'admin_design',
  target: 'admin',
  themes: ['core.admin', 'core.default'],
  tokenOverrides: {},
};

const NAV_TITLE_KEYS: Readonly<Record<string, AdminMessageKey>> = {
  content: 'nav.content',
  media: 'nav.media',
  users: 'nav.users',
  sites: 'nav.sites',
  'content-types': 'nav.contentTypes',
  rbac: 'nav.rbac',
  audit: 'nav.audit',
  security: 'nav.security',
};

/** Vérifie si l'onglet actif correspond à l'une des trois zones d'arbre (`content`, `media`, `users`). */
function isTreeSection(nav: string): nav is TreeSectionKey {
  return nav === 'content' || nav === 'media' || nav === 'users';
}

function readInitialColorScheme(): AdminColorScheme {
  try {
    const saved = window.localStorage.getItem('cms_ui_color_scheme');
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Stockage indisponible -> mode clair par défaut
  }
  return 'light';
}

function readInitialAdminDesign(): 'admin_modern_design' | 'admin_design' {
  try {
    const saved = window.localStorage.getItem('cms_ui_admin_design');
    if (saved === 'admin_design' || saved === 'admin_modern_design') {
      return saved;
    }
  } catch {
    // Stockage indisponible -> design moderne par défaut
  }
  return 'admin_modern_design';
}

/**
 * Shell connecté du Back-office : affiche par défaut la section `content` (`/1/4/`),
 * et bascule l'arbre latéral sur `media` (`/1/3/`) ou `users` (`/1/2/`) depuis le menu supérieur.
 */
function AuthenticatedAdminShell({
  user,
  colorScheme,
  onToggleColorScheme,
  adminDesignId,
  onSwitchAdminDesign,
  onUpdateUser,
  onLogout,
}: {
  readonly user: AdminSessionUser;
  readonly colorScheme: AdminColorScheme;
  readonly onToggleColorScheme: () => void;
  readonly adminDesignId: 'admin_modern_design' | 'admin_design';
  readonly onSwitchAdminDesign: (next: 'admin_modern_design' | 'admin_design') => void;
  readonly onUpdateUser: (next: AdminSessionUser) => void;
  readonly onLogout: () => Promise<void>;
}): ReactElement {
  const [activeNav, setActiveNav] = useState<string>('content');
  const [activeTreeSection, setActiveTreeSection] = useState<TreeSectionKey>('content');
  const [selectedBySection, setSelectedBySection] = useState<
    Partial<Record<TreeSectionKey, LocationDto>>
  >({});

  const { t } = useAdminI18n();
  const fieldUiRegistry = useMemo(() => createDefaultFieldTypeUiRegistry(), []);

  // RGAA 8.6 : titre de page pertinent reflétant dynamiquement la rubrique active
  useEffect(() => {
    const key = NAV_TITLE_KEYS[activeNav] ?? 'nav.group.admin';
    document.title = `${t(key)} — ${t('app.titleSuffix')}`;
  }, [activeNav, t]);

  const bffShellQuery = useQuery({
    queryKey: ['bff-shell'],
    queryFn: () => adminApi.getBffShell(),
  });

  const currentRoot = bffShellQuery.data?.sectionRoots[activeTreeSection] ?? null;
  const currentSelected = selectedBySection[activeTreeSection] ?? null;

  const handleNavigate = (navId: string): void => {
    setActiveNav(navId);
    if (isTreeSection(navId)) {
      setActiveTreeSection(navId);
    }
  };

  return (
    <>
      {adminDesignId === 'admin_design' ? (
        <div
          style={{
            padding: '0.45rem 1.25rem',
            background: '#1e1b4b',
            color: '#ffffff',
            fontSize: '0.82rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>
            Thème actif : <strong>Core Admin (défaut intact)</strong> —{' '}
            <code>core.admin → core.default</code>
          </span>
          <button
            type="button"
            onClick={() => onSwitchAdminDesign('admin_modern_design')}
            style={{
              padding: '0.25rem 0.65rem',
              borderRadius: '0.25rem',
              border: '1px solid #ffffff',
              background: '#ffffff',
              color: '#1e1b4b',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Revenir au thème Admin Moderne (RGAA AA + Dark Mode)
          </button>
        </div>
      ) : null}

      <SlotRenderer
        slotKey="layout.admin.shell"
        slotProps={{
          title: 'TheCmsProject Admin',
          userEmail: user.email,
          mfaEnabled: user.mfaEnabled,
          activeNav,
          onNavigate: handleNavigate,
          onLogout: () => void onLogout(),
          colorScheme,
          onToggleColorScheme,
          adminDesignId,
          onSwitchAdminDesign,
          sidebar: isTreeSection(activeNav) ? (
            <LocationTreeSidebar
              sectionKey={activeTreeSection}
              rootLocation={currentRoot}
              loading={bffShellQuery.isLoading}
              selectedLocation={currentSelected}
              onSelectLocation={(loc) => {
                setSelectedBySection((prev) => ({ ...prev, [activeTreeSection]: loc }));
                setActiveNav(activeTreeSection);
              }}
            />
          ) : activeNav === 'rbac' ? (
            <LocationTreeSidebar
              sectionKey="users"
              rootLocation={bffShellQuery.data?.sectionRoots.users ?? null}
              loading={bffShellQuery.isLoading}
              selectedLocation={selectedBySection.users ?? null}
              onSelectLocation={(loc) => {
                setSelectedBySection((prev) => ({ ...prev, users: loc }));
              }}
            />
          ) : null,
          children: isTreeSection(activeNav) ? (
            <LocationWorkspacePanel
              sectionKey={activeNav}
              rootLocation={currentRoot}
              selectedLocation={currentSelected}
              contentTypes={bffShellQuery.data?.contentTypes ?? []}
              sections={bffShellQuery.data?.sections ?? []}
              onSelectLocation={(loc) => {
                setSelectedBySection((prev) => ({ ...prev, [activeNav]: loc }));
              }}
              fieldUiRegistry={fieldUiRegistry}
            />
          ) : activeNav === 'sites' ? (
            <SitesAndDesignsPanel />
          ) : activeNav === 'content-types' ? (
            <ContentTypesPanel />
          ) : activeNav === 'rbac' ? (
            <RbacPanel selectedLocation={selectedBySection.users ?? null} />
          ) : activeNav === 'audit' ? (
            <AuditLogsPanel />
          ) : (
            <MfaSecurityPanel
              mfaEnabled={user.mfaEnabled}
              onMfaActivated={() => onUpdateUser({ ...user, mfaEnabled: true })}
            />
          ),
        }}
      />
    </>
  );
}

/**
 * Application racine du Back-office Admin (`@cms/admin`).
 */
export function App(): ReactElement {
  const [user, setUser] = useState<AdminSessionUser | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [colorScheme, setColorScheme] = useState<AdminColorScheme>(readInitialColorScheme);
  const [adminDesignId, setAdminDesignId] = useState<'admin_modern_design' | 'admin_design'>(
    readInitialAdminDesign,
  );

  const themeRegistry = useMemo(() => {
    const reg = new ThemeRegistry();
    reg.register(coreDefaultTheme);
    reg.register(coreAdminTheme);
    reg.register(coreAdminModernTheme);
    return reg;
  }, []);

  const activeDesign =
    adminDesignId === 'admin_design' ? ADMIN_DEFAULT_DESIGN : ADMIN_MODERN_DESIGN;

  const handleToggleColorScheme = (): void => {
    setColorScheme((prev) => {
      const next: AdminColorScheme = prev === 'dark' ? 'light' : 'dark';
      try {
        // Préférence visuelle non sensible uniquement (jamais de token/secret en localStorage)
        window.localStorage.setItem('cms_ui_color_scheme', next);
      } catch {
        // Ignorer si le stockage local est bloqué
      }
      return next;
    });
  };

  const handleSwitchAdminDesign = (next: 'admin_modern_design' | 'admin_design'): void => {
    setAdminDesignId(next);
    try {
      window.localStorage.setItem('cms_ui_admin_design', next);
    } catch {
      // Ignorer si le stockage local est bloqué
    }
  };

  useEffect(() => {
    if (!user && !bootstrapping) {
      document.title = 'Connexion — Back-office TheCmsProject';
    }
  }, [user, bootstrapping]);

  useEffect(() => {
    let active = true;
    adminApi
      .refreshSession()
      .then((restored) => {
        if (active && restored) {
          setUser(restored);
        }
      })
      .finally(() => {
        if (active) setBootstrapping(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async (): Promise<void> => {
    await adminApi.logout();
    setUser(null);
    queryClient.clear();
  };

  return (
    <AdminI18nProvider>
      <QueryClientProvider client={queryClient}>
        <div data-cms-color-scheme={colorScheme}>
          <ThemeProvider registry={themeRegistry} design={activeDesign}>
            {bootstrapping ? (
              <main
                role="status"
                aria-live="polite"
                style={{
                  minHeight: '100vh',
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--cms-color-background)',
                  color: 'var(--cms-color-text)',
                  fontFamily: 'var(--cms-font-sans)',
                }}
              >
                Vérification de la session…
              </main>
            ) : !user ? (
              <LoginScreen
                colorScheme={colorScheme}
                onToggleColorScheme={handleToggleColorScheme}
                onAuthenticated={setUser}
              />
            ) : (
              <AuthenticatedAdminShell
                user={user}
                colorScheme={colorScheme}
                onToggleColorScheme={handleToggleColorScheme}
                adminDesignId={adminDesignId}
                onSwitchAdminDesign={handleSwitchAdminDesign}
                onUpdateUser={setUser}
                onLogout={handleLogout}
              />
            )}
          </ThemeProvider>
        </div>
      </QueryClientProvider>
    </AdminI18nProvider>
  );
}
