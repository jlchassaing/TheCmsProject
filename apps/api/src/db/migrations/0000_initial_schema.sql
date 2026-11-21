-- =============================================================================
-- Migration 0000 : Schéma initial PostgreSQL de TheCmsProject
-- =============================================================================
-- Couvre : Sécurité (users, roles, policies, refresh_tokens, audit_logs),
--          Modèle Content/Location en arbre (Materialized Path + public_id UUID),
--          Designs & Thèmes hiérarchiques, Multi-sites, URL Aliases, Médias.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- --- 1. Sécurité & RBAC/ABAC ---

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL,
  password_hash TEXT NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret_encrypted TEXT,
  mfa_recovery_codes_hash JSONB NOT NULL DEFAULT '[]'::jsonb,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON users (email);

CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_identifier ON roles (identifier);

CREATE TABLE IF NOT EXISTS policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  module VARCHAR(64) NOT NULL,
  action VARCHAR(64) NOT NULL,
  limitations JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_policies_role_id ON policies (role_id);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL,
  family_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_token_id UUID,
  user_agent VARCHAR(512),
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_refresh_tokens_hash ON refresh_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens (family_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens (user_id);

-- SECURITY : Table append-only pour la traçabilité des opérations sensibles
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_ip VARCHAR(64),
  request_id VARCHAR(64),
  action VARCHAR(120) NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id VARCHAR(128),
  status VARCHAR(16) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_occurred_at ON audit_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action);

-- --- 2. Sections, ContentTypes & FieldDefinitions ---

CREATE TABLE IF NOT EXISTS sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sections_identifier ON sections (identifier);

CREATE TABLE IF NOT EXISTS content_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier VARCHAR(100) NOT NULL,
  name JSONB NOT NULL,
  description JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_container BOOLEAN NOT NULL DEFAULT FALSE,
  default_sort_field VARCHAR(50) NOT NULL DEFAULT 'priority',
  default_sort_order VARCHAR(4) NOT NULL DEFAULT 'ASC',
  allowed_child_types JSONB DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_types_identifier ON content_types (identifier);

CREATE TABLE IF NOT EXISTS field_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type_id UUID NOT NULL REFERENCES content_types(id) ON DELETE CASCADE,
  identifier VARCHAR(100) NOT NULL,
  field_type VARCHAR(100) NOT NULL,
  label JSONB NOT NULL,
  field_group VARCHAR(64) NOT NULL DEFAULT 'content',
  position INTEGER NOT NULL DEFAULT 0,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  is_translatable BOOLEAN NOT NULL DEFAULT TRUE,
  is_searchable BOOLEAN NOT NULL DEFAULT TRUE,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_field_definitions_type_ident
  ON field_definitions (content_type_id, identifier);
CREATE INDEX IF NOT EXISTS idx_field_definitions_content_type
  ON field_definitions (content_type_id);

-- --- 3. Contents, Versions, Translations & Arbre de Locations ---

CREATE TABLE IF NOT EXISTS contents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type_id UUID NOT NULL REFERENCES content_types(id) ON DELETE RESTRICT,
  section_id UUID NOT NULL REFERENCES sections(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  main_location_id BIGINT,
  current_version_no INTEGER NOT NULL DEFAULT 1,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  published_at TIMESTAMPTZ,
  modified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contents_content_type ON contents (content_type_id);
CREATE INDEX IF NOT EXISTS idx_contents_section ON contents (section_id);
CREATE INDEX IF NOT EXISTS idx_contents_status ON contents (status);

CREATE TABLE IF NOT EXISTS content_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id UUID NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  workflow_state VARCHAR(64) NOT NULL DEFAULT 'draft',
  creator_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  change_note TEXT NOT NULL DEFAULT '',
  publish_at TIMESTAMPTZ,
  unpublish_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_versions_content_no
  ON content_versions (content_id, version_no);
CREATE INDEX IF NOT EXISTS idx_content_versions_status ON content_versions (status);

CREATE TABLE IF NOT EXISTS content_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_version_id UUID NOT NULL REFERENCES content_versions(id) ON DELETE CASCADE,
  language_code VARCHAR(16) NOT NULL,
  name VARCHAR(255) NOT NULL,
  fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_translations_ver_lang
  ON content_translations (content_version_id, language_code);
CREATE INDEX IF NOT EXISTS idx_content_translations_fields_gin
  ON content_translations USING GIN (fields);

CREATE TABLE IF NOT EXISTS locations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id UUID NOT NULL DEFAULT gen_random_uuid(),
  parent_id BIGINT REFERENCES locations(id) ON DELETE CASCADE,
  content_id UUID NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  path_string VARCHAR(1024) NOT NULL,
  depth INTEGER NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 0,
  sort_field VARCHAR(50) NOT NULL DEFAULT 'priority',
  sort_order VARCHAR(4) NOT NULL DEFAULT 'ASC',
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  invisible BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_public_id ON locations (public_id);
-- INVARIANT : un même contenu ne peut apparaître deux fois sous le même parent
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_parent_content ON locations (parent_id, content_id);
-- INVARIANT : une seule racine dans l'arbre unique du CMS
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_single_root ON locations ((TRUE)) WHERE parent_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_locations_parent_id ON locations (parent_id);
CREATE INDEX IF NOT EXISTS idx_locations_content_id ON locations (content_id);
-- Performance : accélère `WHERE path_string LIKE '/1/2/%'` pour les sous-arbres et RBAC
CREATE INDEX IF NOT EXISTS idx_locations_path_pattern ON locations (path_string varchar_pattern_ops);

-- FK différable pour autoriser la création transactionnelle simultanée Content + Location
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_contents_main_location'
  ) THEN
    ALTER TABLE contents
      ADD CONSTRAINT fk_contents_main_location
      FOREIGN KEY (main_location_id) REFERENCES locations(id)
      ON DELETE SET NULL
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

-- --- 4. Designs, Sites & URL Aliases ---

CREATE TABLE IF NOT EXISTS designs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier VARCHAR(64) NOT NULL,
  name JSONB NOT NULL,
  description JSONB NOT NULL DEFAULT '{}'::jsonb,
  target VARCHAR(16) NOT NULL DEFAULT 'site',
  themes JSONB NOT NULL,
  token_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_designs_identifier ON designs (identifier);

CREATE TABLE IF NOT EXISTS sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  root_location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  design_id UUID NOT NULL REFERENCES designs(id) ON DELETE RESTRICT,
  hostnames JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_language VARCHAR(16) NOT NULL DEFAULT 'fr-FR',
  enabled_languages JSONB NOT NULL DEFAULT '["fr-FR"]'::jsonb,
  webhook_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sites_identifier ON sites (identifier);

CREATE TABLE IF NOT EXISTS url_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  language_code VARCHAR(16) NOT NULL,
  path VARCHAR(1024) NOT NULL,
  is_canonical BOOLEAN NOT NULL DEFAULT TRUE,
  redirect_status SMALLINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_url_aliases_site_lang_path
  ON url_aliases (site_id, language_code, path);
CREATE INDEX IF NOT EXISTS idx_url_aliases_location ON url_aliases (location_id);

-- --- 5. Médiathèque sécurisée ---

CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id UUID NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
  storage_provider VARCHAR(32) NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(128) NOT NULL,
  size_bytes BIGINT NOT NULL,
  sha256_checksum VARCHAR(64) NOT NULL,
  width INTEGER,
  height INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_media_assets_storage_key ON media_assets (storage_key);
CREATE INDEX IF NOT EXISTS idx_media_assets_content ON media_assets (content_id);

CREATE TABLE IF NOT EXISTS media_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  media_asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  variant_name VARCHAR(64) NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  mime_type VARCHAR(128) NOT NULL,
  width INTEGER,
  height INTEGER,
  size_bytes BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_media_variants_asset_name
  ON media_variants (media_asset_id, variant_name);
