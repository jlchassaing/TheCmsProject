# Installation & Démarrage — Développeurs (Monorepo)

Ce guide détaille l'installation complète du **monorepo TheCmsProject** pour les **développeurs et contributeurs** souhaitant travailler sur le code source (API Core, Back-office Admin, Front Next.js, packages et plugins).

> **Vous souhaitez installer TheCmsProject dans votre propre projet via npm (sans cloner le monorepo) ?**
> Suivez le guide dédié : **[Installation à partir des paquets npm](./install-packages.md)**.

---

## 1. Prérequis système

| Outil                       | Version minimale                    | Vérification             |
| :-------------------------- | :---------------------------------- | :----------------------- |
| **Node.js**                 | `>= 22.0.0`                         | `node -v`                |
| **pnpm**                    | `>= 12.10.0` (testé avec `12.31.0`) | `pnpm -v`                |
| **Docker & Docker Compose** | Docker Engine `24+`, Compose `v2+`  | `docker compose version` |
| **Git**                     | `2.30+`                             | `git --version`          |

---

## 2. Cloner le dépôt et installer les dépendances

```bash
git clone git@github.com:jlchassaing/TheCmsProject.git
cd TheCmsProject
pnpm install
```

Le monorepo regroupe **16 workspaces** (`apps/api`, `apps/admin`, `apps/web`, `packages/*`, `plugins/*`).

---

## 3. Configurer l'environnement et la base de données (`.env`)

### Méthode recommandée : assistant interactif `pnpm setup:install`

L'assistant vous permet de **sélectionner votre base de données PostgreSQL** (Docker Compose local, PostgreSQL système déjà installé, ou PostgreSQL distant/managé avec TLS) et génère automatiquement des secrets cryptographiques 256 bits (`chmod 600`) :

```bash
pnpm setup:install
```

_(Mode non-interactif disponible : `pnpm setup:install -- --mode=monorepo --db=docker --storage=s3 --force`.)_

### Méthode manuelle (`.env.example`)

Vous pouvez également copier le modèle fourni à la racine :

```bash
cp .env.example .env
```

Ouvrez `.env` et vérifiez les variables critiques (ne **jamais** commiter `.env` dans Git) :

| Variable                  | Description                                         | Exemple local                                     |
| :------------------------ | :-------------------------------------------------- | :------------------------------------------------ |
| `API_PORT`                | Port d'écoute de l'API Core Fastify                 | `4000`                                            |
| `ADMIN_ORIGIN`            | Origine autorisée du Back-office (CORS + CSRF)      | `http://127.0.0.1:5173`                           |
| `VITE_API_BASE_URL`       | URL de l'API consommée par le Back-office           | `http://127.0.0.1:4000`                           |
| `CMS_API_URL`             | URL de l'API consommée côté serveur par Next.js     | `http://127.0.0.1:4000`                           |
| `DATABASE_URL`            | Chaîne de connexion PostgreSQL 16                   | `postgresql://cms_dev:...@127.0.0.1:5432/cms_dev` |
| `VALKEY_URL`              | Chaîne de connexion Valkey 9 (`REDIS_URL` accepté)  | `valkey://:...@127.0.0.1:6379/0`                  |
| `JWT_SIGNING_SECRET`      | Secret signature JWT & Preview (>= 32 caractères)   | `openssl rand -hex 32`                            |
| `COOKIE_SECRET`           | Secret signature cookies Fastify (>= 32 caractères) | `openssl rand -hex 32`                            |
| `DATA_ENCRYPTION_KEY_HEX` | Clé AES-256-GCM (exactement 64 caractères hex)      | `openssl rand -hex 32`                            |
| `STORAGE_PROVIDER`        | Adaptateur média : `local` ou `s3` (RustFS)         | `s3`                                              |
| `SEED_ADMIN_EMAIL`        | E-mail du Super Administrateur initial              | `admin@cms.local`                                 |
| `SEED_ADMIN_PASSWORD`     | Mot de passe initial (>= 12 caractères)             | `ChangeMe-SuperAdmin-Dev-2026!`                   |

> **Sécurité (`fail-fast`)** : l'API refuse de démarrer si une clé cryptographique est absente ou trop courte.

---

## 4. Démarrer l'infrastructure Docker

```bash
pnpm dev:infra
```

Cette commande démarre trois conteneurs sains et isolés sur `127.0.0.1` :

- **PostgreSQL 16** (`127.0.0.1:5432`) — base relationnelle du dépôt de contenus et de l'arbre.
- **Valkey 9** (`127.0.0.1:6379`) — cache et rate-limiting.
- **RustFS** (`127.0.0.1:9000` API S3, `127.0.0.1:9001` console web) — stockage objet S3-compatible open-source pour la Médiathèque.

Vérifiez leur état :

```bash
docker compose ps
```

Tous les conteneurs doivent afficher `(healthy)`.

---

## 5. Appliquer les migrations SQL et initialiser la base (Seed)

Les scripts chargent automatiquement le fichier `.env` racine :

```bash
pnpm --filter @cms/api db:migrate
pnpm --filter @cms/api db:seed
```

Le seed est **strictement idempotent** (vous pouvez le relancer sans risque) et crée :

- Les **3 sections systèmes** (`content`, `users`, `media`).
- Les **4 nœuds racines canoniques** (`/1/` Racine, `/1/2/` Utilisateurs, `/1/3/` Médias, `/1/4/` Contenu).
- Les **rôles systèmes** (`super_admin`, `editor`, `anonymous`), les groupes (`Administrateurs`, `Éditeurs`, `Anonyme`), le compte Super Administrateur et l'utilisateur système **`Anonyme`** sans session.
- Les **Designs** (`default_site`, `showcase_site`, `admin_design`, `admin_modern_design`) et les contenus bilingues de démonstration publiés sur le site principal.

---

## 6. Lancer les 3 applications en développement

Ouvrez trois terminaux (ou utilisez un gestionnaire de processus) :

```bash
# Terminal 1 — API Core Fastify (http://127.0.0.1:4000, OpenAPI : /openapi.json)
pnpm dev:api

# Terminal 2 — Back-office Admin React (http://127.0.0.1:5173)
pnpm dev:admin

# Terminal 3 — Front public Next.js (http://127.0.0.1:3000)
pnpm dev:web
```

### Démarrage complet en conteneurs Docker

Pour exécuter l'ensemble de la stack en conteneurs durcis non-root :

```bash
docker compose --profile full up -d --build
```

---

## 7. Vérifier la qualité, la sécurité et les performances

```bash
pnpm typecheck                       # TypeScript strict sur les 14 workspaces
pnpm lint                            # ESLint + règles sécurité + frontière Front/Back
pnpm test                            # Suite complète (unitaires + sécurité)
pnpm test:security                   # Suite consolidée OWASP ASVS / STRIDE
pnpm audit --audit-level=high        # Audit des vulnérabilités npm
pnpm --filter @cms/api db:benchmark-tree  # Benchmark PostgreSQL sur 50 000 nœuds
pnpm build                           # Build de production (API, Admin, Web)
```
