# ADR-0002 : Modèle découplé Content / Location en arbre avec Materialized Path

- **Statut** : Accepté
- **Date** : 2026-11-21
- **Décideurs** : Équipe TheCmsProject

## Contexte

Le CMS doit organiser tous les contenus dans un arbre de nœuds où :

- Une `Location` représente un nœud hiérarchique.
- Un `Content` peut être associé à **une ou plusieurs `Locations`** (multi-placement sans duplication).
- Des opérations fréquentes doivent être rapides et fiables : lecture des enfants, fil d'Ariane (breadcrumbs), requête de sous-arbre entier, **évaluation de permissions par sous-arbre**, déplacement de branches (`moveSubtree`), et multi-sites par sous-arbres racines.

## Options considérées

1. **Adjacency List pure (`parent_id` seul)** : simple à écrire, mais coûteuse en CTE récursives pour les vérifications de permissions par sous-arbre et le filtrage multi-sites à chaque requête.
2. **Nested Sets (`lft`/`rgt`)** : lectures rapides, mais écritures/déplacements très coûteux (verrouillage et réécriture massive de la table à chaque insertion ou déplacement).
3. **Closure Table** : lectures rapides, mais croissance quadratique en profondeur et maintenance plus lourde sur `moveSubtree`.
4. **Adjacency List + Materialized Path (`parent_id` + `path_string` + `depth`)** avec `id bigint` interne et `public_id uuid` externe _(retenue)_.

## Décision

Nous retenons le modèle **Adjacency List + Materialized Path** sur la table `locations` :

- `id bigint` (clé interne générée) utilisée pour construire un `path_string` compact (`/1/4/23/108/`), indexé avec `varchar_pattern_ops`.
- `public_id uuid` unique exposé systématiquement dans les API externes (Admin et Delivery) pour empêcher l'énumération séquentielle des nœuds.
- `contents.main_location_id` (FK différable) désigne l'emplacement canonique d'un contenu multi-placé.
- Double indicateur `hidden` (explicite) et `invisible` (calculé/propagé depuis les ancêtres) pour éviter des vérifications récursives d'ancêtres sur la Delivery API.

## Conséquences

- **Positives** :
  - Breadcrumbs en O(1) via parsing de `path_string`.
  - Filtrage par sous-arbre (permissions RBAC/ABAC et isolation Multi-sites) en un simple préfixe indexé (`path_string LIKE '/1/4/%'`).
  - Déplacement de sous-arbre (`moveSubtree`) en un seul `UPDATE` transactionnel sur le sous-arbre concerné uniquement.
  - Aucune exposition d'IDs séquentiels grâce à `public_id`.
- **Points d'attention** :
  - Les opérations `moveSubtree` et `hide`/`unhide` doivent obligatoirement passer par le `LocationTreeService` dans une transaction verrouillée afin de préserver les invariants (`path_string`, `depth`, `invisible`, absence de cycles).
