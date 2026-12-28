# ADR-0001 : Stack technique TypeScript en monorepo (Fastify, Drizzle, PostgreSQL, React, Next.js)

- **Statut** : Accepté
- **Date** : 2026-11-21
- **Décideurs** : Équipe TheCmsProject

## Contexte

Nous construisons un CMS modulaire en écosystème JavaScript avec :

- Une séparation stricte entre Back-end, Back-office Admin et Front public.
- La sécurité comme priorité de premier ordre.
- Un modèle de contenu hiérarchique complexe (`Content` / `Location` en arbre de nœuds).
- Une extensibilité poussée par plugins.

## Décision

1. **Langage & Organisation** : **TypeScript en mode `strict`** au sein d'un **monorepo `pnpm workspaces`** (`apps/api`, `apps/admin`, `apps/web`, `packages/*`, `plugins/*`).
2. **Back-end** : **Fastify 5** + **Zod** (`fastify-type-provider-zod`) + **Drizzle ORM** + **PostgreSQL 16+** + **Valkey 9/BullMQ**.
3. **Back-office Admin** : **React 19 + Vite** + TanStack Router & Query + Tailwind CSS / Radix UI.
4. **Front public de référence** : **Next.js (App Router)** consommant exclusivement la Delivery API (SSR/ISR).

## Justification

- **TypeScript strict en monorepo** permet de partager les types métiers (`@cms/shared-types`), les schémas de validation (`@cms/validation`) et le `@cms/plugin-sdk` entre le serveur, l'admin et le front, éliminant les dérives de contrat et renforçant la sécurité de validation.
- **Fastify** offre un système natif de plugins encapsulés parfaitement aligné avec un CMS modulaire, une excellente performance et un écosystème sécurité mature (`helmet`, `rate-limit`, `cookie`, `cors`).
- **PostgreSQL + Drizzle ORM** donnent un contrôle fin sur le SQL indispensable pour les opérations d'arbre transactionnelles (`path_string`, index `varchar_pattern_ops`, verrous, requêtes récursives) et le stockage `JSONB` indexé.
- **React (Vite) + Next.js** garantissent une cohérence 100 % React tout en séparant physiquement l'outil éditorial (SPA riche avec arbre drag-and-drop et éditeur extensible) du site public (SSR/ISR, SEO, revalidation).

## Conséquences

- **Positives** : type-safety bout-en-bout, déploiement indépendant de `api`, `admin` et `web`, onboarding facilité, contrats de plugins rigoureux.
- **Points d'attention** : discipline stricte sur les frontières de packages (ne jamais importer de code serveur dans `apps/admin` ou `apps/web`, vérifié par ESLint/TSConfig).
