import { describe, expect, it } from 'vitest';
import {
  CORE_DEFAULT_THEME_ID,
  ThemeRegistry,
  ThemeResolver,
  type CmsThemeDefinition,
} from './resolver.ts';

const DummyDefaultContent = () => null;
const DummyArticleCard = () => null;
const DummyDefaultField = () => null;
const DummyTextField = () => null;
const DummyArticleTitleField = () => null;
const DummyAdminShell = () => null;

function createBaseRegistry(): ThemeRegistry {
  const registry = new ThemeRegistry();

  const defaultTheme: CmsThemeDefinition = {
    id: CORE_DEFAULT_THEME_ID,
    name: 'Core Default',
    version: '1.0.0',
    tokens: {
      'color-primary': '#1e40af',
      'color-background': '#ffffff',
      'radius-md': '0.5rem',
    },
    templates: {
      'content.full.default': DummyDefaultContent,
      'content.card.default': DummyDefaultContent,
      'field.default': DummyDefaultField,
      'field.core.text': DummyTextField,
    },
  };

  const corporateTheme: CmsThemeDefinition = {
    id: 'acme.corporate',
    name: 'Acme Corporate',
    version: '1.0.0',
    extends: CORE_DEFAULT_THEME_ID,
    tokens: {
      'color-primary': '#0f766e',
    },
    templates: {
      'content.card.article': DummyArticleCard,
      'field.core.text.article.title': DummyArticleTitleField,
    },
  };

  const adminTheme: CmsThemeDefinition = {
    id: 'core.admin',
    name: 'Core Admin',
    version: '1.0.0',
    extends: CORE_DEFAULT_THEME_ID,
    tokens: {
      'color-primary': '#4338ca',
    },
    templates: {
      'layout.admin.shell': DummyAdminShell,
    },
  };

  registry.register(defaultTheme);
  registry.register(corporateTheme);
  registry.register(adminTheme);
  return registry;
}

describe('SECURITY & Hierarchy — @cms/theme-engine', () => {
  it('resolves templates hierarchically with guaranteed fallback to core.default', () => {
    const registry = createBaseRegistry();
    const resolver = new ThemeResolver(registry, {
      identifier: 'corporate_design',
      target: 'site',
      themes: ['acme.corporate', 'core.default'],
      tokenOverrides: { 'radius-md': '0.75rem' },
    });

    // Surcharge spécifique trouvée dans acme.corporate
    const cardArticle = resolver.resolveContentTemplate('card', 'article');
    expect(cardArticle?.themeId).toBe('acme.corporate');
    expect(cardArticle?.Component).toBe(DummyArticleCard);

    // Nouveau ContentType dynamique sans template spécifique -> fallback sur core.default
    const fullEvent = resolver.resolveContentTemplate('full', 'custom_event');
    expect(fullEvent?.themeId).toBe('core.default');
    expect(fullEvent?.templateKey).toBe('content.full.default');

    // Spécificité champ : field.core.text.article.title gagne sur field.core.text
    const articleTitle = resolver.resolveFieldTemplate('core.text', 'article', 'title');
    expect(articleTitle?.themeId).toBe('acme.corporate');
    expect(articleTitle?.Component).toBe(DummyArticleTitleField);

    // Autre champ texte -> fallback sur field.core.text de core.default
    const pageSubtitle = resolver.resolveFieldTemplate('core.text', 'page', 'subtitle');
    expect(pageSubtitle?.themeId).toBe('core.default');
    expect(pageSubtitle?.Component).toBe(DummyTextField);

    // Fusion en cascade des Design Tokens + tokenOverrides
    expect(resolver.resolvedTokens['color-primary']).toBe('#0f766e');
    expect(resolver.resolvedTokens['color-background']).toBe('#ffffff');
    expect(resolver.resolvedTokens['radius-md']).toBe('0.75rem');
    expect(resolver.toCssVariables()['--cms-color-primary']).toBe('#0f766e');
  });

  it('allows core.admin to extend core.default seamlessly', () => {
    const registry = createBaseRegistry();
    const resolver = new ThemeResolver(registry, {
      identifier: 'admin_design',
      target: 'admin',
      themes: ['core.admin'],
      tokenOverrides: {},
    });

    expect(resolver.themeChain.map((t) => t.id)).toEqual(['core.admin', 'core.default']);
    expect(resolver.resolveSlotTemplate('layout.admin.shell')?.themeId).toBe('core.admin');
    expect(resolver.resolveFieldTemplate('core.text', 'folder', 'name')?.themeId).toBe(
      'core.default',
    );
  });

  it('rejects unknown themes (allowlist), extends cycles, and CSS injection tokens', () => {
    const registry = createBaseRegistry();

    // Thème hors allowlist refusé
    expect(
      () =>
        new ThemeResolver(registry, {
          identifier: 'evil',
          target: 'site',
          themes: ['evil.unregistered'],
          tokenOverrides: {},
        }),
    ).toThrow(/non enregistré/);

    // Injection CSS dans tokenOverrides refusée
    expect(
      () =>
        new ThemeResolver(registry, {
          identifier: 'evil_css',
          target: 'site',
          themes: ['core.default'],
          tokenOverrides: { 'color-primary': '#fff; background: url(https://evil.test)' },
        }),
    ).toThrow(/CSS/);

    // Détection de cycle dans extends
    const cyclicRegistry = new ThemeRegistry();
    cyclicRegistry.register({
      id: 'a.one',
      name: 'A',
      version: '1.0.0',
      extends: 'b.two',
      templates: {},
    });
    cyclicRegistry.register({
      id: 'b.two',
      name: 'B',
      version: '1.0.0',
      extends: 'a.one',
      templates: {},
    });
    expect(
      () =>
        new ThemeResolver(cyclicRegistry, {
          identifier: 'loop',
          target: 'site',
          themes: ['a.one'],
          tokenOverrides: {},
        }),
    ).toThrow(/Cycle/);
  });
});
