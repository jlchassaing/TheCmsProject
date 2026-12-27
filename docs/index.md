---
layout: home

hero:
  name: TheCmsProject
  text: CMS Headless modulaire & orienté sécurité
  tagline: TypeScript strict · Arbre découplé Content / Location · RBAC/ABAC · Designs hiérarchiques · Conformité RGAA AA & OWASP ASVS
  actions:
    - theme: brand
      text: Installer via paquets npm
      link: /guide/install-packages
    - theme: alt
      text: Démarrage Dev (Monorepo)
      link: /guide/installation
    - theme: alt
      text: Personnalisation
      link: /guide/customization

features:
  - title: Arbre découplé Content / Location
    details: Multi-placement natif sans duplication, types Conteneur vs Feuille, fil d’Ariane O(1) et benchmark vérifié à < 0,1 ms sur 50 000 nœuds PostgreSQL 16.
  - title: Sécurité par conception (OWASP ASVS)
    details: Argon2id, 2FA TOTP AES-256-GCM, rotation des Refresh Tokens, RBAC/ABAC par sous-arbre & groupes, utilisateur Anonyme sans session (site:login) et journal d’audit append-only.
  - title: Moteur hiérarchique de Thèmes & Designs
    details: Empilez plusieurs thèmes (core.admin-modern, acme.corporate) avec fallback universel garanti sur core.default, Dark Mode et conformité RGAA 4.1 Niveau AA.
  - title: 20 FieldTypes & CKEditor 5 extensible
    details: Validation dynamique Zod côté serveur, personnalisation des boutons/tableaux CKEditor 5 et assainissement HTML5 strict (parse5) anti-XSS.
  - title: Versioning, i18n, 301 & Workflow
    details: Brouillons isolés, diff champ par champ, restauration, traductions natives, redirections 301 sans boucle, workflow multi-étapes et médiathèque sécurisée (magic bytes + sharp + RustFS/S3).
  - title: Séparation stricte Front / Back & Plugins
    details: Admin API, Delivery API lecture seule cacheable (ETag), Front public Next.js App Router (SSR/ISR/Preview) et Plugin SDK à capacités déclaratives (seo-meta, webhook-revalidator anti-SSRF).
---
