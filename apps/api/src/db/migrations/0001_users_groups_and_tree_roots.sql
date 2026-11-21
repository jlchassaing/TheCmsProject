-- =============================================================================
-- Migration 0001 : Utilisateurs/Groupes dans l'arbre (/1/2/) & Rôles de Groupes
-- =============================================================================
-- Relie les comptes d'authentification (`users`) à leur `Content` de type `user`
-- placé dans la branche `/1/2/` (section `users`), et permet d'associer des
-- `roles` aussi bien aux `user_group` qu'aux `users` individuellement.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS content_id UUID REFERENCES contents(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_content_id
  ON users (content_id)
  WHERE content_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS group_roles (
  group_content_id UUID NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_content_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_group_roles_role_id ON group_roles (role_id);
