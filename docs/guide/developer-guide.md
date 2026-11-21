# Guide Développeur : Plugins, Thèmes & Delivery API

Ce guide présente comment étendre **TheCmsProject** proprement en TypeScript strict sans modifier le noyau.

---

## 1. Créer un plugin avec `@cms/plugin-sdk`

Tout plugin déclare un **manifeste** avec ses **capacités explicites** (principe du moindre privilège : toute tentative d'enregistrement hors capacité déclarée lève une `PluginCapabilityError`).

```ts
import { z } from 'zod';
import type { CmsPlugin } from '@cms/plugin-sdk';

export const myPlugin: CmsPlugin = {
  manifest: {
    id: 'acme.reading-time',
    name: 'Reading Time Estimator',
    version: '1.0.0',
    cmsVersionRange: '>=0.1.0 <1.0.0',
    capabilities: ['hook:content:beforePublish'],
  },
  setup(ctx) {
    ctx.registerHook('content:beforePublish', (event) => {
      if (event.fields && typeof event.fields.body === 'string') {
        const words = event.fields.body
          .replace(/<[^>]*>/g, ' ')
          .trim()
          .split(/\s+/).length;
        event.fields.reading_minutes = Math.max(1, Math.ceil(words / 200));
      }
    });
  },
};
```

Deux plugins de référence complets sont livrés dans `plugins/` :

- **`@cms/plugin-seo-meta`** (`plugins/seo-meta`) : enregistre le `FieldType` `seo.meta_tags` avec assainissement XSS + hook `content:beforePublish`.
- **`@cms/plugin-webhook-revalidator`** (`plugins/webhook-revalidator`) : déclenche la revalidation ISR Next.js signée **HMAC-SHA256** horodatée avec protection **anti-SSRF** stricte (`isSafeWebhookUrl`).

---

## 2. Créer un thème enfant et un Design hiérarchique

Le moteur **`@cms/theme-engine`** résout les templates du thème le plus prioritaire jusqu'au fallback garanti **`core.default`**.

### Exemple : créer un thème Front enfant de `core.default`

```tsx
import { CORE_DEFAULT_THEME_ID, type CmsThemeDefinition } from '@cms/theme-engine';

export const brandTheme: CmsThemeDefinition = {
  id: 'acme.brand',
  name: 'Acme Brand Theme',
  version: '1.0.0',
  extends: CORE_DEFAULT_THEME_ID,
  tokens: {
    'color-primary': '#0f766e',
    'radius-md': '0.75rem',
  },
  templates: {
    // Surcharge uniquement l'en-tête et la vue full des articles ;
    // tout le reste hérite automatiquement de core.default !
    'layout.site.header': MyCustomHeader,
    'content.full.article': MyCustomArticleView,
  },
};
```

1. Enregistrez `brandTheme` dans le `ThemeRegistry` de `apps/web/src/components/SitePageRenderer.tsx`.
2. Dans **Admin → Sites & Designs**, créez un Design avec la chaîne `acme.brand, core.default` et associez-le à votre site.

### Exemple : thème Back-office enfant

L'application Admin utilise la même mécanique avec une pile à **3 niveaux** :
`core.admin-modern` → `core.admin` → `core.default` (voir `apps/admin/src/themes/modern-admin-theme.tsx`).

---

## 3. Consommer la Public Delivery API

La Delivery API (`/api/v1/delivery/*`) est **strictement en lecture seule** (`GET`/`HEAD` ; toute autre méthode retourne `405 application/problem+json`).

| Endpoint                                                     | Description                                                     | Cache                 |
| :----------------------------------------------------------- | :-------------------------------------------------------------- | :-------------------- |
| `GET /api/v1/delivery/sites/:identifier/config`              | Configuration publique du site + Design actif                   | `max-age=60`          |
| `GET /api/v1/delivery/resolve?path=/architecture&lang=fr-FR` | Résout un chemin en contenu publié complet ou redirection `301` | `ETag` + `max-age=60` |
| `GET /api/v1/delivery/locations/:publicId`                   | Résout une `Location` publiée dans le sous-arbre du site        | `ETag` + `max-age=60` |
| `GET /api/v1/delivery/preview?token=<hmac>`                  | Résout un brouillon via un jeton signé HMAC-SHA256 (15 min)     | `no-store`            |
| `GET /api/v1/delivery/media/:assetId?variant=thumb_300`      | Sert un média publié avec `nosniff` et `CSP: sandbox`           | `immutable`           |

### Revalidation ISR à la demande (Next.js)

`apps/web/src/app/api/revalidate/route.ts` vérifie en temps constant (`timingSafeEqual`) les en-têtes `X-Cms-Timestamp` et `X-Cms-Signature` signés par `@cms/plugin-webhook-revalidator`.

---

## 4. Publier cette documentation sur GitHub Pages

Le workflow `.github/workflows/docs.yml` construit automatiquement ce portail VitePress et le déploie sur **GitHub Pages** à chaque push sur `main`.

Pour l'activer dans votre dépôt GitHub :

1. Ouvrez **Settings → Pages** sur `github.com/jlchassaing/TheCmsProject`.
2. Dans **Build and deployment → Source**, choisissez **GitHub Actions**.
3. Le site sera publié automatiquement à l'adresse `https://jlchassaing.github.io/TheCmsProject/`.

En local, prévisualisez la documentation à tout moment :

```bash
pnpm docs:dev      # Serveur VitePress avec rechargement à chaud
pnpm docs:build    # Build statique dans docs/.vitepress/dist
```
