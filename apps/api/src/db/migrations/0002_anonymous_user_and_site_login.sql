-- =============================================================================
-- Migration 0002 : Utilisateur Anonyme sans session & Droit `site:login`
-- =============================================================================
-- Ajoute le drapeau `users.is_anonymous` avec un index unique partiel garantissant
-- qu'un seul utilisateur anonyme système peut exister dans la plateforme.
-- Cet utilisateur ne génère JAMAIS de session (aucun JWT ni refresh_token) mais
-- permet au PDP d'évaluer les droits de lecture publique du site web par défaut
-- (rôle `anonymous` attribué au groupe `Anonyme`, avec `site:login` limité à `content`).
-- =============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_single_anonymous
  ON users (is_anonymous)
  WHERE is_anonymous = TRUE;
