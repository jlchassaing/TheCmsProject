import type { ComponentType } from 'react';
import type { DesignConfigDto } from '@cms/shared-types';
import { designTokenOverridesSchema } from '@cms/validation';

/** Identifiant canonique du thème universel toujours présent en fin de chaîne de fallback. */
export const CORE_DEFAULT_THEME_ID = 'core.default';

/** Types de vues standards pour le rendu d'un `Content`. */
export type ContentViewType = 'full' | 'card' | 'line' | 'embed' | 'preview';

/** Composant React générique enregistré dans un thème. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- les templates de thèmes reçoivent des props hétérogènes selon le slot
export type ThemeTemplateComponent<TProps = any> = ComponentType<TProps>;

/**
 * Définition complète d'un `Theme` modulaire enregistrable dans `@cms/theme-engine`.
 *
 * @security Les thèmes sont enregistrés statiquement par allowlist côté code/plugin
 *           (aucun téléversement de code exécutable depuis l'interface Admin).
 */
export interface CmsThemeDefinition {
  /** Identifiant unique namespacé (ex. `core.default`, `core.admin`, `acme.corporate`). */
  readonly id: string;
  /** Nom lisible du thème. */
  readonly name: string;
  /** Version SemVer du thème. */
  readonly version: string;
  /** Identifiant optionnel d'un thème parent dont celui-ci hérite directement. */
  readonly extends?: string;
  /** Design Tokens CSS définis ou surchargés par ce thème (clés allowlistées). */
  readonly tokens?: Readonly<Record<string, string>>;
  /**
   * Dictionnaire de templates React indexés par clé sémantique :
   * - `content.{viewType}.{contentType}` / `content.{viewType}.default`
   * - `field.{fieldType}.{contentType}.{fieldIdentifier}` / `field.{fieldType}.{contentType}` / `field.{fieldType}` / `field.default`
   * - `layout.{slot}` / `ui.{component}`
   */
  readonly templates: Readonly<Record<string, ThemeTemplateComponent>>;
}

/** Résultat d'une résolution hiérarchique de template. */
export interface ResolvedTemplate<TProps = Record<string, unknown>> {
  /** Composant React résolu. */
  readonly Component: ThemeTemplateComponent<TProps>;
  /** Identifiant du thème ayant fourni ce template. */
  readonly themeId: string;
  /** Clé exacte ayant matché. */
  readonly templateKey: string;
}

/**
 * Registre allowlisté des thèmes installés sur l'application (Front public ou Back-office).
 */
export class ThemeRegistry {
  private readonly themes = new Map<string, CmsThemeDefinition>();

  /**
   * Enregistre un thème dans l'allowlist.
   *
   * @param theme - Définition de thème conforme à `CmsThemeDefinition`.
   * @throws {Error} Si le thème est déjà enregistré ou contient des tokens CSS dangereux.
   */
  public register(theme: CmsThemeDefinition): void {
    if (this.themes.has(theme.id)) {
      throw new Error(`Thème déjà enregistré : "${theme.id}".`);
    }
    if (theme.tokens) {
      const check = designTokenOverridesSchema.safeParse(theme.tokens);
      if (!check.success) {
        throw new Error(
          `Tokens CSS invalides dans le thème "${theme.id}" : ${check.error.issues.map((i) => i.message).join('; ')}`,
        );
      }
    }
    this.themes.set(theme.id, theme);
  }

  /** Récupère un thème par identifiant. */
  public get(id: string): CmsThemeDefinition | undefined {
    return this.themes.get(id);
  }

  /** Liste les identifiants de tous les thèmes installés. */
  public listIds(): readonly string[] {
    return [...this.themes.keys()];
  }
}

/**
 * Moteur de résolution hiérarchique d'un `Design` (chaîne ordonnée de thèmes + Design Tokens).
 *
 * Garantit :
 * - Une résolution déterministe et mémoïsée du thème le plus prioritaire jusqu'à `core.default`.
 * - La détection stricte des cycles dans `extends`.
 * - La fusion en cascade des Design Tokens CSS validés anti-CSS Injection.
 */
export class ThemeResolver {
  /** Chaîne effective aplatie (priorité haute -> fallback garanti `core.default`). */
  public readonly themeChain: readonly CmsThemeDefinition[];
  /** Tokens CSS fusionnés du moins prioritaire (`core.default`) au plus prioritaire + `tokenOverrides`. */
  public readonly resolvedTokens: Readonly<Record<string, string>>;
  private readonly cache = new Map<string, ResolvedTemplate | null>();

  public constructor(registry: ThemeRegistry, design: DesignConfigDto) {
    this.themeChain = this.buildThemeChain(registry, design.themes);
    this.resolvedTokens = this.mergeTokens(this.themeChain, design.tokenOverrides);
  }

  /**
   * Résout la vue d'un `Content` selon la hiérarchie du `Design`.
   * Ordre de spécificité dans chaque thème :
   * 1. `content.{viewType}.{contentType}`
   * 2. `content.{viewType}.default`
   */
  public resolveContentTemplate(
    viewType: ContentViewType,
    contentType: string,
  ): ResolvedTemplate | null {
    return this.resolveCandidates([
      `content.${viewType}.${contentType}`,
      `content.${viewType}.default`,
    ]);
  }

  /**
   * Résout le template d'un champ (`Field`) selon la hiérarchie du `Design`.
   * Ordre de spécificité dans chaque thème :
   * 1. `field.{fieldType}.{contentType}.{fieldIdentifier}`
   * 2. `field.{fieldType}.{contentType}`
   * 3. `field.{fieldType}`
   * 4. `field.default`
   */
  public resolveFieldTemplate(
    fieldType: string,
    contentType: string,
    fieldIdentifier: string,
  ): ResolvedTemplate | null {
    return this.resolveCandidates([
      `field.${fieldType}.${contentType}.${fieldIdentifier}`,
      `field.${fieldType}.${contentType}`,
      `field.${fieldType}`,
      'field.default',
    ]);
  }

  /**
   * Résout un slot d'interface ou de layout (`layout.*`, `ui.*`).
   */
  public resolveSlotTemplate(slotKey: string): ResolvedTemplate | null {
    return this.resolveCandidates([slotKey]);
  }

  /**
   * Convertit les Design Tokens résolus en objet de variables CSS (`--cms-<token>`)
   * injectable de façon sûre sur le conteneur racine React (compatible CSP stricte).
   */
  public toCssVariables(): Readonly<Record<string, string>> {
    const vars: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.resolvedTokens)) {
      vars[`--cms-${key}`] = value;
    }
    return vars;
  }

  /**
   * Recherche le premier template correspondant parmi `candidateKeys` en parcourant
   * les thèmes du plus prioritaire au fallback `core.default`.
   */
  private resolveCandidates(candidateKeys: readonly string[]): ResolvedTemplate | null {
    const cacheKey = candidateKeys.join('|');
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey) ?? null;
    }

    for (const theme of this.themeChain) {
      for (const key of candidateKeys) {
        const Component = theme.templates[key];
        if (Component) {
          const resolved: ResolvedTemplate = {
            Component,
            themeId: theme.id,
            templateKey: key,
          };
          this.cache.set(cacheKey, resolved);
          return resolved;
        }
      }
    }

    this.cache.set(cacheKey, null);
    return null;
  }

  /**
   * Aplatit la liste ordonnée des thèmes du `Design` + leurs relations `extends`,
   * empêche tout cycle et garantit la présence de `core.default` en fin de chaîne.
   */
  private buildThemeChain(
    registry: ThemeRegistry,
    orderedThemeIds: readonly string[],
  ): readonly CmsThemeDefinition[] {
    const chain: CmsThemeDefinition[] = [];
    const seen = new Set<string>();

    const visit = (themeId: string, stack: Set<string>): void => {
      if (stack.has(themeId)) {
        throw new Error(`Cycle d'héritage de thème détecté autour de "${themeId}".`);
      }
      if (seen.has(themeId)) {
        return;
      }
      const theme = registry.get(themeId);
      if (!theme) {
        throw new Error(`Thème non enregistré dans l'allowlist : "${themeId}".`);
      }
      seen.add(themeId);
      chain.push(theme);

      if (theme.extends) {
        const nextStack = new Set(stack);
        nextStack.add(themeId);
        visit(theme.extends, nextStack);
      }
    };

    for (const id of orderedThemeIds) {
      visit(id, new Set<string>());
    }

    // INVARIANT : `core.default` est toujours garanti en bout de chaîne comme filet de sécurité
    if (!seen.has(CORE_DEFAULT_THEME_ID)) {
      const defaultTheme = registry.get(CORE_DEFAULT_THEME_ID);
      if (defaultTheme) {
        chain.push(defaultTheme);
      }
    }

    return chain;
  }

  /**
   * Fusionne les Design Tokens du moins prioritaire vers le plus prioritaire,
   * puis applique les `tokenOverrides` du `Design` après validation Zod stricte.
   */
  private mergeTokens(
    chain: readonly CmsThemeDefinition[],
    tokenOverrides: Readonly<Record<string, string>>,
  ): Readonly<Record<string, string>> {
    const overrideCheck = designTokenOverridesSchema.safeParse(tokenOverrides);
    if (!overrideCheck.success) {
      throw new Error(
        `Surcharges de Design Tokens rejetées (sécurité CSS) : ${overrideCheck.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const merged: Record<string, string> = {};
    // Parcours inverse : core.default en base, puis surcharges des thèmes les plus prioritaires
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const theme = chain[i];
      if (theme?.tokens) {
        Object.assign(merged, theme.tokens);
      }
    }
    Object.assign(merged, overrideCheck.data);
    return merged;
  }
}
