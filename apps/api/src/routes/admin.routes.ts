import { asc } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createDefaultFieldTypeRegistry, type FieldTypeRegistry } from '@cms/field-types';
import type { AuthenticatedActor } from '@cms/shared-types';
import { locationPathStringSchema, simpleIdentifierSchema, uuidSchema } from '@cms/validation';
import { resolveAllowedAdminOrigins } from '../app';
import type { ApiEnv } from '../config/env';
import type { CmsDatabase } from '../db/client';
import { policies, roles, sections, users } from '../db/schema/index';
import { ForbiddenError, UnauthorizedError } from '../errors/domain-errors';
import { AuthService } from '../modules/auth/auth.service';
import { ContentTypeService } from '../modules/content-types/content-type.service';
import { LocationTreeService } from '../modules/locations/location-tree.service';
import { RbacService } from '../modules/rbac/rbac.service';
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
  },
): Promise<void> {
  const app = adminApp.withTypeProvider<ZodTypeProvider>();
  const pdp = new PolicyDecisionPoint();
  const audit = new AuditService(deps.db);
  const fieldTypes = deps.fieldTypes ?? createDefaultFieldTypeRegistry();
  const authService = new AuthService(deps.db, deps.env, audit);
  const contentTypeService = new ContentTypeService(deps.db, pdp, fieldTypes, audit);
  const locationTreeService = new LocationTreeService(deps.db, pdp, fieldTypes, audit);
  const rbacService = new RbacService(deps.db, pdp, audit);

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
      return { fieldTypes: fieldTypes.listIdentifiers() };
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
            isContainer: z.boolean().optional(),
            allowedChildTypes: z.array(simpleIdentifierSchema).nullable().optional(),
            fields: z.array(
              z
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
                .strict(),
            ),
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
          ...(request.body.isContainer !== undefined
            ? { isContainer: request.body.isContainer }
            : {}),
          ...(request.body.allowedChildTypes !== undefined
            ? { allowedChildTypes: request.body.allowedChildTypes }
            : {}),
          fields: request.body.fields.map((f) => ({
            identifier: f.identifier,
            fieldType: f.fieldType,
            label: f.label,
            ...(f.fieldGroup !== undefined ? { fieldGroup: f.fieldGroup } : {}),
            ...(f.position !== undefined ? { position: f.position } : {}),
            ...(f.isRequired !== undefined ? { isRequired: f.isRequired } : {}),
            ...(f.isTranslatable !== undefined ? { isTranslatable: f.isTranslatable } : {}),
            ...(f.isSearchable !== undefined ? { isSearchable: f.isSearchable } : {}),
            ...(f.settings !== undefined ? { settings: f.settings } : {}),
          })),
        },
        { ip: request.ip, requestId: request.id },
      );
      return reply.status(201).send(created);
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
            name: z.string().trim().min(1).max(255),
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
          name: request.body.name,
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
}
