import {
  Component,
  createContext,
  useContext,
  useMemo,
  type CSSProperties,
  type ErrorInfo,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { DesignConfigDto, FieldDefinitionDto } from '@cms/shared-types';
import { type ContentViewType, type ThemeRegistry, ThemeResolver } from './resolver.ts';

const ThemeContext = createContext<ThemeResolver | null>(null);

/** Propriétés du `<ThemeProvider>` racine. */
export interface ThemeProviderProps {
  /** Registre allowlisté des thèmes disponibles. */
  readonly registry: ThemeRegistry;
  /** Configuration du `Design` actif (chaîne hiérarchique + `tokenOverrides`). */
  readonly design: DesignConfigDto;
  /** Contenu de l'application (Back-office ou Front public). */
  readonly children: ReactNode;
}

/**
 * Fournit le `ThemeResolver` à tout l'arbre React et applique les variables CSS
 * `--cms-*` résolues sur le conteneur racine de façon compatible CSP stricte.
 */
export function ThemeProvider({ registry, design, children }: ThemeProviderProps): ReactElement {
  const resolver = useMemo(() => new ThemeResolver(registry, design), [registry, design]);
  const cssVars = useMemo(() => resolver.toCssVariables() as CSSProperties, [resolver]);

  return (
    <ThemeContext.Provider value={resolver}>
      <div data-cms-design={design.identifier} style={cssVars}>
        {children}
      </div>
    </ThemeContext.Provider>
  );
}

/**
 * Hook d'accès au `ThemeResolver` courant.
 *
 * @throws {Error} Si appelé en dehors d'un `<ThemeProvider>`.
 */
export function useThemeResolver(): ThemeResolver {
  const resolver = useContext(ThemeContext);
  if (!resolver) {
    throw new Error('useThemeResolver() doit être utilisé dans un <ThemeProvider>.');
  }
  return resolver;
}

/** Props du `<ThemeErrorBoundary>`. */
interface ThemeErrorBoundaryProps {
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

interface ThemeErrorBoundaryState {
  readonly hasError: boolean;
}

/**
 * Isole chaque template issu d'un thème personnalisé afin qu'une erreur d'exécution
 * ne plante jamais l'ensemble du site ou du Back-office.
 */
export class ThemeErrorBoundary extends Component<
  ThemeErrorBoundaryProps,
  ThemeErrorBoundaryState
> {
  public override state: ThemeErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ThemeErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Erreur capturée proprement sans fuite de stack trace vers le visiteur
  }

  public override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

/** Props standard passées à tout template de champ (`field.*`). */
export interface FieldTemplateProps {
  readonly contentType: string;
  readonly field: FieldDefinitionDto;
  readonly value: unknown;
}

/**
 * Rend un champ individuel en résolvant automatiquement son template selon la
 * hiérarchie du `Design` (`field.<type>.<ct>.<id>` -> ... -> `field.default`).
 */
export function FieldRenderer({
  contentType,
  field,
  value,
}: FieldTemplateProps): ReactElement | null {
  const resolver = useThemeResolver();
  const resolved = resolver.resolveFieldTemplate(field.fieldType, contentType, field.identifier);
  if (!resolved) {
    return null;
  }
  const Template = resolved.Component;
  return (
    <ThemeErrorBoundary fallback={<span>{String(value ?? '')}</span>}>
      <Template contentType={contentType} field={field} value={value} />
    </ThemeErrorBoundary>
  );
}

/** Props standard passées à tout template de vue de contenu (`content.*`). */
export interface ContentTemplateProps {
  readonly viewType: ContentViewType;
  readonly contentType: string;
  readonly name: string;
  readonly fieldDefinitions: readonly FieldDefinitionDto[];
  readonly fields: Readonly<Record<string, unknown>>;
}

/**
 * Rend un `Content` dans la vue demandée (`full`, `card`, `line`, `embed`, `preview`)
 * avec fallback garanti sur le template générique `content.{viewType}.default`.
 */
export function ContentRenderer(props: ContentTemplateProps): ReactElement | null {
  const resolver = useThemeResolver();
  const resolved = resolver.resolveContentTemplate(props.viewType, props.contentType);
  if (!resolved) {
    return null;
  }
  const Template = resolved.Component;
  return (
    <ThemeErrorBoundary fallback={<article>{props.name}</article>}>
      <Template {...props} />
    </ThemeErrorBoundary>
  );
}

/**
 * Rend un élément d'interface ou de layout enregistré sous `slotKey` (ex. `ui.breadcrumb`).
 */
export function SlotRenderer<TProps extends Record<string, unknown>>({
  slotKey,
  slotProps,
  fallback = null,
}: {
  readonly slotKey: string;
  readonly slotProps: TProps;
  readonly fallback?: ReactNode;
}): ReactElement | null {
  const resolver = useThemeResolver();
  const resolved = resolver.resolveSlotTemplate(slotKey);
  if (!resolved) {
    return fallback as ReactElement | null;
  }
  const Template = resolved.Component;
  return (
    <ThemeErrorBoundary fallback={fallback}>
      <Template {...slotProps} />
    </ThemeErrorBoundary>
  );
}
