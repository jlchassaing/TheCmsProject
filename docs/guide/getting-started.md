# Prise en main rapide (10 minutes)

Une fois l'[installation](/guide/installation) terminée et les 3 serveurs lancés, suivez ce parcours guidé pour découvrir l'essentiel de **TheCmsProject**.

---

## Étape 1 — Découvrir le Front public (Next.js)

Ouvrez **http://127.0.0.1:3000/** dans votre navigateur :

- Le site s'affiche immédiatement avec le Design vitrine **`showcase_site`** (`acme.corporate → core.default`).
- Il est servi sans session grâce au rôle système **`anonymous`** (`site:login` limité à la section `content`) via la Public Delivery API (`/api/v1/delivery/resolve`).
- Cliquez sur les articles de présentation (`/architecture`, `/securite`, `/themes-et-designs`, `/guides`) et testez la bascule de langue **`fr-FR` / `en-US`** en haut à droite.

---

## Étape 2 — Se connecter au Back-office Admin

Ouvrez **http://127.0.0.1:5173/** :

1. Connectez-vous avec les identifiants configurés dans `.env` (par défaut `admin@cms.local` / `ChangeMe-SuperAdmin-Dev-2026!`).
2. Testez dès l'en-tête :
   - Le commutateur **Mode Sombre / Mode Clair** (`🌙 Sombre` / `☀️ Clair`).
   - Le sélecteur de thème Admin permettant de comparer **`Admin Moderne (RGAA AA)`** et **`Core Admin (Défaut)`**.

---

## Étape 3 — Explorer les 3 zones arborescentes

La navigation supérieure donne accès aux 3 grandes branches de l'arbre unique du CMS :

1. **Contenus (`/1/4/`)** : affichée par défaut. Cliquez sur les nœuds dans la colonne de gauche pour consulter leurs onglets (_Aperçu_, _Versions, i18n & Workflow_, _Emplacements_, _URLs & Redirections 301_).
2. **Médias (`/1/3/`)** : bascule l'arborescence sur la médiathèque (`image`, `file`, `video`).
3. **Utilisateurs (`/1/2/`)** : bascule l'arborescence sur les groupes (`Administrateurs`, `Éditeurs`, `Anonyme`) et les comptes utilisateurs.

> Sur les rubriques transverses (**Sites & Designs**, **Types de contenus**, **Rôles & Droits**, **Journal d'audit**, **Sécurité / 2FA**), la colonne d'arborescence disparaît automatiquement pour offrir un espace de travail pleine largeur.

---

## Étape 4 — Créer, traduire et publier votre premier article

1. Dans **Contenus**, sélectionnez le nœud racine **Contenu** (`/1/4/`) ou le dossier **Guides & Fonctionnalités**.
2. Dans la barre d'actions en haut à droite, cliquez sur **`+ Nouveau contenu`** (le formulaire s'ouvre dans une vue dédiée).
3. Choisissez le type **Article (`article`)**, saisissez un nom, un titre, un chapô et rédigez le corps dans **CKEditor 5**, puis cliquez sur **Enregistrer le brouillon**.
4. Sélectionnez votre nouvel article dans l'arbre, ouvrez l'onglet **Versions, i18n & Workflow** :
   - Cliquez sur **`✎ Éditer le brouillon`** pour ajouter une traduction `en-US` si souhaité.
   - Dans la carte **Workflow éditorial**, cliquez sur **Publier maintenant**.
5. Retournez sur **http://127.0.0.1:3000/** : votre nouvel article apparaît instantanément dans la grille de la rubrique avec son URL canonique !

---

## Étape 5 — Tester le changement de Design en 1 clic

1. Dans le Back-office, ouvrez l'onglet **Sites & Designs**.
2. Sur la carte du site principal (`TheCmsProject — Vitrine`), changez le sélecteur **Design appliqué** de `showcase_site` vers **`default_site`** (`core.default`).
3. Rechargez **http://127.0.0.1:3000/** : tout le site bascule sur le rendu universel `core.default` sans modifier un seul contenu. Revenez sur `showcase_site` pour retrouver le thème Corporate.

---

## Étape 6 — Activer la 2FA TOTP (recommandé)

1. Ouvrez **Sécurité / 2FA** dans la barre de navigation.
2. Cliquez sur **Configurer la 2FA TOTP**, importez l'URI `otpauth://` dans votre application d'authentification (Google Authenticator, FreeOTP, Bitwarden…), sauvegardez les 10 codes de récupération et saisissez le code à 6 chiffres pour confirmer.
