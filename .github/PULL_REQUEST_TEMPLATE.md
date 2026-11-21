## Description

<!-- Décrivez brièvement les changements apportés et leur motivation. -->

Closes #

## Type de changement

- [ ] `feat` — Nouvelle fonctionnalité
- [ ] `fix` — Correction de bug
- [ ] `sec` — Renforcement ou correctif de sécurité
- [ ] `docs` — Documentation / ADR
- [ ] `refactor` / `chore` / `ci`

## Checklist Sécurité (Obligatoire)

- [ ] Toutes les entrées API sont validées par un schéma Zod strict.
- [ ] Les autorisations RBAC/ABAC sont vérifiées côté serveur (`PolicyDecisionPoint`), y compris les limitations par sous-arbre de `Location`.
- [ ] Aucun risque introduit d'IDOR, XSS, CSRF, SSRF, SQLi ou Path Traversal.
- [ ] Aucun secret, mot de passe ou jeton n'est exposé dans le code ou dans les logs.
- [ ] Les actions sensibles écrivent une entrée dans `audit_logs`.

## Checklist Documentation & Qualité (Obligatoire)

- [ ] Tous les symboles exportés disposent d'un bloc TSDoc complet (`@param`, `@returns`, `@throws`, `@security`).
- [ ] Les invariants critiques sont commentés (`// SECURITY:`, `// INVARIANT:`).
- [ ] La documentation (`docs/`, OpenAPI, ADR si applicable) est à jour.
- [ ] Les tests unitaires, d'intégration et de sécurité (incluant les cas `403`/refus) passent.
