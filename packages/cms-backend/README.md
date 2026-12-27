# `@jlchassaing/cms-backend`

Package **backend autonome (`v1.0.0`)** de **TheCmsProject** (aucune dépendance React/frontend), publié sur **GitHub Packages**.

## Installation

Configurez le registre GitHub Packages dans `.npmrc` :

```ini
@jlchassaing:registry=https://npm.pkg.github.com
```

Puis installez le paquet et lancez l'assistant de configuration de base de données :

```bash
pnpm add @jlchassaing/cms-backend
pnpm exec cms-setup
```

## Points d'entrée

| Import                           | Contenu                                                                                                                                               |
| :------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@jlchassaing/cms-backend`       | `createCmsServer`, `buildApp`, `loadApiEnv`, `createDatabase`, `runCmsMigrations`, `definePlugin`, `PluginManager`, erreurs domaine                   |
| `@jlchassaing/cms-backend/sdk`   | `PluginManager`, `definePlugin`, `FieldTypeRegistry`, `RichTextExtensionRegistry`, `validateAndSanitizeRichTextHtml`, validateurs & plugins officiels |
| `@jlchassaing/cms-backend/types` | Types TypeScript partagés (`ContentDto`, `LocationDto`, `DeliveryNavigationResponseDto`, …)                                                           |

## Exemple d'extension serveur

```ts
import { z } from 'zod';
import { createCmsServer, definePlugin } from '@jlchassaing/cms-backend';

const ratingPlugin = definePlugin({
  manifest: {
    id: 'acme.rating',
    name: 'Acme Rating Field',
    version: '1.0.0',
    cmsVersionRange: '>=1.0.0 <2.0.0',
    capabilities: ['field-type:register'],
  },
  setup(ctx) {
    ctx.registerFieldType({
      identifier: 'acme.rating',
      settingsSchema: z.object({ max: z.number().int().min(1).max(10).default(5) }),
      createValueSchema: (s) => z.number().int().min(0).max(s.max),
      sanitize: (v) => v,
      toSearchText: (v) => String(v),
    });
  },
});

const cms = await createCmsServer({
  autoMigrate: true,
  plugins: [{ plugin: ratingPlugin }],
  extendAdminApp(adminApp) {
    adminApp.get('/custom-stats', async () => ({ ok: true }));
  },
  extendDeliveryApp(deliveryApp) {
    deliveryApp.get('/custom-feed', async () => ({ items: [] }));
  },
});

await cms.start();
```
