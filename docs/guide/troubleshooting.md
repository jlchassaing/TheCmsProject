# Dépannage & FAQ

## Le port `4000` est déjà utilisé au démarrage de `pnpm dev:api`

Un autre conteneur ou processus occupe le port `4000`. Identifiez-le :

```bash
ss -ltnp | grep 4000
docker ps
```

Arrêtez le processus/conteneur concurrent ou ajustez `API_PORT` et `VITE_API_BASE_URL` / `CMS_API_URL` dans `.env`.

---

## Impossible de se connecter au Back-office Admin (erreur réseau / CORS)

1. Vérifiez que `ADMIN_ORIGIN` dans `.env` correspond au port de Vite (`http://127.0.0.1:5173`). En développement, l'API autorise automatiquement la paire loopback `127.0.0.1` et `localhost` sur le même port.
2. Vérifiez que PostgreSQL est démarré (`docker compose ps`) et que `db:migrate` + `db:seed` ont bien été exécutés.
3. Assurez-vous d'utiliser les identifiants du Super Administrateur (`admin@cms.local`), et **jamais** `anonymous@cms.local` (l'utilisateur anonyme bloque volontairement toute ouverture de session).

---

## Le Front public Next.js (`http://127.0.0.1:3000`) affiche une page de repli ou une erreur 500

- **Page de repli** : vérifiez que l'API Core (`pnpm dev:api`) tourne sur le port configuré dans `CMS_API_URL` (`http://127.0.0.1:4000`).
- **Erreur `.next` après un `pnpm build` exécuté pendant `pnpm dev:web`** : arrêtez `pnpm dev:web`, supprimez `apps/web/.next` (`rm -rf apps/web/.next`) puis relancez `pnpm dev:web`.

---

## Les conteneurs Docker ne démarrent pas ou affichent `unhealthy`

Inspectez les journaux du service concerné :

```bash
docker compose logs postgres
docker compose logs valkey
docker compose logs rustfs
```

Si vous avez modifié les mots de passe dans `.env` après un premier démarrage, recréez les volumes locaux de développement :

```bash
docker compose down -v
pnpm dev:infra
pnpm --filter @cms/api db:migrate
pnpm --filter @cms/api db:seed
```

---

## Déploiement de la documentation sur dépôt GitHub privé (Cloudflare Pages)

GitHub Pages est payant sur un dépôt privé ; **Cloudflare Pages** est configuré par défaut comme solution 100 % gratuite :

- **Build command** : `pnpm docs:build`
- **Build output directory** : `docs/.vitepress/dist`
- **Variable d'environnement** : `NODE_VERSION=22`
- Si `pnpm` échoue sur Cloudflare Pages, vérifiez que `NODE_VERSION=22` est bien défini (Corepack / pnpm est alors détecté automatiquement via `packageManager` dans `package.json`). En local, prévisualisez toujours avec `pnpm docs:dev`.
