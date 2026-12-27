import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { LocalizedTextMap } from '@cms/shared-types';
import { users } from './security';

/**
 * Table `sections` — étiquettes transversales de cloisonnement (Standard, Médias, Privé...).
 */
export const sections = pgTable(
  'sections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    identifier: varchar('identifier', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_sections_identifier').on(table.identifier)],
);

/**
 * Table `content_types` — définitions des schémas de contenus (ex. `folder`, `article`, `page`).
 */
export const contentTypes = pgTable(
  'content_types',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    identifier: varchar('identifier', { length: 100 }).notNull(),
    name: jsonb('name').$type<LocalizedTextMap>().notNull(),
    description: jsonb('description').$type<LocalizedTextMap>().notNull().default({}),
    nameSchema: varchar('name_schema', { length: 255 }).notNull().default(''),
    isContainer: boolean('is_container').notNull().default(false),
    defaultSortField: varchar('default_sort_field', { length: 50 }).notNull().default('priority'),
    defaultSortOrder: varchar('default_sort_order', { length: 4 }).notNull().default('ASC'),
    allowedChildTypes: jsonb('allowed_child_types').$type<string[] | null>().default(null),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_content_types_identifier').on(table.identifier)],
);

/**
 * Table `field_definitions` — champs composant un `ContentType`.
 */
export const fieldDefinitions = pgTable(
  'field_definitions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contentTypeId: uuid('content_type_id')
      .notNull()
      .references(() => contentTypes.id, { onDelete: 'cascade' }),
    identifier: varchar('identifier', { length: 100 }).notNull(),
    fieldType: varchar('field_type', { length: 100 }).notNull(),
    label: jsonb('label').$type<LocalizedTextMap>().notNull(),
    fieldGroup: varchar('field_group', { length: 64 }).notNull().default('content'),
    position: integer('position').notNull().default(0),
    isRequired: boolean('is_required').notNull().default(false),
    isTranslatable: boolean('is_translatable').notNull().default(true),
    isSearchable: boolean('is_searchable').notNull().default(true),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    uniqueIndex('uq_field_definitions_type_ident').on(table.contentTypeId, table.identifier),
    index('idx_field_definitions_content_type').on(table.contentTypeId),
  ],
);

/**
 * Table `contents` — entité logique stable d'un contenu (associé à 1..N `Locations`).
 */
export const contents = pgTable(
  'contents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contentTypeId: uuid('content_type_id')
      .notNull()
      .references(() => contentTypes.id, { onDelete: 'restrict' }),
    sectionId: uuid('section_id')
      .notNull()
      .references(() => sections.id, { onDelete: 'restrict' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /**
     * Référence la `Location` principale canonique (contrainte FK différable posée en SQL
     * afin de permettre la création atomique simultanée Content + Location).
     */
    mainLocationId: bigint('main_location_id', { mode: 'bigint' }),
    currentVersionNo: integer('current_version_no').notNull().default(1),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    modifiedAt: timestamp('modified_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_contents_content_type').on(table.contentTypeId),
    index('idx_contents_section').on(table.sectionId),
    index('idx_contents_status').on(table.status),
  ],
);

/**
 * Table `content_versions` — historique versionné (`DRAFT`, `IN_REVIEW`, `APPROVED`, `PUBLISHED`, `ARCHIVED`).
 */
export const contentVersions = pgTable(
  'content_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contentId: uuid('content_id')
      .notNull()
      .references(() => contents.id, { onDelete: 'cascade' }),
    versionNo: integer('version_no').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    workflowState: varchar('workflow_state', { length: 64 }).notNull().default('draft'),
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    changeNote: text('change_note').notNull().default(''),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    unpublishAt: timestamp('unpublish_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_content_versions_content_no').on(table.contentId, table.versionNo),
    index('idx_content_versions_status').on(table.status),
  ],
);

/**
 * Table `content_translations` — valeurs validées des champs par `(version, langue)`.
 */
export const contentTranslations = pgTable(
  'content_translations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contentVersionId: uuid('content_version_id')
      .notNull()
      .references(() => contentVersions.id, { onDelete: 'cascade' }),
    languageCode: varchar('language_code', { length: 16 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    fields: jsonb('fields').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_content_translations_ver_lang').on(table.contentVersionId, table.languageCode),
  ],
);

/**
 * Table `locations` — arbre hiérarchique unique des nœuds (Adjacency List + Materialized Path).
 *
 * @security `id` (`bigint`) est purement interne pour un `path_string` compact (`/1/4/23/`) ;
 *           seul `publicId` (UUID) est exposé dans les API externes (anti-énumération).
 */
export const locations = pgTable(
  'locations',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    publicId: uuid('public_id').defaultRandom().notNull(),
    parentId: bigint('parent_id', { mode: 'bigint' }).references((): AnyPgColumn => locations.id, {
      onDelete: 'cascade',
    }),
    contentId: uuid('content_id')
      .notNull()
      .references(() => contents.id, { onDelete: 'cascade' }),
    pathString: varchar('path_string', { length: 1024 }).notNull(),
    depth: integer('depth').notNull().default(0),
    priority: integer('priority').notNull().default(0),
    sortField: varchar('sort_field', { length: 50 }).notNull().default('priority'),
    sortOrder: varchar('sort_order', { length: 4 }).notNull().default('ASC'),
    hidden: boolean('hidden').notNull().default(false),
    invisible: boolean('invisible').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_locations_public_id').on(table.publicId),
    uniqueIndex('uq_locations_parent_content').on(table.parentId, table.contentId),
    index('idx_locations_parent_id').on(table.parentId),
    index('idx_locations_content_id').on(table.contentId),
    index('idx_locations_path_pattern').on(sql`${table.pathString} varchar_pattern_ops`),
  ],
);

/**
 * Table `designs` — configurations hiérarchiques regroupant une chaîne ordonnée de thèmes.
 */
export const designs = pgTable(
  'designs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    identifier: varchar('identifier', { length: 64 }).notNull(),
    name: jsonb('name').$type<LocalizedTextMap>().notNull(),
    description: jsonb('description').$type<LocalizedTextMap>().notNull().default({}),
    target: varchar('target', { length: 16 }).notNull().default('site'),
    themes: jsonb('themes').$type<string[]>().notNull(),
    tokenOverrides: jsonb('token_overrides').$type<Record<string, string>>().notNull().default({}),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_designs_identifier').on(table.identifier)],
);

/**
 * Table `sites` — configuration multi-sites (chaque site pointe sur un sous-arbre et un `Design`).
 */
export const sites = pgTable(
  'sites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    identifier: varchar('identifier', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    rootLocationId: bigint('root_location_id', { mode: 'bigint' })
      .notNull()
      .references(() => locations.id, { onDelete: 'restrict' }),
    designId: uuid('design_id')
      .notNull()
      .references(() => designs.id, { onDelete: 'restrict' }),
    hostnames: jsonb('hostnames').$type<string[]>().notNull().default([]),
    defaultLanguage: varchar('default_language', { length: 16 }).notNull().default('fr-FR'),
    enabledLanguages: jsonb('enabled_languages').$type<string[]>().notNull().default(['fr-FR']),
    webhookConfig: jsonb('webhook_config').$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_sites_identifier').on(table.identifier)],
);

/**
 * Table `url_aliases` — routage sémantique localisé et redirections 301 historiques.
 */
export const urlAliases = pgTable(
  'url_aliases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    locationId: bigint('location_id', { mode: 'bigint' })
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    languageCode: varchar('language_code', { length: 16 }).notNull(),
    path: varchar('path', { length: 1024 }).notNull(),
    isCanonical: boolean('is_canonical').notNull().default(true),
    redirectStatus: smallint('redirect_status'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_url_aliases_site_lang_path').on(table.siteId, table.languageCode, table.path),
    index('idx_url_aliases_location').on(table.locationId),
  ],
);

/**
 * Table `media_assets` — fichiers binaires validés et stockés hors webroot sous clé UUID.
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contentId: uuid('content_id')
      .notNull()
      .references(() => contents.id, { onDelete: 'cascade' }),
    storageProvider: varchar('storage_provider', { length: 32 }).notNull(),
    storageKey: varchar('storage_key', { length: 255 }).notNull(),
    originalFilename: varchar('original_filename', { length: 255 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' }).notNull(),
    sha256Checksum: varchar('sha256_checksum', { length: 64 }).notNull(),
    width: integer('width'),
    height: integer('height'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_media_assets_storage_key').on(table.storageKey),
    index('idx_media_assets_content').on(table.contentId),
  ],
);

/**
 * Table `media_variants` — déclinaisons responsives générées (WebP/AVIF/thumbnails).
 */
export const mediaVariants = pgTable(
  'media_variants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    mediaAssetId: uuid('media_asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    variantName: varchar('variant_name', { length: 64 }).notNull(),
    storageKey: varchar('storage_key', { length: 255 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull(),
    width: integer('width'),
    height: integer('height'),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_media_variants_asset_name').on(table.mediaAssetId, table.variantName),
  ],
);
