# ADR-0003 : Architecture de sécurité par conception (Auth, RBAC/ABAC, Isolation API, Médias)

- **Statut** : Accepté
- **Date** : 2026-11-21
- **Décideurs** : Équipe TheCmsProject

## Contexte

Les CMS figurent parmi les cibles les plus exposées sur le web (XSS stocké, upload malveillant, contournement de permissions, fuite de brouillons, vol de session admin, SSRF via webhooks, RCE via plugins). La sécurité doit donc structurer l'architecture dès le premier commit.

## Décision

1. **Isolation stricte des surfaces API** :
   - `/api/v1/admin/*` : authentification obligatoire, CSRF protégé, `Cache-Control: no-store`, RBAC/ABAC strict.
   - `/api/v1/delivery/*` : lecture seule (`GET`), exclusivement contenus `PUBLISHED` et `Locations` visibles appartenant au sous-arbre du `Site` courant.
2. **Authentification moderne** :
   - Mots de passe hachés **Argon2id**.
   - Access Token JWT asymétrique court (10-15 min) en mémoire côté SPA (jamais en `localStorage`).
   - Refresh Token opaque en cookie `HttpOnly; Secure; SameSite=Strict`, stocké haché SHA-256 en BDD avec rotation et révocation de famille en cas de réutilisation.
   - 2FA **TOTP** natif (secret chiffré AES-256-GCM au repos) + rate limiting Valkey.
3. **Autorisations RBAC + ABAC centralisées** :
   - Modèle **Deny by default** évalué exclusivement côté serveur par un `PolicyDecisionPoint`, incluant les limitations de sous-arbre (`path_string`), `ContentType`, `Section`, langue et propriétaire.
4. **Contenus et Médias défensifs** :
   - Validation Zod `.strict()` sur toutes les entrées.
   - RichText stocké en AST JSON validé et/ou HTML purifié côté serveur.
   - Uploads vérifiés par _magic bytes_, SVG refusés par défaut, images ré-encodées via `sharp` (suppression EXIF), stockage hors webroot sous clé UUID.
5. **Gouvernance des Plugins** :
   - Chargement par allowlist serveur uniquement (pas d'upload/exécution dynamique de code depuis l'Admin) et système déclaratif de capacités.
6. **Traçabilité** :
   - Table `audit_logs` append-only pour toutes les actions sensibles.

## Conséquences

- **Positives** : réduction drastique de la surface d'attaque dès le MVP, conformité progressive à OWASP ASVS Niveau 2, testabilité automatisée des invariants de sécurité.
- **Points d'attention** : légère complexité initiale sur la gestion des sessions (rotation + CSRF) et des tests d'intégration, largement compensée par la robustesse à long terme.
