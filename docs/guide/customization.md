# Personnalisation & Paquets npm (`v1.0.0`)

**TheCmsProject** est distribué sous forme de **deux paquets npm indépendants** afin que vous puissiez installer séparément le backend et le frontend dans votre propre projet, puis personnaliser librement le design, les types de champs, les plugins et les routes BFF.

| Paquet npm                  | Rôle                                                                                                    | Dépendances isolées              |
| :-------------------------- | :------------------------------------------------------------------------------------------------------ | :------------------------------- |
| `@jlchassaing/cms-backend`  | Serveur Fastify 5, migrations PostgreSQL embarquées, Admin/Delivery API, Plugin SDK, 20 `FieldTypes`    | Aucune dépendance React/frontend |
| `@jlchassaing/cms-frontend` | Client HTTP Delivery/BFF (`createDeliveryClient`, `createWebBff`) et moteur de thèmes hiérarchiques SSR | Aucune dépendance Fastify/PG/S3  |

---

## 1. Installer les paquets npm dans votre projet

### Depuis GitHub Packages (registre officiel du projet)

Ajoutez un fichier `.npmrc` à la racine de votre projet :

```ini
@jlchassaing:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

Puis installez séparément le backend et/ou le frontend :

```bash
# Backend seul (API + SDK plugins)
pnpm add @jlchassaing/cms-backend

# Frontend seul (Client BFF + moteur de thèmes React)
pnpm add @jlchassaing/cms-frontend react react-dom
```

### Depuis les archives `.tgz` de la GitHub Release

Les archives `.tgz` + `SHA256SUMS.txt` sont publiées automatiquement sur chaque GitHub Release (`v*.*.*`). Pour les générer localement depuis le monorepo :

```bash
pnpm pkg:build
pnpm pkg:pack
# Génère :
# - jlchassaing-cms-backend-1.0.0.tgz
# - jlchassaing-cms-frontend-1.0.0.tgz
```

Puis installez-les dans votre projet externe :

```bash
pnpm add ./vendor/jlchassaing-cms-frontend-1.0.0.tgz react react-dom
pnpm add ./vendor/jlchassaing-cms-backend-1.0.0.tgz
```

---

## 2. Créer un design personnalisé (Thème enfant)

Le moteur de thèmes résout chaque slot/template en remontant la chaîne de thèmes définie sur le `Design` jusqu'au fallback garanti **`core.default`** (`CORE_DEFAULT_THEME_ID`). Vous ne surchargez que ce qui diffère.

### Clés de surcharge principales

| Clé de template              | Rôle                                                               |
| :--------------------------- | :----------------------------------------------------------------- |
| `layout.site.header`         | En-tête du site (logo, sélecteur de langue, actions)               |
| `ui.sitemap`                 | Menu de navigation principal basé sur le chemin de fer             |
| `ui.breadcrumb`              | Fil d'Ariane cliquable                                             |
| `content.full.<contentType>` | Vue page complète d'un type donné (ex. `content.full.article`)     |
| `content.full.default`       | Vue page complète par défaut pour tout type non surchargé          |
| `content.card.<contentType>` | Carte d'aperçu (fallback `content.card.default`)                   |
| `field.<fieldType>`          | Rendu personnalisé d'un type de champ (ex. `field.core.rich_text`) |

### Exemple complet d'un thème personnalisé

```tsx
import type { ReactElement } from 'react';
import {
  CORE_DEFAULT_THEME_ID,
  coreDefaultTheme,
  defineTheme,
  FieldRenderer,
  ThemeProvider,
  ThemeRegistry,
  type ContentTemplateProps,
} from '@jlchassaing/cms-frontend/themes';

function EditorialFullView({
  contentType,
  name,
  fieldDefinitions,
  fields,
}: ContentTemplateProps): ReactElement {
  return (
    <article className="atelier-article" data-cms-content-type={contentType}>
      <header className="atelier-hero">
        <span className="atelier-eyebrow">{contentType}</span>
        <h1>{name}</h1>
      </header>
      <div className="atelier-prose">
        {fieldDefinitions.map((def) => (
          <section key={def.identifier} data-cms-field={def.identifier}>
            <FieldRenderer contentType={contentType} field={def} value={fields[def.identifier]} />
          </section>
        ))}
      </div>
    </article>
  );
}

export const atelierTheme = defineTheme({
  id: 'atelier.lumiere',
  name: 'Atelier Lumière',
  version: '1.0.0',
  extends: CORE_DEFAULT_THEME_ID,
  tokens: {
    'color-primary': '#0f4c5c',
    'color-secondary': '#c97b36',
    'color-surface': '#ffffff',
    'color-background': '#faf8f5',
    'color-text': '#1c1917',
    'color-muted': '#57534e',
    'color-border': '#e7e2d9',
    'font-heading': 'Georgia, "Times New Roman", serif',
    'font-sans': 'system-ui, -apple-system, sans-serif',
    'radius-md': '0.75rem',
  },
  templates: {
    'content.full.default': EditorialFullView,
    'content.full.article': EditorialFullView,
  },
});

export function createDemoThemeRegistry(): ThemeRegistry {
  const registry = new ThemeRegistry();
  registry.register(coreDefaultTheme);
  registry.register(atelierTheme);
  return registry;
}
```

> **Sécurité des tokens CSS** : tous les `tokenOverrides` stockés en base et injectés par `<ThemeProvider>` sont validés contre les injections CSS (`url()`, `expression()`, `;`, `{`, `}`).

---

## 3. Consommer le CMS côté front via le Web BFF

Le module `@jlchassaing/cms-frontend/client` (pur TypeScript, sans React) agrège en un appel la résolution de page (ou preview signée) et l'arborescence de navigation :

```ts
import { createWebBff } from '@jlchassaing/cms-frontend/client';

const bff = createWebBff({
  baseUrl: process.env.CMS_API_URL ?? 'http://127.0.0.1:4000',
  defaultSite: process.env.CMS_SITE ?? 'default',
  defaultLang: 'fr-FR',
});

const vm = await bff.getPageViewModel({
  path: '/architecture',
  lang: 'fr-FR',
});

if (vm?.kind === 'redirect') {
  // Redirection HTTP 301/302 automatique (URL aliases historiques)
} else if (vm?.kind === 'page') {
  // Rendu SSR/React avec <ThemeProvider registry={registry} design={customDesign}>
}
```

---

## 4. Étendre le backend (`@jlchassaing/cms-backend`)

Vous pouvez ajouter des `FieldTypes`, des hooks métier et des routes Fastify sans forker le dépôt :

```ts
import { z } from 'zod';
import { createCmsServer, definePlugin } from '@jlchassaing/cms-backend';

const readingBadgePlugin = definePlugin({
  manifest: {
    id: 'atelier.reading-badge',
    name: 'Atelier Reading Badge',
    version: '1.0.0',
    cmsVersionRange: '>=1.0.0 <2.0.0',
    capabilities: ['field-type:register'],
  },
  setup(ctx) {
    ctx.registerFieldType({
      identifier: 'atelier.reading_badge',
      label: { 'fr-FR': 'Badge de lecture', 'en-US': 'Reading badge' },
      settingsSchema: z
        .object({ maxMinutes: z.number().int().min(1).max(120).default(30) })
        .strict(),
      createValueSchema: (s) => z.number().int().min(1).max(s.maxMinutes),
      sanitize: (v) => v,
      toSearchText: (v) => `${v} min`,
    });
  },
});

const cms = await createCmsServer({
  autoMigrate: true,
  plugins: [{ plugin: readingBadgePlugin }],
  extendDeliveryApp(deliveryApp) {
    deliveryApp.get('/atelier/health', async () => ({ theme: 'atelier.lumiere', ok: true }));
  },
});

await cms.start();
```

---

## 5. Sécurité & validation continue

- **Code & dépendances** : `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage`, `pnpm test:security`, `pnpm audit --audit-level=high`.
- **Images Docker** : `pnpm security:docker [api|admin|web]` lance localement **Hadolint + `docker build` + Trivy** (CVE `HIGH`/`CRITICAL` fixables + secrets dans les layers).
- **Exemple prêt à l'emploi** : consultez le projet démo autonome `theCmsProjectDemo` qui installe les deux paquets `.tgz` `v1.0.0` avec le thème personnalisé **`atelier.lumiere`** et le plugin backend **`atelier.reading-badge`**.
