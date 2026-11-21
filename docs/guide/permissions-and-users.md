# Droits, Groupes d'utilisateurs & Utilisateur Anonyme

**TheCmsProject** applique un modèle de sécurité **Deny by default** (RBAC + ABAC) évalué systématiquement côté serveur par le `PolicyDecisionPoint`.

---

## 1. Modules, Fonctions et Limitations

Chaque fonctionnalité du CMS est découpée en une paire **`module:fonction`** (catalogue disponible via `GET /api/v1/admin/modules`) :

| Module                                                       | Fonctions principales                            | Exemples de limitations ABAC                                           |
| :----------------------------------------------------------- | :----------------------------------------------- | :--------------------------------------------------------------------- |
| `content`                                                    | `read`, `create`, `edit`, `publish`, `delete`    | `subtreePaths`, `contentTypes`, `sectionIds`, `languages`, `ownerOnly` |
| `location`                                                   | `read`, `create_child`, `move`, `hide`, `delete` | `subtreePaths`, `contentTypes`, `sectionIds`                           |
| `media`                                                      | `read`, `upload`, `delete`                       | `subtreePaths`, `sectionIds`, `ownerOnly`                              |
| `site`                                                       | **`login`**, `read`, `configure`                 | `sectionIds`, `subtreePaths`, `languages`                              |
| `workflow`                                                   | `submit`, `approve`                              | `subtreePaths`, `contentTypes`, `sectionIds`                           |
| `user`, `role`, `section`, `content_type`, `design`, `audit` | `read`, `manage` / `assign`                      | `subtreePaths` (sur `user`)                                            |

> **Anti-élévation de privilèges** : un administrateur ne peut jamais créer un rôle ni attribuer une politique dépassant son propre périmètre d'autorisations.

---

## 2. Arbre des Utilisateurs (`/1/2/`) & Héritage de rôles par groupe

Les groupes (`user_group`) et utilisateurs (`user`) vivent dans la section **`users`** sous le nœud 2 (`/1/2/`) :

```
/1/2/ Utilisateurs (user_group)
├── Administrateurs (rôle: super_admin)
│   └── Super Administrateur (user)
├── Éditeurs (rôle: editor)
└── Anonyme (rôle: anonymous)
    └── Anonyme (user, is_anonymous = true)
```

- Un rôle peut être associé **à un groupe** (`group_roles`) **ou directement à un utilisateur** (`user_roles`).
- Tout utilisateur placé dans un groupe (ou sous-groupe) **hérite automatiquement** de tous les rôles de ses groupes ancêtres.
- Si vous déplacez un utilisateur d'un groupe vers un autre dans l'onglet **Utilisateurs**, ses droits sont recalculés immédiatement à la requête suivante.

---

## 3. L'utilisateur système `Anonyme` (sans session) et `site:login`

L'accès public au site web est entièrement gouverné par le même moteur de droits :

1. **Rôle `anonymous`** : contient par défaut les politiques **`site:login`**, **`content:read`** et **`location:read`** avec une **limitation sur la section `content`**.
2. **Groupe `Anonyme`** : porte le rôle `anonymous` et contient l'utilisateur **`Anonyme`** (`anonymous@cms.local`, `is_anonymous = true`).
3. **Invariant de sécurité — Zéro session** :
   - Un index unique partiel PostgreSQL (`uq_users_single_anonymous`) garantit qu'un **seul** compte anonyme peut exister.
   - Toute tentative de connexion (`/auth/login`), rafraîchissement (`/auth/refresh`) ou ouverture de session JWT sur ce compte est **strictement rejetée** et tracée (`auth.anonymous_session_blocked`).
   - La **Public Delivery API** (`/api/v1/delivery/*`) résout cet acteur sans session via `AuthService.resolveAnonymousActor()` et vérifie ses droits sur la section `content` via le `PolicyDecisionPoint`.
   - Conséquence : si vous créez une section privée (ex. `extranet`), l'utilisateur anonyme ne pourra jamais y accéder sans qu'un rôle ne l'y autorise explicitement.
