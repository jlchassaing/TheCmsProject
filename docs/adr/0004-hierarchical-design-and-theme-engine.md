# ADR-0004 : Moteur hiérarchique de Designs et Thèmes (`@cms/theme-engine`)

- **Statut** : Accepté
- **Date** : 2026-11-21
- **Décideurs** : Équipe TheCmsProject

## Contexte

Un CMS multi-sites et modulaire doit permettre de personnaliser entièrement l'apparence de chaque site (et du Back-office lui-même) :

- Tout `ContentType` (même créé dynamiquement) doit pouvoir s'afficher immédiatement via un thème par défaut et des templates de champs par défaut.
- Un site doit pouvoir combiner plusieurs thèmes appliqués de façon hiérarchique (héritage + surcharges partielles) via un concept de **Design**.
- Le Back-office doit lui-même utiliser un thème (`core.admin`) étendant le thème par défaut (`core.default`).
- Ce mécanisme ne doit introduire aucune faille de sécurité (SSTI, XSS, CSS Injection, RCE).

## Décision

Nous introduisons un moteur de Designs et Thèmes partagé (`@cms/theme-engine`) reposant sur :

1. **Séparation `Theme` / `Design`** :
   - Un **`Theme`** est un module TypeScript/React enregistré par allowlist (cœur ou plugin avec capacité `theme:register`) déclarant des Design Tokens et des templates lazy-loadés (`layout.*`, `content.*`, `field.*`, `ui.*`).
   - Un **`Design`** est une entité persistée en base (`designs`) associant une liste ordonnée de thèmes et des surcharges de tokens validées, affectable à un `Site` (`sites.design_id`) ou au Back-office (`target = 'admin'`).
2. **Thème par défaut universel (`core.default`)** toujours placé en fin de chaîne de résolution, garantissant un fallback complet pour n'importe quel `ContentType`, `FieldType` et composant d'interface.
3. **Thème Back-office (`core.admin`)** étendant explicitement `core.default` et consommé via le même moteur `@cms/theme-engine`.
4. **Sécurité stricte** : aucun upload de code/templates exécutables depuis l'interface d'administration ; validation Zod ultra-stricte des clés et valeurs de `token_overrides` (anti-CSS Injection) ; isolation par `ErrorBoundary` avec repli automatique.

## Conséquences

- **Positives** :
  - Zéro duplication entre thèmes (un thème enfant peut ne surcharger qu'un seul champ ou une palette de couleurs).
  - Unité architecturale entre Back-office React et Front public Next.js.
  - Compatibilité totale avec l'architecture modulaire par plugins (`theme:register`) et le multi-sites.
  - Aucun nouveau vecteur SSTI/RCE introduit.
- **Points d'attention** :
  - Maintenir une convention de nommage stricte et documentée des clés de templates (`content.*`, `field.*`, `layout.*`, `ui.*`) afin que les auteurs de thèmes et de plugins disposent d'un contrat stable (semver).
