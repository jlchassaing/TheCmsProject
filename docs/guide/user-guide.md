# Guide d'utilisation du Back-office Admin

Le Back-office (`apps/admin`) a été conçu selon les principes ergonomiques de **Nielsen**, **Bastien & Scapin**, **Shneiderman** et la conformité **RGAA 4.1 Niveau AA (2 étoiles)**.

---

## 1. Ergonomie générale, Dark Mode et Accessibilité

- **Barre d'actions dédiée** : en haut de chaque vue, les actions critiques sont regroupées et hiérarchisées :
  - **Action primaire** (ex. `+ Nouveau contenu`, `+ Nouveau type de contenu`) ouvrant toujours un formulaire dans une **vue dédiée** (avec boutons `← Retour` et `Annuler`).
  - **Actions secondaires / modification** (`✎ Modifier`, `⬆ Téléverser`, `👁 Masquer / Réafficher`).
  - **Action destructive isolée** (`🗑 Supprimer`), protégée par une **boîte de dialogue modale de confirmation** (fermable via `Échap`).
- **Navigation clavier & RGAA AA** :
  - Liens d'évitement visibles dès la première touche `Tab` (_Aller au contenu principal_, _Aller à l'arborescence_, _Aller à la navigation principale_).
  - Anneau de focus haute visibilité sur tous les éléments interactifs.
  - Mode **Clair / Sombre** calibré pour des contrastes >= 7:1 sur le texte principal et >= 4,5:1 sur les boutons et textes secondaires, y compris dans **CKEditor 5**.

---

## 2. Gérer l'arbre de Contenus (`Content` / `Location`)

### Conteneurs vs Feuilles

- Seuls les types de contenus configurés en **Conteneur** (`folder`, `site_root`, `page`, `user_group`) affichent le chevron d'expansion `▸` et le bouton **`+ Nouveau contenu`**.
- Les types **Feuille** (`article`, `user`, `image`, `file`, `video`) ne peuvent recevoir aucun sous-contenu (contrôlé à la fois côté serveur et dans l'interface).

### Multi-placement (Locations multiples)

Un même `Content` peut être affiché dans plusieurs rubriques sans être dupliqué :

1. Sélectionnez le contenu dans l'arbre puis ouvrez l'onglet **Emplacements (Locations)**.
2. Copiez l'UUID `publicId` du dossier cible et collez-le dans le champ _UUID publicId parent cible_.
3. Cliquez sur **`+ Ajouter un emplacement secondaire`** (ou **`Déplacer ce sous-arbre`** pour un déplacement atomique anti-cycle).

### Visibilité & Suppression

- **Masquer / Réafficher** : masque le nœud et propage automatiquement l'état `invisible` à tous ses descendants (non visibles sur la Delivery API).
- **Supprimer** : si le contenu possède plusieurs `Locations`, seul l'emplacement courant est retiré ; s'il s'agit de son unique emplacement, le contenu est déplacé en corbeille. Les racines canoniques (`/1/`, `/1/2/`, `/1/3/`, `/1/4/`) sont protégées.

---

## 3. Versioning, Multi-langue (i18n) & Workflow éditorial

Depuis l'onglet **Versions, i18n & Workflow** d'un contenu :

1. **Brouillons immuables** : une version `PUBLISHED` ou `ARCHIVED` n'est jamais modifiée en place. Cliquez sur **Créer & éditer un nouveau brouillon** (ou **Restaurer en brouillon** depuis une ancienne version).
2. **Traductions multi-langues** : dans la vue d'édition du brouillon, basculez entre `fr-FR`, `en-US` ou ajoutez un code langue BCP 47 (ex. `de-DE`, `es-ES`). Les champs non traduisibles (`isTranslatable = false`) sont automatiquement synchronisés entre langues.
3. **Éditeur Texte Riche CKEditor 5** : tout HTML enregistré est vérifié côté serveur par le validateur `parse5` en liste blanche stricte (blocage XSS).
4. **Workflow & Programmation** :
   - Transitions disponibles : **Soumettre en revue** (`DRAFT → IN_REVIEW`), **Approuver** (`IN_REVIEW → APPROVED`), **Rejeter** (retour `DRAFT` avec commentaire tracé), **Publier maintenant**.
   - **Programmation UTC** : renseignez une date `Publier le` et/ou `Dépublier le`.
5. **Comparateur (Diff)** : sélectionnez deux numéros de version et cliquez sur **Calculer le Diff** pour voir chaque champ ajouté, modifié ou supprimé.

---

## 4. URLs canoniques & Redirections 301

Dans l'onglet **URLs & Redirections 301** d'une `Location` :

- Consultez l'URL canonique active par langue et l'historique des redirections `301`.
- Cliquez sur **`+ Définir une URL canonique`** pour personnaliser un chemin (ex. `/nouvelle-adresse`) : l'ancien chemin est automatiquement converti en redirection permanente `301` avec protection anti-boucle si vous réactivez un ancien chemin.

---

## 5. Médiathèque sécurisée (`/1/3/`)

1. Cliquez sur **Médias** dans la navigation supérieure.
2. Sélectionnez le dossier cible (ex. **Médias** `/1/3/` ou un sous-dossier).
3. Cliquez sur **`⬆ Téléverser un média`** :
   - Formats autorisés : JPEG, PNG, WebP, GIF, PDF, MP4, WebM (taille max 20 Mio).
   - **Sécurité automatique** : détection par _magic bytes_, rejet des SVG/HTML, ré-encodage `sharp` sans métadonnées EXIF, génération des variantes WebP `thumb_300` et `large_1200`, stockage sous clé UUID sur RustFS/S3 (ou dossier local hors webroot).

---

## 6. Types de contenus (`ContentTypes`)

Dans l'onglet **Types de contenus** :

- Consultez la liste des types, leurs champs et leur statut **Conteneur** / **Feuille**.
- Utilisez **Passer en Conteneur / Passer en Feuille** pour ajuster la capacité conteneur d'un type existant.
- Cliquez sur **`+ Nouveau type de contenu`** pour définir un nouveau modèle avec n'importe lequel des **20 FieldTypes officiels** (et ceux enregistrés par des plugins, ex. `seo.meta_tags`), ainsi qu'une liste optionnelle de types enfants autorisés (`allowedChildTypes`).

---

## 7. Sites, Designs & Journal d'audit

- **Sites & Designs** : créez plusieurs sites pointant sur différentes branches de l'arbre, créez des Designs hiérarchiques (chaîne de thèmes + surcharges de Design Tokens CSS validés), basculez le Design d'un site en 1 clic et inspectez les plugins chargés.
- **Journal d'audit** : filtrez les opérations immuables par statut (`SUCCESS`, `DENIED`, `FAILURE`) pour surveiller connexions, publications, changements de rôles et tentatives d'attaque bloquées.
