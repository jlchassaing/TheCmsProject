# `@thecmsproject/frontend`

Package **frontend autonome (`v1.0.0`)** de **TheCmsProject** — aucune dépendance backend (`fastify`, `pg`, `sharp`, `argon2`, etc.).

Voir également le guide complet : [`docs/guide/customization.md`](../../docs/guide/customization.md).

## Installation

```bash
pnpm add @thecmsproject/frontend
```

## Points d'entrée

| Import                           | Contenu                                                                                                                                   |
| :------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| `@thecmsproject/frontend`        | Client Delivery/BFF + moteur de thèmes hiérarchiques React + types                                                                        |
| `@thecmsproject/frontend/client` | `createDeliveryClient`, `createWebBff` (pur TypeScript, sans React)                                                                       |
| `@thecmsproject/frontend/themes` | `ThemeRegistry`, `ThemeProvider`, `ContentRenderer`, `SlotRenderer`, `FieldRenderer`, `coreDefaultTheme`, `coreAdminTheme`, `defineTheme` |
| `@thecmsproject/frontend/types`  | Types TypeScript partagés (`ContentDto`, `LocationDto`, `DeliveryNavigationResponseDto`, …)                                               |

## Exemple : consommer le CMS via le Web BFF

```ts
import { createWebBff } from '@thecmsproject/frontend/client';

const bff = createWebBff({
  baseUrl: process.env.CMS_API_URL ?? 'http://127.0.0.1:4000',
  defaultLang: 'fr-FR',
});

const vm = await bff.getPageViewModel({ path: '/architecture' });
```

## Exemple : créer un thème enfant

```tsx
import {
  CORE_DEFAULT_THEME_ID,
  coreDefaultTheme,
  defineTheme,
  ThemeRegistry,
} from '@thecmsproject/frontend/themes';

const myTheme = defineTheme({
  id: 'acme.brand',
  name: 'Acme Brand Theme',
  version: '1.0.0',
  extends: CORE_DEFAULT_THEME_ID,
  tokens: { 'color-primary': '#0f766e' },
  templates: {},
});

const registry = new ThemeRegistry();
registry.register(coreDefaultTheme);
registry.register(myTheme);
```
