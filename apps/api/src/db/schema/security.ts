import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { PolicyLimitations } from '@cms/shared-types';

/**
 * Table `users` — comptes utilisateurs du Back-office et administrateurs.
 *
 * @security Les mots de passe sont stockés exclusivement hachés en Argon2id (`passwordHash`).
 *           Le secret 2FA TOTP (`mfaSecretEncrypted`) est chiffré au repos en AES-256-GCM.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Lien optionnel vers le `Content` de type `user` placé dans `/1/2/` (section `users`). */
    contentId: uuid('content_id'),
    email: varchar('email', { length: 255 }).notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: varchar('display_name', { length: 120 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    /**
     * `true` uniquement pour l'utilisateur système `anonymous`.
     *
     * @security L'utilisateur anonyme est l'unique compte qui ne génère JAMAIS de session
     *           (ni JWT, ni refresh token) ; ses droits hérités du groupe `Anonyme` gouvernent
     *           l'accès public au site web.
     */
    isAnonymous: boolean('is_anonymous').notNull().default(false),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    mfaSecretEncrypted: text('mfa_secret_encrypted'),
    mfaRecoveryCodesHash: jsonb('mfa_recovery_codes_hash').$type<string[]>().notNull().default([]),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_users_email').on(table.email)],
);

/**
 * Table `roles` — regroupements nommés de politiques RBAC/ABAC.
 */
export const roles = pgTable(
  'roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    identifier: varchar('identifier', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description').notNull().default(''),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_roles_identifier').on(table.identifier)],
);

/**
 * Table `policies` — politiques élémentaires `(module, action, limitations)` d'un rôle.
 */
export const policies = pgTable(
  'policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    module: varchar('module', { length: 64 }).notNull(),
    action: varchar('action', { length: 64 }).notNull(),
    limitations: jsonb('limitations').$type<PolicyLimitations>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_policies_role_id').on(table.roleId)],
);

/**
 * Table de jointure `user_roles` — attribution directe N-N des rôles aux utilisateurs.
 */
export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);

/**
 * Table de jointure `group_roles` — attribution N-N des rôles aux groupes d'utilisateurs
 * (`Content` de type `user_group` placés sous le nœud `/1/2/`).
 *
 * Tous les utilisateurs placés dans le sous-arbre d'un groupe héritent de ses rôles.
 */
export const groupRoles = pgTable(
  'group_roles',
  {
    groupContentId: uuid('group_content_id').notNull(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.groupContentId, table.roleId] }),
    index('idx_group_roles_role_id').on(table.roleId),
  ],
);

/**
 * Table `refresh_tokens` — suivi serveur des sessions avec rotation et détection de vol.
 *
 * @security Seul le hash SHA-256 du jeton opaque est stocké (`tokenHash`).
 *           La colonne `familyId` permet la révocation immédiate de toute la famille
 *           si un jeton déjà révoqué est représenté.
 */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    familyId: uuid('family_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedByTokenId: uuid('replaced_by_token_id'),
    userAgent: varchar('user_agent', { length: 512 }),
    ipAddress: varchar('ip_address', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_refresh_tokens_hash').on(table.tokenHash),
    index('idx_refresh_tokens_family').on(table.familyId),
    index('idx_refresh_tokens_user').on(table.userId),
  ],
);

/**
 * Table `audit_logs` — journal d'audit immuable (append-only) de toutes les opérations sensibles.
 *
 * @security Aucune opération UPDATE/DELETE n'est autorisée côté applicatif sur cette table.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigint('id', { mode: 'bigint' }).generatedAlwaysAsIdentity().primaryKey(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorIp: varchar('actor_ip', { length: 64 }),
    requestId: varchar('request_id', { length: 64 }),
    action: varchar('action', { length: 120 }).notNull(),
    targetType: varchar('target_type', { length: 64 }).notNull(),
    targetId: varchar('target_id', { length: 128 }),
    status: varchar('status', { length: 16 }).notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    index('idx_audit_logs_occurred_at').on(table.occurredAt),
    index('idx_audit_logs_actor').on(table.actorUserId),
    index('idx_audit_logs_action').on(table.action),
  ],
);
