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

## 4. Publier cette documentation sur Cloudflare Pages (gratuit, dépôt privé inclus)

Ce portail VitePress est prêt pour **Cloudflare Pages** (100 % gratuit même sur un dépôt GitHub privé, déploiements automatiques sur push, aperçus par Pull Request et en-têtes de sécurité appliqués automatiquement via `docs/public/_headers`).

### Mise en ligne en 4 étapes

1. Connectez-vous à [dash.cloudflare.com](https://dash.cloudflare.com) et ouvrez **Workers & Pages → Create → Pages → Connect to Git**.
2. Autorisez Cloudflare sur le dépôt privé `jlchassaing/TheCmsProject` et sélectionnez la branche de production `main`.
3. Renseignez les paramètres de build suivants :
   - **Framework preset** : `VitePress` (ou `None`)
   - **Build command** : `pnpm docs:build`
   - **Build output directory** : `docs/.vitepress/dist`
   - **Variable d'environnement** : `NODE_VERSION` = `22`
4. Cliquez sur **Save and Deploy** : la documentation est immédiatement publiée en HTTPS sur `https://<projet>.pages.dev` (et sur votre domaine personnalisé si souhaité).

::: tip Garder la documentation privée
Si la documentation ne doit pas être publique, activez **Cloudflare Access** (gratuit jusqu'à 50 utilisateurs) sur le domaine `*.pages.dev` pour restreindre l'accès par e-mail ou fournisseur SSO.
:::

Le workflow `.github/workflows/docs.yml` valide également `pnpm docs:build` en CI GitHub Actions à chaque modification dans `docs/**`.

En local, prévisualisez la documentation à tout moment :

```bash
pnpm docs:dev      # Serveur VitePress avec rechargement à chaud
pnpm docs:build    # Build statique dans docs/.vitepress/dist
pnpm docs:preview  # Prévisualisation du build statique
```
