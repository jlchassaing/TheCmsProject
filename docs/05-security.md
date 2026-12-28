# 05 — Architecture & Exigences de Sécurité (Security by Design)

La sécurité est une **exigence non négociable de premier ordre** dans **TheCmsProject**. Ce document définit le modèle de menaces, les contrôles obligatoires et les standards cibles (alignés sur **OWASP Top 10** et **OWASP ASVS Niveau 2**).

---

## 1. Modèle de menaces (STRIDE adapté au CMS)

| Menace                        | Scénario typique sur un CMS                                                                                                                     | Contre-mesures obligatoires                                                                                                                                                                         |
| :---------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spoofing (Usurpation)**     | Vol de session admin, brute-force, réutilisation de refresh token.                                                                              | Argon2id, cookies `HttpOnly; Secure; SameSite=Strict`, rotation de refresh tokens avec détection de réutilisation (revocation de famille), 2FA/TOTP, rate-limiting Valkey.                          |
| **Tampering (Altération)**    | Injection SQL sur l'arbre, XSS stocké via RichText ou SVG, pollution de paramètres (`mass assignment`).                                         | Drizzle requêtes paramétrées strictes, validation Zod en mode `.strict()`, sanitization HTML serveur liste blanche, rejet/sanitization SVG, ré-encodage images (`sharp`).                           |
| **Repudiation (Répudiation)** | Suppression ou modification de contenu/permissions sans trace.                                                                                  | Journal d'audit append-only (`audit_logs`) avec acteur, IP, `request_id`, action et cible sur toutes les opérations sensibles.                                                                      |
| **Information Disclosure**    | Fuite de brouillons (`DRAFT`) ou nœuds masqués (`hidden`/`invisible`), fuite inter-sites, IDOR sur `contentId`/`locationId`, énumération d'IDs. | Séparation stricte Admin vs Delivery API, UUID externes (`public_id`), filtrage obligatoire par `root_location_id` du site, vérifications RBAC/ABAC systématiques côté serveur, redaction des logs. |
| **Denial of Service**         | Upload de fichiers géants, image bombs (pixel flood), boucles infinies dans l'arbre, abus d'API.                                                | Limites strictes de taille de payload et de dimensions d'image (`limitInputPixels`), rate limiting par IP et par compte, prévention des cycles en BDD, timeouts stricts sur les hooks.              |
| **Elevation of Privilege**    | Éditeur s'attribuant un rôle Admin, contournement de restriction de sous-arbre lors d'un `moveSubtree`, exécution de code via plugin.           | Modèle **Deny by Default**, contrôle des permissions sur **source ET destination** lors d'un déplacement, interdiction d'auto-élévation de rôle, allowlist statique des plugins.                    |

---

## 2. Authentification et gestion des sessions

### 2.1 Mots de passe

- Hachage exclusivement avec **Argon2id** (paramètres conformes OWASP : mémoire >= 64 MiB, itérations >= 3, parallélisme >= 1).
- Politique minimale : 12 caractères minimum, pas de troncature arbitraire basse (acceptation jusqu'à 128 caractères), vérification contre les mots de passe triviaux.
- Messages d'erreur génériques sur `/login` et `/forgot-password` pour empêcher l'énumération d'emails (temps de réponse constant).

### 2.2 Tokens et cookies

- **Access Token** : JWT signé asymétriquement (`EdDSA` ou `RS256`), durée de vie courte (**10 à 15 minutes**), claims minimaux (`sub`, `jti`, `iat`, `exp`, `amr` pour état 2FA). Aucune donnée sensible dans le payload.
- **Refresh Token** : jeton opaque cryptographiquement aléatoire (256 bits), stocké côté client uniquement dans un cookie **`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/admin/auth`**, et côté base de données uniquement sous forme de **hash SHA-256**.
- **Rotation + Détection de vol** : chaque rafraîchissement invalide le jeton précédent et émet un nouveau jeton dans la même `family_id`. Si un jeton déjà révoqué est présenté à nouveau, **toute la famille de sessions est immédiatement révoquée** et une alerte critique est écrite dans `audit_logs`.

### 2.3 Authentification multifacteur (2FA / TOTP)

- Support natif **TOTP (RFC 6238)** obligatoire pour les Super Administrateurs (recommandé et activable pour tous les rôles).
- Secret TOTP chiffré au repos en base de données (**AES-256-GCM** avec clé applicative dédiée issue d'un gestionnaire de secrets / variable d'environnement).
- Génération de 10 codes de récupération à usage unique stockés hachés (Argon2id ou SHA-256 salé).

### 2.4 Protection contre la force brute

- Rate-limiting progressif dans Valkey par IP **et** par identifiant ciblé.
- Verrouillage temporaire exponentiel après N échecs consécutifs (`failed_login_attempts`, `locked_until`).

---

## 3. Autorisations (RBAC + ABAC par sous-arbre)

### 3.1 Policy Decision Point (PDP) centralisé

Toute route de l'Admin API passe par un **Policy Decision Point** unique :

```typescript
await authz.assertCan(currentUser, {
  module: 'location',
  action: 'move',
  resource: {
    locationPath: sourceLocation.pathString,
    contentType: content.contentTypeIdentifier,
    sectionId: content.sectionId,
    ownerId: content.ownerId,
  },
});
```

### 3.2 Invariants de sécurité d'autorisation

1. **Deny by default** : en l'absence de politique correspondante, l'accès est refusé (`403 Forbidden`).
2. **Zéro confiance envers les paramètres client** : un `userId`, `roleId`, `siteId` ou `pathString` envoyé par le client n'est jamais utilisé pour accorder un droit ; tout est résolu depuis la session vérifiée et PostgreSQL.
3. **Protection anti-IDOR** : chaque accès à un `Content`, une `ContentVersion`, une `Location` ou un `MediaAsset` vérifie que l'utilisateur a le droit sur **cette instance précise** (et ses limitations de sous-arbre/section/propriétaire).
4. **Contrôle double sur les mouvements d'arbre** : déplacer une `Location` de `A` vers `B` exige simultanément les droits sur le sous-arbre `A` **et** les droits d'ajout sur le sous-arbre `B`.
5. **Rejet de l'auto-élévation** : un utilisateur ne peut jamais accorder à un rôle ou un autre utilisateur une permission qu'il ne détient pas lui-même.

---

## 4. Sécurité des entrées, sorties et contenus (XSS, CSRF, SSRF, SQLi)

- **Validation stricte (Zod)** : chaque `body`, `params`, `querystring` et `headers` attendu est validé par un schéma Zod strict (rejet ou suppression explicite des propriétés inconnues pour prévenir le _Mass Assignment_).
- **Requêtes SQL** : 100 % des requêtes passent par **Drizzle ORM** avec paramètres liés. Toute requête SQL brute (`sql`) fait l'objet d'une revue obligatoire et ne doit jamais interpoler de chaîne non paramétrée.
- **Prévention XSS (critique pour un CMS)** :
  - Les champs texte riche (`core.rich_text`, édités via **CKEditor 5**) passent impérativement par un **validateur & sanitizer HTML5 serveur en liste blanche stricte** (`RichTextServerValidator`) dérivé dynamiquement de la configuration du champ (`profile`, boutons activés/désactivés) et des `serverHtmlSchema` déclarés par les extensions CKEditor enregistrées (voir [`docs/09-field-types-and-richtext.md`](./09-field-types-and-richtext.md)).
  - Rejet immédiat (`422`) + journalisation `audit_logs` de tout payload actif (`<script>`, `<svg>`, `<iframe>` non allowlisté, attributs `on*`, protocoles `javascript:`/`vbscript:`/`data:`), interdiction des styles inline arbitraires, et ajout forcé de `rel="noopener noreferrer"` sur les liens externes.
  - Aucun `dangerouslySetInnerHTML` non encapsulé dans un composant audité consommant exclusivement du HTML validé côté serveur.
- **Protection CSRF** :
  - Cookies `SameSite=Strict` + vérification stricte de l'en-tête `Origin` / `Referer` + jeton CSRF (double-submit cookie ou custom header vérifié) sur toutes les mutations authentifiées par cookie.
- **Protection SSRF** :
  - Pour les webhooks (ex. revalidation Next.js) ou imports d'URL : validation stricte du schéma (`https:` obligatoire en production), résolution DNS préalable et **blocage impératif des plages privées/loopback/link-local** (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.169.254`, `::1`, `fc00::/7`), suivi de redirections désactivé.
- **Sécurité des Designs & Thèmes (anti-SSTI / anti-CSS Injection)** :
  - Les thèmes sont enregistrés uniquement par **allowlist statique côté code/build** (aucun téléversement de templates exécutables depuis l'interface Admin).
  - Les `token_overrides` stockés sur un `Design` passent par une validation Zod ultra-stricte (allowlist de clés + validation stricte des formats couleur/taille/police, rejet de `url(`, `@import`, `;`, `{`, `}`, `</style`).
  - La gestion des `Designs` et leur association aux `Sites` exigent les permissions RBAC dédiées (`design:manage`, `site:configure`) et sont tracées dans `audit_logs`.

---

## 5. Sécurité de la Médiathèque (Uploads)

Les téléversements de fichiers sont l'un des vecteurs d'attaque les plus critiques sur un CMS. Règles strictes :

1. **Détection réelle du type** : inspection des _magic bytes_ côté serveur (`file-type`), jamais de confiance à l'extension du fichier ni à l'en-tête HTTP `Content-Type`.
2. **Allowlist stricte de formats** : images raster (`image/jpeg`, `image/png`, `image/webp`, `image/avif`), PDF (`application/pdf`), vidéo/audio configurés explicitement.
3. **Traitement des SVG** : **refusés par défaut** (les SVG peuvent embarquer du JavaScript arbitraire). Si un projet active les SVG ultérieurement, ils devront passer par une sanitization XML/SVG stricte et être servis avec `Content-Security-Policy: sandbox` et `Content-Disposition: attachment` sur un domaine dédié.
4. **Ré-encodage systématique des images (`sharp`)** :
   - Suppression de toutes les métadonnées EXIF/IPTC/XMP (protection vie privée + destruction de payloads polyglottes cachés).
   - Protection anti-decompression bomb (`limitInputPixels`).
5. **Nommage & Stockage** :
   - Le fichier est stocké sous une clé UUID générée par le serveur (aucun chemin dérivé du nom utilisateur -> élimine le _Path Traversal_).
   - Stockage **hors webroot** (ou bucket S3 privé), servi via proxy contrôlé ou URL signée temporaire avec `X-Content-Type-Options: nosniff`.

---

## 6. En-têtes HTTP de sécurité & Transport

Appliqués via `@fastify/helmet` (API) et middleware Next.js / reverse proxy (Front) :

- `Strict-Transport-Security: max-age=31536000; includeSubDomains` (en production HTTPS)
- `Content-Security-Policy` stricte : `default-src 'none'` sur l'API ; `script-src 'self' 'nonce-...'` sans `unsafe-inline` ni `unsafe-eval` sur le Back-office et le Front public.
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY` + `frame-ancestors 'none'` (exception contrôlée uniquement pour le mode prévisualisation sur origine explicite).
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy`: désactivation des API navigateur inutiles (caméra, micro, géolocalisation).
- Suppression des en-têtes révélant la stack (`X-Powered-By`, versions serveurs).

---

## 7. Confidentialité des logs, secrets & Supply Chain

- **Gestion des secrets** : aucun secret en dur dans le code ou dans Git. Validation des variables d'environnement au démarrage via Zod (échec immédiat si une clé est manquante ou trop courte, ex. clé de chiffrement < 32 octets).
- **Logs Pino** : redaction obligatoire (`redact: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token', '*.secret']`). Aucune stack trace retournée aux clients en production.
- **Conteneurs Docker** : images multi-stage minimales (Alpine/Distroless), exécution sous utilisateur non-root, système de fichiers en lecture seule (`read_only: true`).
- **Chaîne d'approvisionnement (CI/CD)** :
  - `pnpm install --frozen-lockfile` obligatoire en CI.
  - Audit automatique des dépendances (`pnpm audit --audit-level=high`), analyse statique sécurité (ESLint + règles de sécurité) et détection de secrets avant merge.
  - Tests de sécurité automatisés dédiés (IDOR, élévation de privilèges, XSS, contournement de sous-arbre) exécutés à chaque Pull Request.
