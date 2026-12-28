# Installation à partir des paquets npm

Ce guide s'adresse aux **utilisateurs et intégrateurs** qui souhaitent installer **TheCmsProject** dans **leur propre projet** sans cloner le monorepo.

> **Vous souhaitez contribuer au noyau TheCmsProject (monorepo complet) ?** Consultez plutôt le guide dédié : [Installation & Démarrage — Développeurs (Monorepo)](./installation.md).

---

## 1. Choisir vos paquets

Les parties backend et frontend sont publiées indépendamment sur **GitHub Packages** :

| Paquet npm                  | Contenu                                                                                           | À installer pour…                                |
| :-------------------------- | :------------------------------------------------------------------------------------------------ | :----------------------------------------------- |
| `@jlchassaing/cms-backend`  | Serveur Fastify 5, migrations PostgreSQL embarquées, Plugin SDK, 20 `FieldTypes`, CLI `cms-setup` | Héberger / étendre le backend CMS                |
| `@jlchassaing/cms-frontend` | Client Delivery/BFF (`createWebBff`, `createDeliveryClient`) et moteur de thèmes hiérarchiques    | Construire un site public ou un front sur mesure |

---

## 2. Configurer le registre GitHub Packages

Créez un fichier `.npmrc` à la racine de votre projet :

```ini
@jlchassaing:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

> Exportez un Personal Access Token GitHub disposant du scope `read:packages` dans `GITHUB_TOKEN`.
> Alternative sans token : téléchargez les archives `.tgz` + `SHA256SUMS.txt` depuis la [GitHub Release](https://github.com/jlchassaing/TheCmsProject/releases) et installez-les en local (`pnpm add ./vendor/jlchassaing-cms-*.tgz`).

---

## 3. Installer le backend et/ou le frontend

```bash
# Backend autonome (API + SDK + assistant cms-setup)
pnpm add @jlchassaing/cms-backend

# Frontend autonome (Client BFF + moteur de thèmes React)
pnpm add @jlchassaing/cms-frontend react react-dom
```

---

## 4. Configurer la base de données avec l'assistant `cms-setup`

`@jlchassaing/cms-backend` embarque le CLI **`cms-setup`** qui génère un fichier `.env` sécurisé (`chmod 600`, clés cryptographiques 256 bits aléatoires) et configure votre base de données PostgreSQL :

```bash
pnpm exec cms-setup
```

L'assistant vous propose **3 modes de base de données PostgreSQL** :

| Option | Profil PostgreSQL                                               | Ce que génère `cms-setup`                                                         |
| :----- | :-------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| **1**  | **PostgreSQL 16 via Docker Compose** (recommandé en dev)        | `.env` + `docker-compose.cms.yml` optionnel (PostgreSQL 16 + Valkey 9 [+ RustFS]) |
| **2**  | **PostgreSQL local installé sur la machine** (natif / système)  | `.env` pointant sur votre instance (`host`, `port`, `user`, `password`, `db`)     |
| **3**  | **PostgreSQL distant / managé** (Neon, Supabase, RDS, Scaleway) | `.env` avec `DATABASE_URL` validée et `sslmode=require` imposé automatiquement    |

### Utilisation non-interactive (CI / scripts)

```bash
# Exemple 1 : PostgreSQL Docker local + stockage local + fichier docker-compose.cms.yml
pnpm exec cms-setup --mode=packages --db=docker --storage=local --write-compose

# Exemple 2 : Base PostgreSQL managée (TLS imposé automatiquement)
pnpm exec cms-setup --mode=packages --db=managed \
  --db-url="postgresql://user:pass@ep-demo.eu-central-1.aws.neon.tech:5432/cms" \
  --storage=s3
```

---

## 5. Démarrer votre serveur backend

Si vous avez choisi PostgreSQL via Docker :

```bash
docker compose -f docker-compose.cms.yml up -d
```

Créez `src/server.ts` et démarrez votre backend avec migrations automatiques :

```ts
import { createCmsServer } from '@jlchassaing/cms-backend';

const cms = await createCmsServer({
  autoMigrate: true,
});

const address = await cms.start();
console.log(`CMS API prête sur ${address}`);
```

```bash
set -a && source .env && set +a
npx tsx src/server.ts
```

---

## 6. Connecter votre frontend et personnaliser le design

Pour brancher votre frontend BFF (`createWebBff`), créer un thème personnalisé héritant de `core.default` ou enregistrer des plugins & `FieldTypes`, poursuivez avec le guide :

👉 **[Personnalisation (Thèmes, Plugins, FieldTypes & BFF)](./customization.md)**
