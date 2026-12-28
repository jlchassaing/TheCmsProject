# 10 — Déploiement Production, Durcissement & Audit de Performance

Ce guide définit l'architecture de déploiement durcie de **TheCmsProject** en production, les procédures de rotation des secrets, les sauvegardes/reprises d'activité, l'observabilité et les résultats réels du benchmark d'arbre sur **50 000 nœuds** (`#22`).

---

## 1. Architecture réseau & Reverse Proxy TLS

En production, aucune application Node.js ni aucun service d'infrastructure (PostgreSQL, Valkey, RustFS/S3) ne doit être exposé directement sur Internet :

```
Internet (HTTPS TLS 1.3 uniquement)
   │
   ├── https://www.example.com    ──► Reverse Proxy (Nginx / Caddy / Traefik) ──► @cms/web (Next.js :3000)
   ├── https://api.example.com    ──► Reverse Proxy (routage strict /api/v1/delivery/* uniquement) ──► @cms/api (:4000)
   └── https://admin.example.com  ──► Reverse Proxy (IP allowlist / VPN / WAF) ──► @cms/admin + /api/v1/admin/*
                                                                                         │
                                                     Réseau privé isolé (non routable)   ▼
                                                  PostgreSQL 16 (TLS) · Valkey 9 (ACL) · S3 / RustFS
```

### En-têtes et règles reverse proxy recommandées

- **TLS 1.3 / 1.2 minimal** avec `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- **Séparation des surfaces** :
  - Bloquer toute méthode autre que `GET` / `HEAD` / `OPTIONS` sur `/api/v1/delivery/*` dès le reverse proxy (en plus du garde-fou applicatif `405` de Fastify).
  - Restreindre `/api/v1/admin/*` et le Back-office à l'origine explicite `ADMIN_ORIGIN` (et idéalement derrière VPN ou allowlist IP).
  - Désactiver l'exposition publique de `/openapi.json` (garanti automatiquement quand `NODE_ENV=production`).
- **Limitation de taille** : `client_max_body_size 25m;` cohérent avec `MAX_MEDIA_UPLOAD_BYTES` (20 Mio) et `bodyLimit` JSON (1 Mio).
- **Conteneurs durcis** : utiliser les Dockerfiles multi-stage non-root ([docker/api.Dockerfile](../docker/api.Dockerfile), [docker/admin.Dockerfile](../docker/admin.Dockerfile), [docker/web.Dockerfile](../docker/web.Dockerfile)) avec `read_only: true`, `cap_drop: [ALL]` et `no-new-privileges: true`.

---

## 2. Gestion et rotation des secrets

Tous les secrets sont injectés via gestionnaire de secrets (Vault, AWS Secrets Manager, GCP Secret Manager, SOPS/Sealed Secrets) — **jamais versionnés dans Git**.

| Variable                      | Rôle                                    | Longueur / Format minimal | Procédure de rotation                                                                                              |
| :---------------------------- | :-------------------------------------- | :------------------------ | :----------------------------------------------------------------------------------------------------------------- |
| `JWT_SIGNING_SECRET`          | Signature Access Tokens JWT & Preview   | >= 32 octets aléatoires   | Rotation directe : invalide les Access Tokens en <= 15 min ; les clients rafraîchissent silencieusement via cookie |
| `COOKIE_SECRET`               | Signature des cookies Fastify           | >= 32 octets aléatoires   | Rotation en fenêtre de maintenance (ou révocation globale des sessions actives)                                    |
| `DATA_ENCRYPTION_KEY_HEX`     | Chiffrement AES-256-GCM des secrets 2FA | 64 caractères hex (256 b) | Ré-encapsuler `users.mfa_secret_encrypted` via script de migration avant retrait de l'ancienne clé                 |
| `REVALIDATION_WEBHOOK_SECRET` | Signature HMAC-SHA256 `/api/revalidate` | >= 32 octets aléatoires   | Déployer simultanément sur `@cms/api` et `@cms/web` (`REVALIDATION_SECRET`)                                        |
| `S3_ACCESS_KEY_ID / SECRET`   | Accès au bucket média S3 / RustFS       | Clé IAM dédiée au bucket  | Créer une seconde paire IAM, basculer les variables, puis révoquer l'ancienne                                      |

Génération sécurisée recommandée :

```bash
openssl rand -hex 32   # 64 caractères hexadécimaux (256 bits)
```

---

## 3. Sauvegardes, RPO/RTO & Reprise d'activité

1. **PostgreSQL 16** :
   - Archivage continu WAL (`archive_mode = on`) vers un bucket S3 dédié chiffré (KMS) permettant un **PITR (Point-in-Time Recovery)** à la seconde près (RPO < 5 min).
   - Sauvegarde logique quotidienne vérifiée (`pg_dump --format=custom`) avec test automatisé hebdomadaire de restauration sur environnement éphémère.
   - Rétention séparée et immuable (WORM / Object Lock) des exports de la table append-only `audit_logs`.
2. **Stockage objets S3 / RustFS (Médiathèque)** :
   - Activer le versioning de bucket et la réplication cross-region / cross-AZ.
   - Aucun accès public direct au bucket : tous les téléchargements passent par `/api/v1/delivery/media/:assetId` (ou CDN signé devant la Delivery API) qui impose `X-Content-Type-Options: nosniff` et `Content-Security-Policy: sandbox`.
3. **Valkey 9** :
   - Éphémère (cache + rate-limiting) ; protégé par mot de passe ACL (`requirepass`), sans exposition réseau externe.

---

## 4. Observabilité, Journalisation & Alerting

- **Logs structurés JSON (Pino)** : redaction automatique garantie (`req.headers.authorization`, `req.headers.cookie`, `*.password`, `*.token`, `*.secret`), corrélation bout-en-bout via l'en-tête `X-Request-Id`.
- **Sondes Kubernetes / Orchestrateur** :
  - `GET /health` -> **Liveness probe** (processus réactif).
  - `GET /ready` -> **Readiness probe** (vérifie activement PostgreSQL et Valkey, renvoie `503 degraded` si un composant échoue).
- **Alertes sécurité prioritaires sur `audit_logs`** :
  - `security.refresh_token_reuse_detected` (`DENIED`) -> vol potentiel de cookie refresh token (famille déjà révoquée automatiquement).
  - `security.richtext_injection_blocked` (`DENIED`) -> tentative XSS soumise sur un champ RichText.
  - `security.media_upload_blocked` (`DENIED`) -> tentative d'upload SVG/HTML ou spoofing MIME.
  - `auth.anonymous_session_blocked` (`DENIED`) -> tentative de connexion sur l'utilisateur système `anonymous`.
  - Pics d'erreurs `429 Too Many Requests` ou `auth.login_locked`.

---

## 5. Audit de performance de l'arbre (`50 000` nœuds — `EXPLAIN ANALYZE`)

Un script reproductible est disponible dans [`apps/api/src/db/benchmark-tree.ts`](../apps/api/src/db/benchmark-tree.ts) :

```bash
pnpm --filter @cms/api db:benchmark-tree
```

Il crée un schéma temporaire isolé `bench_tree_50k` (supprimé automatiquement en fin d'exécution), insère **50 000 `Locations`** réparties sur 4 niveaux avec les index exacts de production (`varchar_pattern_ops`, `(parent_id, priority)`, `uq_locations_public_id`), exécute `ANALYZE` puis mesure `EXPLAIN (ANALYZE, BUFFERS)`.

### Résultats mesurés sur PostgreSQL 16 (50 000 nœuds)

| Requête critique                                          | Index utilisé                     | Temps d'exécution mesuré | Seuil cible | Statut |
| :-------------------------------------------------------- | :-------------------------------- | :----------------------- | :---------- | :----- |
| Sous-arbre complet (`path_string LIKE '/1/2/52/%'`)       | `varchar_pattern_ops` (IndexScan) | **0,090 ms**             | < 20 ms     | PASS   |
| Enfants directs triés/paginés (`parent_id = 52 LIMIT 50`) | `(parent_id, priority)` IndexScan | **0,057 ms**             | < 10 ms     | PASS   |
| Fil d'Ariane O(1) (`id = ANY(ARRAY[1,2,52,25000])`)       | Clé primaire `locations_pkey`     | **0,057 ms**             | < 5 ms      | PASS   |
| Résolution publique par UUID (`public_id = $1`)           | `uq_locations_public_id`          | **0,032 ms**             | < 5 ms      | PASS   |

_(Insertion complète + `ANALYZE` des 50 000 nœuds : **386,74 ms**.)_

---

## 6. Checklist Pré-Production (OWASP ASVS Niveau 2)

- [ ] `NODE_ENV=production` actif sur `@cms/api`, `@cms/admin` et `@cms/web`.
- [ ] Tous les secrets générés aléatoirement (>= 256 bits) et chargés hors dépôt Git.
- [ ] `pnpm audit --audit-level=high` = **0 vulnérabilité high/critical**.
- [ ] `pnpm test` et `pnpm test:security` (incluant [`owasp-asvs.security.test.ts`](../apps/api/src/security/owasp-asvs.security.test.ts)) à **100 % PASS**.
- [ ] Compte Super Admin doté de la **2FA TOTP activée** et codes de secours conservés en coffre hors ligne.
- [ ] Rôle `anonymous` vérifié : limité exclusivement à la section `content` (`site:login`, `content:read`, `location:read`), compte `is_anonymous = true` sans session possible.
- [ ] Sauvegarde PostgreSQL + test de restauration validé avant ouverture du trafic.
