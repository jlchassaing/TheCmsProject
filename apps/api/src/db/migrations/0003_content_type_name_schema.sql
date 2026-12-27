-- Migration 0003 : ajout du modèle de nommage dynamique (`name_schema`) sur `content_types`
-- Syntaxe supportée : combinaisons de champs (`<first_name> <last_name>`) et conditionnels (`<name|short_name>`).

ALTER TABLE content_types
  ADD COLUMN IF NOT EXISTS name_schema VARCHAR(255) NOT NULL DEFAULT '';

UPDATE content_types SET name_schema = '<name>'
  WHERE identifier IN ('folder', 'site_root', 'user_group') AND name_schema = '';

UPDATE content_types SET name_schema = '<display_name>'
  WHERE identifier = 'user' AND name_schema = '';

UPDATE content_types SET name_schema = '<title>'
  WHERE identifier IN ('article', 'image', 'file', 'video') AND name_schema = '';
