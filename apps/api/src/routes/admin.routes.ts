import fastifyMultipart from '@fastify/multipart';
import { asc } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createDefaultFieldTypeRegistry, type FieldTypeRegistry } from '@cms/field-types';
import { PluginManager, type CmsPlugin, type FieldTypeDefinition } from '@cms/plugin-sdk';
import { seoMetaPlugin } from '@cms/plugin-seo-meta';
import type { AuthenticatedActor } from '@cms/shared-types';
import {
  designTokenOverridesSchema,
  locationPathStringSchema,
  namespacedIdentifierSchema,
  simpleIdentifierSchema,
  uuidSchema,
} from '@cms/validation';
import { resolveAllowedAdminOrigins } from '../app';
import type { ApiEnv } from '../config/env';
import type { CmsDatabase } from '../db/client';
import { policies, roles, sections, users } from '../db/schema/index';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../errors/domain-errors';
import { AuthService } from '../modules/auth/auth.service';
import { ContentTypeService } from '../modules/content-types/content-type.service';
import { signPreviewToken } from '../modules/delivery/delivery.service';
import { UrlAliasService } from '../modules/i18n/url-alias.service';
import { LocationTreeService } from '../modules/locations/location-tree.service';
import { MAX_MEDIA_UPLOAD_BYTES, MediaService } from '../modules/media/media.service';
import { createStorageAdapter } from '../modules/media/storage.adapter';
import { RbacService } from '../modules/rbac/rbac.service';
import { SiteDesignService } from '../modules/sites/site-design.service';
import { ContentVersioningService } from '../modules/versioning/versioning.service';
import { WorkflowService } from '../modules/workflow/workflow.service';
import { AuditService } from '../security/audit';
import { verifyAccessToken } from '../security/crypto';
import { CORE_PERMISSION_MODULES } from '../security/modules-registry';
import { PolicyDecisionPoint } from '../security/pdp';

/** Nom du cookie sécurisé transportant le Refresh Token opaque. */
const REFRESH_COOKIE_NAME = 'cms_refresh_token';

/** Schéma Zod d'une politique RBAC/ABAC. */
const policyInputSchema = z
  .object({
    module: z.string().min(1).max(64),
    action: z.string().min(1).max(64),
    limitations: z
      .object({
        subtreePaths: z.array(locationPathStringSchema).optional(),
        contentTypes: z.array(simpleIdentifierSchema).optional(),
        sectionIds: z.array(uuidSchema).optional(),
        languages: z.array(z.string().min(2).max(16)).optional(),
        ownerOnly: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/** Dépose le cookie Refresh Token avec les attributs de sécurité maximaux. */
function setRefreshCookie(reply: FastifyReply, env: ApiEnv, refreshToken: string): void {
  reply.setCookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/v1/admin/auth',
    maxAge: 7 * 24 * 60 * 60,
  });
}

/** Vérifie l'en-tête Origin contre les origines Admin autorisées sur les mutations authentifiées par cookie (anti-CSRF). */
function assertTrustedAdminOrigin(request: FastifyRequest, env: ApiEnv): void {
  const origin = request.headers.origin;
  const allowed = resolveAllowedAdminOrigins(env);
  if (origin && !allowed.includes(origin)) {
    throw new ForbiddenError('Origine HTTP non autorisée (protection CSRF).');
  }
}

/**
 * Exécute une sous-requête BFF en retournant `fallback` uniquement si l'acteur n'a pas
 * la permission RBAC (`ForbiddenError`), tout en propageant les autres erreurs (DB, 401, etc.).
 */
export async function orFallbackOnForbidden<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return fallback;
    }
    throw error;
  }
}

/**
 * Enregistre l'ensemble des routes métier M1 de l'Admin Management API (`/api/v1/admin/*`).
 *
 * Couvre :
 * - Authentification, rotation Refresh Token, 2FA TOTP (`/auth/*`)
 * - Catalogue `FieldTypes` & CRUD `ContentTypes` (`/field-types`, `/content-types`)
 * - Création `Content` + multi-placement + opérations d'arbre `Locations` (`/contents`, `/locations`)
 * - Gestion RBAC Rôles & Utilisateurs (`/roles`, `/users`)
 * - Consultation du journal d'audit immuable (`/audit-logs`)
 *
 * @security Toutes les routes (hors `/auth/login`, `/auth/refresh`, `/auth/logout`) exigent un
 *           Access Token JWT valide et évaluent les politiques via `PolicyDecisionPoint`.
 */
export async function registerAdminRoutes(
  adminApp: FastifyInstance,
  deps: {
    readonly db: CmsDatabase;
    readonly env: ApiEnv;
    readonly fieldTypes?: FieldTypeRegistry;
    readonly extraFieldTypes?: readonly FieldTypeDefinition[];
    readonly plugins?: readonly {
      readonly plugin: CmsPlugin;
      readonly config?: Record<string, unknown>;
    }[];
  },
): Promise<void> {
  const app = adminApp.withTypeProvider<ZodTypeProvider>();
  await adminApp.register(fastifyMultipart, {
    limits: {
      fileSize: MAX_MEDIA_UPLOAD_BYTES,
      files: 1,
      fields: 10,
    },
  });

  const pdp = new PolicyDecisionPoint();
  const audit = new AuditService(deps.db);
  const fieldTypes = deps.fieldTypes ?? createDefaultFieldTypeRegistry();
  const pluginManager = new PluginManager();
  await pluginManager.register(seoMetaPlugin);
  for (const entry of deps.plugins ?? []) {
    await pluginManager.register(entry.plugin, entry.config);
  }
  for (const pluginFt of pluginManager.getRegisteredFieldTypes()) {
    fieldTypes.register(pluginFt);
  }
  for (const customFt of deps.extraFieldTypes ?? []) {
    fieldTypes.register(customFt);
  }
  const authService = new AuthService(deps.db, deps.env, audit);
  const contentTypeService = new ContentTypeService(deps.db, pdp, fieldTypes, audit);
  const locationTreeService = new LocationTreeService(deps.db, pdp, fieldTypes, audit);
  const rbacService = new RbacService(deps.db, pdp, audit);
  const siteDesignService = new SiteDesignService(deps.db, pdp, audit);
  const urlAliasService = new UrlAliasService(deps.db, pdp, audit);
  const versioningService = new ContentVersioningService(
    deps.db,
    pdp,
    fieldTypes,
    urlAliasService,
    audit,
  );
  const workflowService = new WorkflowService(deps.db, pdp, versioningService, audit);
  const mediaService = new MediaService(deps.db, pdp, createStorageAdapter(deps.env), audit);

  /** Extrait et résout l'acteur authentifié depuis le header `Authorization: Bearer <jwt>`. */
  const requireActor = async (request: FastifyRequest): Promise<AuthenticatedActor> => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Jeton Bearer manquant.');
    }
    const token = authHeader.slice('Bearer '.length).trim();
    try {
      const claims = await verifyAccessToken(token, deps.env.JWT_SIGNING_SECRET);
      return await authService.resolveActor(claims.userId, claims.mfaVerified);
    } catch (error) {
      if (error instanceof ForbiddenError) {
        throw error;
      }
      throw new UnauthorizedError('Jeton d’accès invalide ou expiré.');
    }
  };

  // --- 1. Authentification & 2FA ---

  app.post(
    '/auth/login',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Connexion Admin (Argon2id + 2FA TOTP optionnelle)',
        body: z
          .object({
            email: z.string().email().max(255),
            password: z.string().min(1).max(128),
            totpCode: z.string().min(6).max(16).optional(),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const loginPayload = {
        email: request.body.email,
        password: request.body.password,
        ...(request.body.totpCode !== undefined ? { totpCode: request.body.totpCode } : {}),
      };
      const session = await authService.login(loginPayload, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
        requestId: request.id,
      });
      setRefreshCookie(reply, deps.env, session.refreshToken);
      return {
        accessToken: session.accessToken,
        expiresInSeconds: session.expiresInSeconds,
        user: session.user,
      };
    },
  );

  app.post(
    '/auth/refresh',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Rotation sécurisée du Refresh Token (cookie HttpOnly)',
      },
    },
    async (request, reply) => {
      assertTrustedAdminOrigin(request, deps.env);
      const rawRefresh = request.cookies[REFRESH_COOKIE_NAME];
      if (!rawRefresh) {
        throw new UnauthorizedError('Cookie de rafraîchissement manquant.');
      }
      const session = await authService.refresh(rawRefresh, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
        requestId: request.id,
      });
      setRefreshCookie(reply, deps.env, session.refreshToken);
      return {
        accessToken: session.accessToken,
        expiresInSeconds: session.expiresInSeconds,
        user: session.user,
      };
    },
  );

  app.post(
    '/auth/logout',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Déconnexion et révocation de la famille de sessions',
      },
    },
    async (request, reply) => {
      assertTrustedAdminOrigin(request, deps.env);
      const rawRefresh = request.cookies[REFRESH_COOKIE_NAME];
      await authService.logout(rawRefresh, {
        ip: request.ip,
        requestId: request.id,
      });
      reply.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/v1/admin/auth' });
      return reply.status(204).send();
    },
  );

  app.get(
    '/auth/me',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Identité et politiques actives de l’utilisateur connecté',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return actor;
    },
  );

  app.post(
    '/auth/mfa/setup',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Initie l’enrôlement 2FA TOTP et génère les codes de secours',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return authService.initiateMfaSetup(actor, { ip: request.ip, requestId: request.id });
    },
  );

  app.post(
    '/auth/mfa/confirm',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Confirme et active la 2FA TOTP avec un code à 6 chiffres',
        body: z.object({ totpCode: z.string().regex(/^\d{6}$/) }).strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      await authService.confirmMfaSetup(actor, request.body.totpCode, {
        ip: request.ip,
        requestId: request.id,
      });
      return reply.status(204).send();
    },
  );

  // --- 2. FieldTypes & ContentTypes ---

  app.get(
    '/field-types',
    {
      schema: {
        tags: ['ContentTypes'],
        summary: 'Liste les identifiants de FieldTypes enregistrés',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'content_type', action: 'read' });
      return {
        fieldTypes: fieldTypes.listIdentifiers(),
        fieldTypeLabels: fieldTypes.listLabels(),
      };
    },
  );

  app.get(
    '/content-types',
    {
      schema: { tags: ['ContentTypes'], summary: 'Liste tous les ContentTypes et leurs champs' },
    },
    async (request) => {
      const actor = await requireActor(request);
      return contentTypeService.list(actor);
    },
  );

  const fieldDefinitionInputSchema = z
    .object({
      identifier: simpleIdentifierSchema,
      fieldType: z.string().min(3).max(100),
      label: z.record(z.string(), z.string().min(1).max(120)),
      fieldGroup: z.string().min(1).max(64).optional(),
      position: z.number().int().min(0).optional(),
      isRequired: z.boolean().optional(),
      isTranslatable: z.boolean().optional(),
      isSearchable: z.boolean().optional(),
      settings: z.record(z.string(), z.unknown()).optional(),
    })
    .strict();

  const mapFieldDefinitionInput = (f: z.infer<typeof fieldDefinitionInputSchema>) => ({
    identifier: f.identifier,
    fieldType: f.fieldType,
    label: f.label,
    ...(f.fieldGroup !== undefined ? { fieldGroup: f.fieldGroup } : {}),
    ...(f.position !== undefined ? { position: f.position } : {}),
    ...(f.isRequired !== undefined ? { isRequired: f.isRequired } : {}),
    ...(f.isTranslatable !== undefined ? { isTranslatable: f.isTranslatable } : {}),
    ...(f.isSearchable !== undefined ? { isSearchable: f.isSearchable } : {}),
    ...(f.settings !== undefined ? { settings: f.settings } : {}),
  });

  app.post(
    '/content-types',
    {
      schema: {
        tags: ['ContentTypes'],
        summary: 'Crée un ContentType et ses FieldDefinitions',
        body: z
          .object({
            identifier: simpleIdentifierSchema,
            name: z.record(z.string(), z.string().min(1).max(120)),
            description: z.record(z.string(), z.string().max(500)).optional(),
            nameSchema: z.string().trim().max(255).optional(),
            isContainer: z.boolean().optional(),
            allowedChildTypes: z.array(simpleIdentifierSchema).nullable().optional(),
            fields: z.array(fieldDefinitionInputSchema),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const created = await contentTypeService.create(
        actor,
        {
          identifier: request.body.identifier,
          name: request.body.name,
          ...(request.body.description !== undefined
            ? { description: request.body.description }
            : {}),
          ...(request.body.nameSchema !== undefined ? { nameSchema: request.body.nameSchema } : {}),
          ...(request.body.isContainer !== undefined
            ? { isContainer: request.body.isContainer }
            : {}),
          ...(request.body.allowedChildTypes !== undefined
            ? { allowedChildTypes: request.body.allowedChildTypes }
            : {}),
          fields: request.body.fields.map(mapFieldDefinitionInput),
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(created);
    },
  );

  app.patch(
    '/content-types/:identifier',
    {
      schema: {
        tags: ['ContentTypes'],
        summary:
          'Met à jour un ContentType (nom, description, modèle de nommage, capacités conteneur et définitions de champs)',
        params: z.object({ identifier: simpleIdentifierSchema }),
        body: z
          .object({
            name: z.record(z.string(), z.string().min(1).max(120)).optional(),
            description: z.record(z.string(), z.string().max(500)).optional(),
            nameSchema: z.string().trim().max(255).optional(),
            isContainer: z.boolean().optional(),
            allowedChildTypes: z.array(simpleIdentifierSchema).nullable().optional(),
            fields: z.array(fieldDefinitionInputSchema).optional(),
          })
          .strict()
          .refine((body) => Object.keys(body).length > 0, {
            message: 'Au moins une propriété à mettre à jour est requise.',
          }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return contentTypeService.update(
        actor,
        request.params.identifier,
        {
          ...(request.body.name !== undefined ? { name: request.body.name } : {}),
          ...(request.body.description !== undefined
            ? { description: request.body.description }
            : {}),
          ...(request.body.nameSchema !== undefined ? { nameSchema: request.body.nameSchema } : {}),
          ...(request.body.isContainer !== undefined
            ? { isContainer: request.body.isContainer }
            : {}),
          ...(request.body.allowedChildTypes !== undefined
            ? { allowedChildTypes: request.body.allowedChildTypes }
            : {}),
          ...(request.body.fields !== undefined
            ? { fields: request.body.fields.map(mapFieldDefinitionInput) }
            : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.delete(
    '/content-types/:identifier',
    {
      schema: {
        tags: ['ContentTypes'],
        summary: 'Supprime un ContentType lorsqu’aucun contenu n’en dépend',
        params: z.object({ identifier: simpleIdentifierSchema }),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      await contentTypeService.delete(actor, request.params.identifier, {
        ip: request.ip,
        requestId: request.id,
      });
      return reply.status(204).send();
    },
  );

  // --- 3. Contents & Arbre de Locations ---

  app.get(
    '/sections',
    { schema: { tags: ['Contents & Locations'], summary: 'Liste les sections disponibles' } },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'content', action: 'read' });
      return deps.db.select().from(sections).orderBy(asc(sections.identifier));
    },
  );

  app.get(
    '/locations/section-roots',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary:
          'Retourne les racines autorisées des zones Contenus (/1/4/), Médias (/1/3/) et Utilisateurs (/1/2/)',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return locationTreeService.getSectionRoots(actor);
    },
  );

  app.get(
    '/locations/root',
    { schema: { tags: ['Contents & Locations'], summary: 'Retourne la Location racine (/1/)' } },
    async (request) => {
      const actor = await requireActor(request);
      return locationTreeService.getRootLocation(actor);
    },
  );

  app.get(
    '/contents/:contentId',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Retourne les détails d’un Content, ses champs et toutes ses Locations',
        params: z.object({ contentId: uuidSchema }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return locationTreeService.getContentDetails(actor, request.params.contentId);
    },
  );

  app.post(
    '/contents',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Crée un Content et sa Location principale dans l’arbre',
        body: z
          .object({
            parentPublicId: uuidSchema,
            contentTypeIdentifier: simpleIdentifierSchema,
            sectionId: uuidSchema,
            languageCode: z.string().min(2).max(16).default('fr-FR'),
            name: z.string().trim().max(255).optional(),
            fields: z.record(z.string(), z.unknown()),
            priority: z.number().int().optional(),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const result = await locationTreeService.createContentWithLocation(
        actor,
        {
          parentPublicId: request.body.parentPublicId,
          contentTypeIdentifier: request.body.contentTypeIdentifier,
          sectionId: request.body.sectionId,
          languageCode: request.body.languageCode,
          ...(request.body.name !== undefined ? { name: request.body.name } : {}),
          fields: request.body.fields,
          ...(request.body.priority !== undefined ? { priority: request.body.priority } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(result);
    },
  );

  app.post(
    '/contents/:contentId/locations',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Associe un Content existant à une Location secondaire (multi-placement)',
        params: z.object({ contentId: uuidSchema }),
        body: z.object({ targetParentPublicId: uuidSchema }).strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const loc = await locationTreeService.addSecondaryLocation(
        actor,
        request.params.contentId,
        request.body.targetParentPublicId,
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(loc);
    },
  );

  app.get(
    '/locations/:publicId/children',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Liste les enfants directs d’une Location',
        params: z.object({ publicId: uuidSchema }),
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(200).optional(),
          offset: z.coerce.number().int().min(0).optional(),
        }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return locationTreeService.listChildren(actor, request.params.publicId, {
        ...(request.query.limit !== undefined ? { limit: request.query.limit } : {}),
        ...(request.query.offset !== undefined ? { offset: request.query.offset } : {}),
      });
    },
  );

  app.get(
    '/locations/:publicId/breadcrumbs',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Retourne le fil d’Ariane d’une Location en O(1)',
        params: z.object({ publicId: uuidSchema }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return locationTreeService.getBreadcrumbs(actor, request.params.publicId);
    },
  );

  app.post(
    '/locations/:publicId/move',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Déplace atomiquement une Location et son sous-arbre (anti-cycle + double RBAC)',
        params: z.object({ publicId: uuidSchema }),
        body: z.object({ targetParentPublicId: uuidSchema }).strict(),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return locationTreeService.moveSubtree(
        actor,
        request.params.publicId,
        request.body.targetParentPublicId,
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.patch(
    '/locations/:publicId/visibility',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Masque ou affiche une Location et propage l’état invisible sur son sous-arbre',
        params: z.object({ publicId: uuidSchema }),
        body: z.object({ hidden: z.boolean() }).strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      await locationTreeService.setLocationHidden(
        actor,
        request.params.publicId,
        request.body.hidden,
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    '/locations/:publicId',
    {
      schema: {
        tags: ['Contents & Locations'],
        summary: 'Supprime une Location (préserve le Content si multi-placé, sinon corbeille)',
        params: z.object({ publicId: uuidSchema }),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      await locationTreeService.removeLocation(actor, request.params.publicId, {
        ip: request.ip,
        requestId: request.id,
      });
      return reply.status(204).send();
    },
  );

  // --- 4. RBAC (Modules/Fonctions, Rôles, Groupes & Utilisateurs) ---

  app.get(
    '/modules',
    {
      schema: {
        tags: ['RBAC'],
        summary: 'Catalogue officiel des modules et fonctions autorisables',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'role', action: 'read' });
      return CORE_PERMISSION_MODULES;
    },
  );

  app.get(
    '/user-groups',
    {
      schema: {
        tags: ['RBAC'],
        summary: 'Liste les groupes d’utilisateurs (/1/2/...) et leurs rôles attribués',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return rbacService.listUserGroups(actor);
    },
  );

  app.post(
    '/roles/:roleId/assign-user',
    {
      schema: {
        tags: ['RBAC'],
        summary: 'Attribue directement un rôle à un utilisateur',
        params: z.object({ roleId: uuidSchema }),
        body: z.object({ userId: uuidSchema }).strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      await rbacService.assignRoleToUser(actor, request.params.roleId, request.body.userId, {
        ip: request.ip,
        requestId: request.id,
      });
      return reply.status(204).send();
    },
  );

  app.post(
    '/roles/:roleId/assign-group',
    {
      schema: {
        tags: ['RBAC'],
        summary: 'Attribue un rôle à un groupe d’utilisateurs (hérité par tout le sous-arbre)',
        params: z.object({ roleId: uuidSchema }),
        body: z.object({ groupContentId: uuidSchema }).strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      await rbacService.assignRoleToGroup(
        actor,
        request.params.roleId,
        request.body.groupContentId,
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(204).send();
    },
  );

  app.get(
    '/roles',
    { schema: { tags: ['RBAC'], summary: 'Liste tous les rôles et leurs politiques' } },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'role', action: 'read' });
      const allRoles = await deps.db.select().from(roles).orderBy(asc(roles.identifier));
      const allPolicies = await deps.db.select().from(policies);
      return allRoles.map((r) => ({
        ...r,
        policies: allPolicies.filter((p) => p.roleId === r.id),
      }));
    },
  );

  app.get(
    '/users',
    { schema: { tags: ['RBAC'], summary: 'Liste les comptes utilisateurs (sans secrets)' } },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'user', action: 'read' });
      return deps.db
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          isActive: users.isActive,
          isAnonymous: users.isAnonymous,
          mfaEnabled: users.mfaEnabled,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(asc(users.email));
    },
  );

  app.post(
    '/roles',
    {
      schema: {
        tags: ['RBAC'],
        summary: 'Crée un rôle avec ses politiques RBAC/ABAC (anti-élévation)',
        body: z
          .object({
            identifier: simpleIdentifierSchema,
            name: z.string().trim().min(2).max(120),
            description: z.string().max(500).optional(),
            policies: z.array(policyInputSchema).max(100),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const role = await rbacService.createRole(
        actor,
        {
          identifier: request.body.identifier,
          name: request.body.name,
          ...(request.body.description !== undefined
            ? { description: request.body.description }
            : {}),
          policies: request.body.policies.map((p) => ({
            module: p.module,
            action: p.action,
            ...(p.limitations !== undefined
              ? {
                  limitations: {
                    ...(p.limitations.subtreePaths !== undefined
                      ? { subtreePaths: p.limitations.subtreePaths }
                      : {}),
                    ...(p.limitations.contentTypes !== undefined
                      ? { contentTypes: p.limitations.contentTypes }
                      : {}),
                    ...(p.limitations.sectionIds !== undefined
                      ? { sectionIds: p.limitations.sectionIds }
                      : {}),
                    ...(p.limitations.languages !== undefined
                      ? { languages: p.limitations.languages }
                      : {}),
                    ...(p.limitations.ownerOnly !== undefined
                      ? { ownerOnly: p.limitations.ownerOnly }
                      : {}),
                  },
                }
              : {}),
          })),
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(role);
    },
  );

  app.post(
    '/users',
    {
      schema: {
        tags: ['RBAC'],
        summary: 'Crée un compte utilisateur Admin (mot de passe Argon2id >= 12 caractères)',
        body: z
          .object({
            email: z.string().email().max(255),
            password: z.string().min(12).max(128),
            displayName: z.string().trim().min(2).max(120),
            roleIds: z.array(uuidSchema).max(20).optional(),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const user = await rbacService.createUser(
        actor,
        {
          email: request.body.email,
          password: request.body.password,
          displayName: request.body.displayName,
          ...(request.body.roleIds !== undefined ? { roleIds: request.body.roleIds } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(user);
    },
  );

  // --- 5. Journal d'Audit immuable ---

  app.get(
    '/audit-logs',
    {
      schema: {
        tags: ['Audit'],
        summary: 'Consulte de façon filtrable le journal d’audit append-only',
        querystring: z.object({
          actorUserId: uuidSchema.optional(),
          action: z.string().max(120).optional(),
          status: z.enum(['SUCCESS', 'DENIED', 'FAILURE']).optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
          offset: z.coerce.number().int().min(0).optional(),
        }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'audit', action: 'read' });
      const rows = await audit.list({
        ...(request.query.actorUserId !== undefined
          ? { actorUserId: request.query.actorUserId }
          : {}),
        ...(request.query.action !== undefined ? { action: request.query.action } : {}),
        ...(request.query.status !== undefined ? { status: request.query.status } : {}),
        ...(request.query.limit !== undefined ? { limit: request.query.limit } : {}),
        ...(request.query.offset !== undefined ? { offset: request.query.offset } : {}),
      });
      return rows.map((row) => ({ ...row, id: row.id.toString() }));
    },
  );

  // --- 6. Versioning, Diff, Multi-langue (i18n), URL Aliases & Workflow (M3) ---

  app.get(
    '/contents/:contentId/versions',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary: 'Historique complet des versions et traductions d’un Content',
        params: z.object({ contentId: uuidSchema }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return versioningService.listVersions(actor, request.params.contentId);
    },
  );

  app.post(
    '/contents/:contentId/versions',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary: 'Crée un nouveau brouillon (ou restaure une version archivée en brouillon)',
        params: z.object({ contentId: uuidSchema }),
        body: z
          .object({
            fromVersionNo: z.number().int().min(1).optional(),
            changeNote: z.string().max(500).optional(),
          })
          .strict()
          .default({}),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const draft = await versioningService.createDraft(
        actor,
        request.params.contentId,
        {
          ...(request.body.fromVersionNo !== undefined
            ? { fromVersionNo: request.body.fromVersionNo }
            : {}),
          ...(request.body.changeNote !== undefined ? { changeNote: request.body.changeNote } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(draft);
    },
  );

  app.put(
    '/contents/:contentId/versions/:versionNo/translations/:languageCode',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary: 'Crée ou met à jour une traduction sur un brouillon (immuabilité si publié)',
        params: z.object({
          contentId: uuidSchema,
          versionNo: z.coerce.number().int().min(1),
          languageCode: z.string().min(2).max(16),
        }),
        body: z
          .object({
            name: z.string().trim().max(255).optional(),
            fields: z.record(z.string(), z.unknown()),
            changeNote: z.string().max(500).optional(),
          })
          .strict(),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return versioningService.upsertDraftTranslation(
        actor,
        request.params.contentId,
        request.params.versionNo,
        request.params.languageCode,
        {
          ...(request.body.name !== undefined ? { name: request.body.name } : {}),
          fields: request.body.fields,
          ...(request.body.changeNote !== undefined ? { changeNote: request.body.changeNote } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.get(
    '/contents/:contentId/versions/diff',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary: 'Compare champ par champ deux versions d’un contenu',
        params: z.object({ contentId: uuidSchema }),
        querystring: z.object({
          from: z.coerce.number().int().min(1),
          to: z.coerce.number().int().min(1),
          lang: z.string().min(2).max(16).default('fr-FR'),
        }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return versioningService.diffVersions(
        actor,
        request.params.contentId,
        request.query.from,
        request.query.to,
        request.query.lang,
      );
    },
  );

  app.post(
    '/contents/:contentId/versions/:versionNo/publish',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary: 'Publie une version, archive la précédente et met à jour les URL Aliases (+301)',
        params: z.object({
          contentId: uuidSchema,
          versionNo: z.coerce.number().int().min(1),
        }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return versioningService.publishVersion(
        actor,
        request.params.contentId,
        request.params.versionNo,
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.post(
    '/contents/:contentId/versions/:versionNo/workflow',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary: 'Exécute une transition de workflow (submit, approve, reject, publish)',
        params: z.object({
          contentId: uuidSchema,
          versionNo: z.coerce.number().int().min(1),
        }),
        body: z
          .object({
            action: z.enum(['submit', 'approve', 'reject', 'publish']),
            comment: z.string().max(500).optional(),
          })
          .strict(),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return workflowService.transition(
        actor,
        request.params.contentId,
        request.params.versionNo,
        {
          action: request.body.action,
          ...(request.body.comment !== undefined ? { comment: request.body.comment } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.patch(
    '/contents/:contentId/versions/:versionNo/schedule',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary: 'Programme les dates UTC de publication / dépublication d’une version',
        params: z.object({
          contentId: uuidSchema,
          versionNo: z.coerce.number().int().min(1),
        }),
        body: z
          .object({
            publishAt: z.string().datetime({ offset: true }).nullable().optional(),
            unpublishAt: z.string().datetime({ offset: true }).nullable().optional(),
          })
          .strict(),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return workflowService.schedulePublication(
        actor,
        request.params.contentId,
        request.params.versionNo,
        {
          publishAt: request.body.publishAt ? new Date(request.body.publishAt) : null,
          unpublishAt: request.body.unpublishAt ? new Date(request.body.unpublishAt) : null,
        },
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.get(
    '/locations/:publicId/aliases',
    {
      schema: {
        tags: ['i18n & URL Aliases'],
        summary: 'Liste les URL Aliases canoniques et redirections 301 d’une Location',
        params: z.object({ publicId: uuidSchema }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      const rows = await urlAliasService.listLocationAliases(actor, request.params.publicId);
      return rows.map((r) => ({ ...r, locationId: r.locationId.toString() }));
    },
  );

  app.post(
    '/locations/:publicId/aliases',
    {
      schema: {
        tags: ['i18n & URL Aliases'],
        summary: 'Définit l’URL canonique d’une Location (crée une 301 pour l’ancien chemin)',
        params: z.object({ publicId: uuidSchema }),
        body: z
          .object({
            siteId: uuidSchema.optional(),
            languageCode: z.string().min(2).max(16),
            path: z.string().min(1).max(1024),
          })
          .strict(),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return urlAliasService.setCustomAlias(
        actor,
        request.params.publicId,
        {
          ...(request.body.siteId !== undefined ? { siteId: request.body.siteId } : {}),
          languageCode: request.body.languageCode,
          path: request.body.path,
        },
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  // --- 7. Médiathèque sécurisée (Magic bytes, Sharp, S3/RustFS ou Local) ---

  app.post(
    '/media/upload',
    {
      schema: {
        tags: ['Media'],
        summary: 'Téléverse un média sécurisé (magic bytes, blocage SVG, ré-encodage sharp)',
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const data = await request.file();
      if (!data) {
        throw new ValidationError('Aucun fichier reçu dans le champ multipart.');
      }
      const buffer = await data.toBuffer();
      const fields = data.fields as Record<string, { value?: unknown } | undefined>;
      const title =
        typeof fields.title?.value === 'string' && fields.title.value.trim().length > 0
          ? fields.title.value.trim()
          : data.filename;
      const alt = typeof fields.alt?.value === 'string' ? fields.alt.value : undefined;
      const parentLocationPublicId =
        typeof fields.parentLocationPublicId?.value === 'string' &&
        fields.parentLocationPublicId.value.trim().length > 0
          ? fields.parentLocationPublicId.value.trim()
          : undefined;

      const uploaded = await mediaService.uploadMedia(
        actor,
        {
          ...(parentLocationPublicId ? { parentLocationPublicId } : {}),
          title,
          ...(alt !== undefined ? { alt } : {}),
          originalFilename: data.filename,
          buffer,
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(uploaded);
    },
  );

  app.get(
    '/media/:assetId/download',
    {
      schema: {
        tags: ['Media'],
        summary: 'Télécharge un média ou une variante avec en-têtes défensifs (nosniff + sandbox)',
        params: z.object({ assetId: uuidSchema }),
        querystring: z.object({ variant: z.string().max(64).optional() }),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const file = await mediaService.downloadMedia(
        actor,
        request.params.assetId,
        request.query.variant,
      );
      return reply
        .header('Content-Type', file.mimeType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', 'sandbox')
        .header('Content-Disposition', `inline; filename="${file.filename}"`)
        .send(file.buffer);
    },
  );

  // --- 8. Multi-sites, Designs hiérarchiques, Plugins & Preview sécurisée (M4) ---

  app.get(
    '/designs',
    { schema: { tags: ['Sites & Designs'], summary: 'Liste les Designs hiérarchiques' } },
    async (request) => {
      const actor = await requireActor(request);
      return siteDesignService.listDesigns(actor);
    },
  );

  app.post(
    '/designs',
    {
      schema: {
        tags: ['Sites & Designs'],
        summary: 'Crée un Design hiérarchique (chaîne de thèmes + Design Tokens validés)',
        body: z
          .object({
            identifier: simpleIdentifierSchema,
            name: z.record(z.string(), z.string().min(1).max(120)),
            description: z.record(z.string(), z.string().max(500)).optional(),
            target: z.enum(['site', 'admin']),
            themes: z.array(namespacedIdentifierSchema).min(1).max(16),
            tokenOverrides: designTokenOverridesSchema.optional(),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const created = await siteDesignService.createDesign(
        actor,
        {
          identifier: request.body.identifier,
          name: request.body.name,
          ...(request.body.description ? { description: request.body.description } : {}),
          target: request.body.target,
          themes: request.body.themes,
          ...(request.body.tokenOverrides ? { tokenOverrides: request.body.tokenOverrides } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(created);
    },
  );

  app.patch(
    '/designs/:identifier',
    {
      schema: {
        tags: ['Sites & Designs'],
        summary: 'Met à jour les thèmes et Design Tokens CSS d’un Design',
        params: z.object({ identifier: simpleIdentifierSchema }),
        body: z
          .object({
            themes: z.array(namespacedIdentifierSchema).min(1).max(16).optional(),
            tokenOverrides: designTokenOverridesSchema.optional(),
          })
          .strict(),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return siteDesignService.updateDesign(
        actor,
        request.params.identifier,
        {
          ...(request.body.themes ? { themes: request.body.themes } : {}),
          ...(request.body.tokenOverrides ? { tokenOverrides: request.body.tokenOverrides } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.get(
    '/sites',
    { schema: { tags: ['Sites & Designs'], summary: 'Liste tous les Sites configurés' } },
    async (request) => {
      const actor = await requireActor(request);
      return siteDesignService.listSites(actor);
    },
  );

  app.post(
    '/sites',
    {
      schema: {
        tags: ['Sites & Designs'],
        summary: 'Crée un nouveau Site multi-racine rattaché à une Location et un Design',
        body: z
          .object({
            identifier: simpleIdentifierSchema,
            name: z.string().trim().min(2).max(120),
            rootLocationPublicId: uuidSchema,
            designIdentifier: simpleIdentifierSchema,
            hostnames: z.array(z.string().trim().min(1).max(255)).min(1).max(32),
            defaultLanguage: z.string().min(2).max(16).default('fr-FR'),
            enabledLanguages: z.array(z.string().min(2).max(16)).min(1).max(32).default(['fr-FR']),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const actor = await requireActor(request);
      const created = await siteDesignService.createSite(actor, request.body, {
        ip: request.ip,
        requestId: request.id,
      });
      return reply.status(201).send(created);
    },
  );

  app.patch(
    '/sites/:identifier',
    {
      schema: {
        tags: ['Sites & Designs'],
        summary: 'Met à jour le Design, les hôtes ou les langues d’un Site',
        params: z.object({ identifier: simpleIdentifierSchema }),
        body: z
          .object({
            name: z.string().trim().min(2).max(120).optional(),
            designIdentifier: simpleIdentifierSchema.optional(),
            hostnames: z.array(z.string().trim().min(1).max(255)).min(1).max(32).optional(),
            defaultLanguage: z.string().min(2).max(16).optional(),
            enabledLanguages: z.array(z.string().min(2).max(16)).min(1).max(32).optional(),
            isActive: z.boolean().optional(),
          })
          .strict(),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      return siteDesignService.updateSite(
        actor,
        request.params.identifier,
        {
          ...(request.body.name !== undefined ? { name: request.body.name } : {}),
          ...(request.body.designIdentifier !== undefined
            ? { designIdentifier: request.body.designIdentifier }
            : {}),
          ...(request.body.hostnames !== undefined ? { hostnames: request.body.hostnames } : {}),
          ...(request.body.defaultLanguage !== undefined
            ? { defaultLanguage: request.body.defaultLanguage }
            : {}),
          ...(request.body.enabledLanguages !== undefined
            ? { enabledLanguages: request.body.enabledLanguages }
            : {}),
          ...(request.body.isActive !== undefined ? { isActive: request.body.isActive } : {}),
        },
        { ip: request.ip, requestId: request.id },
      );
    },
  );

  app.get(
    '/plugins',
    { schema: { tags: ['Plugins'], summary: 'Liste les plugins chargés et leurs capacités' } },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'content_type', action: 'read' });
      return pluginManager.listPlugins();
    },
  );

  app.post(
    '/contents/:contentId/versions/:versionNo/preview-token',
    {
      schema: {
        tags: ['Versioning & Workflow'],
        summary:
          'Génère un jeton signé HMAC-SHA256 (15 min) pour prévisualiser un brouillon sur le Front',
        params: z.object({
          contentId: uuidSchema,
          versionNo: z.coerce.number().int().min(1),
        }),
        body: z
          .object({
            languageCode: z.string().min(2).max(16).default('fr-FR'),
            siteIdentifier: simpleIdentifierSchema.default('default'),
          })
          .strict()
          .default({ languageCode: 'fr-FR', siteIdentifier: 'default' }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      pdp.assertCan(actor, { module: 'content', action: 'read' });
      const token = signPreviewToken(
        {
          contentId: request.params.contentId,
          versionNo: request.params.versionNo,
          languageCode: request.body.languageCode,
          siteIdentifier: request.body.siteIdentifier,
        },
        deps.env.JWT_SIGNING_SECRET,
        900,
      );
      return { token, expiresInSeconds: 900 };
    },
  );

  // --- 9. Admin BFF (Backend For Frontend) : agrégation par vue pour réduire les allers-retours ---

  app.get(
    '/bff/shell',
    {
      schema: {
        tags: ['Admin BFF'],
        summary:
          'Agrège en 1 appel les racines de sections, ContentTypes et Sections pour le Shell Admin',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      const [sectionRoots, contentTypes, allSections] = await Promise.all([
        locationTreeService.getSectionRoots(actor),
        orFallbackOnForbidden(() => contentTypeService.list(actor), []),
        orFallbackOnForbidden(async () => {
          pdp.assertCan(actor, { module: 'content', action: 'read' });
          return deps.db.select().from(sections).orderBy(asc(sections.identifier));
        }, []),
      ]);
      return { sectionRoots, contentTypes, sections: allSections };
    },
  );

  app.get(
    '/bff/locations/:publicId/workspace',
    {
      schema: {
        tags: ['Admin BFF'],
        summary:
          'Agrège fil d’Ariane, détails du contenu, versions et alias URL d’une Location en 1 appel',
        params: z.object({ publicId: uuidSchema }),
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      const breadcrumbs = await locationTreeService.getBreadcrumbs(actor, request.params.publicId);
      const current = breadcrumbs[breadcrumbs.length - 1];
      if (!current) {
        return { breadcrumbs, contentDetails: null, versions: [], aliases: [] };
      }

      const [contentDetails, versions, aliases] = await Promise.all([
        locationTreeService.getContentDetails(actor, current.contentId),
        orFallbackOnForbidden(() => versioningService.listVersions(actor, current.contentId), []),
        orFallbackOnForbidden(async () => {
          const rows = await urlAliasService.listLocationAliases(actor, request.params.publicId);
          return rows.map((r) => ({ ...r, locationId: r.locationId.toString() }));
        }, []),
      ]);

      return { breadcrumbs, contentDetails, versions, aliases };
    },
  );

  app.get(
    '/bff/sites-workspace',
    {
      schema: {
        tags: ['Admin BFF'],
        summary: 'Agrège Sites, Designs hiérarchiques et Plugins chargés en 1 appel',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      const [allSites, allDesigns, allPlugins] = await Promise.all([
        orFallbackOnForbidden(() => siteDesignService.listSites(actor), []),
        orFallbackOnForbidden(() => siteDesignService.listDesigns(actor), []),
        orFallbackOnForbidden(async () => {
          pdp.assertCan(actor, { module: 'content_type', action: 'read' });
          return pluginManager.listPlugins();
        }, []),
      ]);
      return { sites: allSites, designs: allDesigns, plugins: allPlugins };
    },
  );

  app.get(
    '/bff/rbac-workspace',
    {
      schema: {
        tags: ['Admin BFF'],
        summary: 'Agrège modules RBAC, rôles, utilisateurs, sections et groupes en 1 appel',
      },
    },
    async (request) => {
      const actor = await requireActor(request);
      const [modulesList, rolesList, usersList, sectionsList, groupsList] = await Promise.all([
        orFallbackOnForbidden(async () => {
          pdp.assertCan(actor, { module: 'role', action: 'read' });
          return CORE_PERMISSION_MODULES;
        }, []),
        orFallbackOnForbidden(async () => {
          pdp.assertCan(actor, { module: 'role', action: 'read' });
          const allRoles = await deps.db.select().from(roles).orderBy(asc(roles.identifier));
          const allPolicies = await deps.db.select().from(policies);
          return allRoles.map((r) => ({
            ...r,
            policies: allPolicies.filter((p) => p.roleId === r.id),
          }));
        }, []),
        orFallbackOnForbidden(async () => {
          pdp.assertCan(actor, { module: 'user', action: 'read' });
          return deps.db
            .select({
              id: users.id,
              email: users.email,
              displayName: users.displayName,
              isActive: users.isActive,
              isAnonymous: users.isAnonymous,
              mfaEnabled: users.mfaEnabled,
              lastLoginAt: users.lastLoginAt,
              createdAt: users.createdAt,
            })
            .from(users)
            .orderBy(asc(users.email));
        }, []),
        orFallbackOnForbidden(async () => {
          pdp.assertCan(actor, { module: 'content', action: 'read' });
          return deps.db.select().from(sections).orderBy(asc(sections.identifier));
        }, []),
        orFallbackOnForbidden(() => rbacService.listUserGroups(actor), []),
      ]);

      return {
        modules: modulesList,
        roles: rolesList,
        users: usersList,
        sections: sectionsList,
        userGroups: groupsList,
      };
    },
  );
}
