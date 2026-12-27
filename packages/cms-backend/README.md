# `@thecmsproject/backend`

Package **backend autonome** de **TheCmsProject** (aucune dépendance React/frontend).

## Installation

```bash
pnpm add @thecmsproject/backend
```

## Points d'entrée

| Import                         | Contenu                                                                                                                                               |
| :----------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@thecmsproject/backend`       | `createCmsServer`, `buildApp`, `loadApiEnv`, `createDatabase`, `runCmsMigrations`, `definePlugin`, `PluginManager`, erreurs domaine                   |
| `@thecmsproject/backend/sdk`   | `PluginManager`, `definePlugin`, `FieldTypeRegistry`, `RichTextExtensionRegistry`, `validateAndSanitizeRichTextHtml`, validateurs & plugins officiels |
| `@thecmsproject/backend/types` | Types TypeScript partagés (`ContentDto`, `LocationDto`, `DeliveryNavigationResponseDto`, …)                                                           |

## Exemple d'extension serveur

```ts
import { z } from 'zod';
import { createCmsServer, definePlugin } from '@thecmsproject/backend';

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
