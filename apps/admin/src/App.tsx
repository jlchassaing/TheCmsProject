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
import { createDefaultFieldTypeUiRegistry } from './plugin-registry/field-ui-registry';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 10_000,
    },
  },
});

/** Design système du Back-office (`core.admin` étendant `core.default`). */
const ADMIN_DESIGN: DesignConfigDto = {
  identifier: 'admin_design',
  target: 'admin',
  themes: ['core.admin', 'core.default'],
  tokenOverrides: {},
};

/** Vérifie si l'onglet actif correspond à l'une des trois zones d'arbre (`content`, `media`, `users`). */
function isTreeSection(nav: string): nav is TreeSectionKey {
  return nav === 'content' || nav === 'media' || nav === 'users';
}

/**
 * Shell connecté du Back-office : affiche par défaut la section `content` (`/1/4/`),
 * et bascule l'arbre latéral sur `media` (`/1/3/`) ou `users` (`/1/2/`) depuis le menu supérieur.
 */
function AuthenticatedAdminShell({
  user,
  onUpdateUser,
  onLogout,
}: {
  readonly user: AdminSessionUser;
  readonly onUpdateUser: (next: AdminSessionUser) => void;
  readonly onLogout: () => Promise<void>;
}): ReactElement {
  const [activeNav, setActiveNav] = useState<string>('content');
  const [activeTreeSection, setActiveTreeSection] = useState<TreeSectionKey>('content');
  const [selectedBySection, setSelectedBySection] = useState<
    Partial<Record<TreeSectionKey, LocationDto>>
  >({});

  const fieldUiRegistry = useMemo(() => createDefaultFieldTypeUiRegistry(), []);

  const sectionRootsQuery = useQuery({
    queryKey: ['section-roots'],
    queryFn: () => adminApi.getSectionRoots(),
  });

  const currentRoot = sectionRootsQuery.data?.[activeTreeSection] ?? null;
  const currentSelected = selectedBySection[activeTreeSection] ?? null;

  const handleNavigate = (navId: string): void => {
    setActiveNav(navId);
    if (isTreeSection(navId)) {
      setActiveTreeSection(navId);
    }
  };

  return (
    <SlotRenderer
      slotKey="layout.admin.shell"
      slotProps={{
        title: 'TheCmsProject Admin',
        userEmail: user.email,
        mfaEnabled: user.mfaEnabled,
        activeNav,
        onNavigate: handleNavigate,
        onLogout: () => void onLogout(),
        sidebar: (
          <LocationTreeSidebar
            sectionKey={activeTreeSection}
            rootLocation={currentRoot}
            loading={sectionRootsQuery.isLoading}
            selectedLocation={currentSelected}
            onSelectLocation={(loc) => {
              setSelectedBySection((prev) => ({ ...prev, [activeTreeSection]: loc }));
              setActiveNav(activeTreeSection);
            }}
          />
        ),
        children: isTreeSection(activeNav) ? (
          <LocationWorkspacePanel
            sectionKey={activeNav}
            rootLocation={currentRoot}
            selectedLocation={currentSelected}
            fieldUiRegistry={fieldUiRegistry}
          />
        ) : activeNav === 'sites' ? (
          <SitesAndDesignsPanel />
        ) : activeNav === 'content-types' ? (
          <ContentTypesPanel />
        ) : activeNav === 'rbac' ? (
          <RbacPanel />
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
  );
}

/**
 * Application racine du Back-office Admin (`@cms/admin`).
 */
export function App(): ReactElement {
  const [user, setUser] = useState<AdminSessionUser | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);

  const themeRegistry = useMemo(() => {
    const reg = new ThemeRegistry();
    reg.register(coreDefaultTheme);
    reg.register(coreAdminTheme);
    return reg;
  }, []);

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
    <QueryClientProvider client={queryClient}>
      <ThemeProvider registry={themeRegistry} design={ADMIN_DESIGN}>
        {bootstrapping ? (
          <div style={{ padding: '2rem', fontFamily: 'var(--cms-font-sans)' }}>
            Vérification de la session…
          </div>
        ) : !user ? (
          <LoginScreen onAuthenticated={setUser} />
        ) : (
          <AuthenticatedAdminShell user={user} onUpdateUser={setUser} onLogout={handleLogout} />
        )}
      </ThemeProvider>
    </QueryClientProvider>
  );
}
