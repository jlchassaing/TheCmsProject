import type { CmsThemeDefinition } from '@cms/theme-engine';

export * from '@cms/theme-engine';
export { coreDefaultTheme } from '@cms/theme-default';
export { coreAdminTheme, type AdminShellSlotProps } from '@cms/theme-admin';

/** Helper typé pour déclarer un thème enfant étendant `core.default` ou `core.admin`. */
export function defineTheme(theme: CmsThemeDefinition): CmsThemeDefinition {
  return theme;
}
