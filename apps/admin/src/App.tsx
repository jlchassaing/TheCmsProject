import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { DesignConfigDto, LocationDto } from '@cms/shared-types';
import { coreAdminTheme } from '@cms/theme-admin';
import { coreDefaultTheme } from '@cms/theme-default';
import { SlotRenderer, ThemeProvider, ThemeRegistry } from '@cms/theme-engine';
import { adminApi, type AdminSessionUser } from './api/client';
import { LoginScreen, MfaSecurityPanel } from './features/auth/AuthScreens';
import { ContentTypesPanel } from './features/content-types/ContentTypesPanel';
import { AuditLogsPanel, RbacPanel } from './features/rbac/RbacAndAuditPanels';
import { LocationTreeSidebar, LocationWorkspacePanel } from './features/tree/LocationTreePanel';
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

/**
 * Application racine du Back-office Admin (`@cms/admin`, jalon M2).
 *
 * Utilise `@cms/theme-engine` (`core.admin` -> `core.default`) pour l'ensemble de son
 * shell et de ses aperçus de contenus, et `@cms/richtext-ckeditor/react` pour les champs riches.
 */
export function App(): ReactElement {
  const [user, setUser] = useState<AdminSessionUser | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [activeNav, setActiveNav] = useState('tree');
  const [selectedLocation, setSelectedLocation] = useState<LocationDto | null>(null);

  const themeRegistry = useMemo(() => {
    const reg = new ThemeRegistry();
    reg.register(coreDefaultTheme);
    reg.register(coreAdminTheme);
    return reg;
  }, []);

  const fieldUiRegistry = useMemo(() => createDefaultFieldTypeUiRegistry(), []);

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
          <SlotRenderer
            slotKey="layout.admin.shell"
            slotProps={{
              title: 'TheCmsProject Admin',
              userEmail: user.email,
              mfaEnabled: user.mfaEnabled,
              activeNav,
              onNavigate: setActiveNav,
              onLogout: () => void handleLogout(),
              sidebar: (
                <LocationTreeSidebar
                  selectedLocation={selectedLocation}
                  onSelectLocation={(loc) => {
                    setSelectedLocation(loc);
                    setActiveNav('tree');
                  }}
                />
              ),
              children:
                activeNav === 'tree' ? (
                  <LocationWorkspacePanel
                    selectedLocation={selectedLocation}
                    fieldUiRegistry={fieldUiRegistry}
                  />
                ) : activeNav === 'content-types' ? (
                  <ContentTypesPanel />
                ) : activeNav === 'rbac' ? (
                  <RbacPanel />
                ) : activeNav === 'audit' ? (
                  <AuditLogsPanel />
                ) : (
                  <MfaSecurityPanel
                    mfaEnabled={user.mfaEnabled}
                    onMfaActivated={() =>
                      setUser((prev) => (prev ? { ...prev, mfaEnabled: true } : null))
                    }
                  />
                ),
            }}
          />
        )}
      </ThemeProvider>
    </QueryClientProvider>
  );
}
