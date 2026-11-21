# 06 — Conventions de Développement, Documentation & Qualité

Ce document établit les standards obligatoires pour toute contribution au dépôt **TheCmsProject**, avec deux priorités absolues : **sécurité** et **lisibilité/documentation durable**.

---

## 1. Politique de commentaires et de documentation du code

> **Règle d'or** : tout code livré doit être immédiatement compréhensible par un développeur arrivant sur le projet, sans avoir à deviner les invariants métier ou de sécurité.

### 1.1 TSDoc obligatoire

Tout symbole exporté (classes, fonctions, services, hooks React, types/interfaces publics, schémas Zod, constantes de configuration) **doit** comporter un bloc **TSDoc** précisant :

- Le rôle métier du symbole.
- Les paramètres (`@param`) et la valeur de retour (`@returns`).
- Les erreurs métier ou de sécurité susceptibles d'être levées (`@throws`).
- Les préconditions de sécurité si applicables (ex. `@security Requiert la permission location:move sur source et destination`).

Exemple de référence :

```typescript
/**
 * Déplace un nœud `Location` et l'ensemble de son sous-arbre vers un nouveau parent.
 *
 * Recalcule atomiquement les `path_string`, profondeurs, états `invisible` et
 * génère les redirections 301 pour les anciens URL alias canoniques.
 *
 * @security Vérifie `location:move` sur la source et `location:create_child` sur la cible.
 *           Rejette tout déplacement créant un cycle hiérarchique.
 * @param actor - Utilisateur authentifié initiant l'opération.
 * @param sourcePublicId - UUID public de la `Location` à déplacer.
 * @param targetParentPublicId - UUID public de la nouvelle `Location` parente.
 * @returns La `Location` déplacée avec son nouveau chemin.
 * @throws {ForbiddenError} Si les politiques RBAC/ABAC ne couvrent pas source et destination.
 * @throws {DomainConflictError} Si la cible est un descendant de la source (cycle) ou refuse ce ContentType.
 */
export async function moveLocationSubtree(
  actor: AuthenticatedActor,
  sourcePublicId: string,
  targetParentPublicId: string,
): Promise<LocationDto> {
  // ...
}
```

### 1.2 Commentaires inline

- Expliquer **le pourquoi** (choix d'algorithme, contrainte PostgreSQL, contournement d'un piège de sécurité) plutôt que paraphraser une ligne évidente.
- Baliser les invariants critiques avec un préfixe clair :
  - `// SECURITY:` — invariant de sécurité à ne jamais retirer sans revue.
  - `// INVARIANT:` — règle d'intégrité métier (ex. unicité de la racine de l'arbre).

### 1.3 Documentation d'architecture (ADR)

Toute décision technique structurante (changement de librairie critique, évolution du modèle d'arbre, modification de la stratégie d'authentification ou du Plugin SDK) doit faire l'objet d'un **Architecture Decision Record** dans `docs/adr/NNNN-titre-court.md`.

---

## 2. Standards TypeScript & Qualité de code

- **Configuration TypeScript stricte** activée dans tous les packages :
  - `"strict": true`
  - `"noUncheckedIndexedAccess": true`
  - `"exactOptionalPropertyTypes": true`
  - `"noImplicitReturns": true`
  - `"noFallthroughCasesInSwitch": true`
- **Zéro `any`** : utiliser `unknown` suivi d'un rétrécissement de type (validation Zod ou type guard).
- **Gestion d'erreurs typée** : utiliser des classes d'erreurs domaine dédiées (`ValidationError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `DomainConflictError`) mappées de manière centralisée vers les codes HTTP (format **RFC 9457 Problem Details**).
- **Formatage et lint automatisés** : ESLint (flat config + règles TypeScript strictes + plugin sécurité) et Prettier vérifiés en pre-commit et en CI.

---

## 3. Conventions Git et Workflow de Pull Request

### 3.1 Branches

- `main` : toujours déployable, protégée (PR + CI verte obligatoires).
- Branches courtes issues de `main` :
  - `feat/<issue-id>-description-courte`
  - `fix/<issue-id>-description-courte`
  - `sec/<issue-id>-description-courte` (correctifs ou renforcements sécurité)
  - `docs/<issue-id>-description-courte`
  - `chore/<issue-id>-description-courte`

### 3.2 Conventional Commits

Format obligatoire : `<type>(<scope>): <message>`

- Types autorisés : `feat`, `fix`, `sec`, `docs`, `refactor`, `test`, `chore`, `ci`, `perf`.
- Scopes recommandés : `api`, `admin`, `web`, `db`, `auth`, `rbac`, `tree`, `media`, `plugins`, `docs`, `ci`.
- Référencer l'issue GitHub concernée (`Closes #12` ou `Refs #12`).

### 3.3 Checklist obligatoire de Pull Request (Definition of Done)

Avant tout merge sur `main`, chaque PR doit valider :

- [ ] **Fonctionnel** : tous les critères d'acceptation de l'issue sont couverts.
- [ ] **Sécurité** :
  - [ ] Entrées validées par schéma Zod strict.
  - [ ] Permissions RBAC/ABAC vérifiées côté serveur (pas seulement masquées en UI).
  - [ ] Aucun secret, token ou donnée sensible en dur ou dans les logs.
  - [ ] Protection anti-XSS / SQLi / IDOR / CSRF vérifiée pour la fonctionnalité.
- [ ] **Documentation & Commentaires** :
  - [ ] TSDoc présent sur tous les symboles exportés.
  - [ ] Documentation `docs/` et OpenAPI mises à jour si le contrat évolue.
  - [ ] ADR rédigé si une décision structurante a été prise.
- [ ] **Tests & CI** :
  - [ ] Tests unitaires et/ou d'intégration ajoutés (incluant les cas d'erreur et de refus `403`).
  - [ ] Lint, typecheck (`tsc --noEmit`), build et suite de tests verts.

---

## 4. Stratégie de tests

| Niveau                    | Outil                                          | Périmètre et exigences                                                                                                                                                                                                                |
| :------------------------ | :--------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Unitaire**              | Vitest                                         | Logique pure : validation Zod, moteur d'évaluation RBAC/ABAC, sanitizers, helpers de chemin d'arbre, machines d'état workflow.                                                                                                        |
| **Intégration API + BDD** | Vitest + Fastify `.inject()` + PostgreSQL réel | Flux complets sur vraie base PostgreSQL : création/déplacement de sous-arbres, propagation `hidden`/`invisible`, transactions, versioning, isolation multi-sites.                                                                     |
| **Sécurité dédiée**       | Suite Vitest `*.security.test.ts`              | Tentatives d'IDOR, accès hors sous-arbre autorisé, payloads XSS dans RichText, uploads malveillants (faux MIME, SVG, path traversal), réutilisation de refresh token révoqué, contournement Delivery API sur brouillons/nœuds cachés. |
| **End-to-End (E2E)**      | Playwright                                     | Parcours critiques Back-office (login + 2FA, création/édition/publication dans l'arbre) et rendu Front public Next.js.                                                                                                                |
