import { asc, eq } from 'drizzle-orm';
import type { AuthenticatedActor, PolicyDto } from '@cms/shared-types';
import type { CmsDatabase } from '../../db/client';
import {
  contents,
  contentTranslations,
  contentTypes,
  contentVersions,
  groupRoles,
  locations,
  policies,
  roles,
  userRoles,
  users,
} from '../../db/schema/index';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import { hashPassword } from '../../security/crypto';
import { isValidModuleFunction } from '../../security/modules-registry';
import type { PolicyDecisionPoint } from '../../security/pdp';

/**
 * Service sécurisé de gestion des Utilisateurs, Groupes d'utilisateurs (`/1/2/`),
 * Rôles et Politiques RBAC/ABAC (`#6` `[M1-03]`).
 *
 * @security Applique systématiquement `isValidModuleFunction` et `pdp.assertCanGrantPolicies`
 *           pour empêcher toute élévation de privilèges horizontale ou verticale.
 */
export class RbacService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly audit: AuditService,
  ) {}

  /**
   * Crée un rôle et ses politiques associées après validation des modules/fonctions
   * et vérification anti-élévation de privilèges.
   */
  public async createRole(
    actor: AuthenticatedActor,
    input: {
      readonly identifier: string;
      readonly name: string;
      readonly description?: string;
      readonly policies: readonly PolicyDto[];
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'role', action: 'manage' });

    for (const policy of input.policies) {
      if (!isValidModuleFunction(policy.module, policy.action)) {
        throw new ValidationError(
          `Module ou fonction inconnu : "${policy.module}:${policy.action}".`,
        );
      }
    }

    // SECURITY : empêcher l'acteur de créer un rôle ayant plus de droits que lui-même
    this.pdp.assertCanGrantPolicies(actor, input.policies);

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.identifier, input.identifier))
        .limit(1);
      if (existing) {
        throw new DomainConflictError(`Le rôle "${input.identifier}" existe déjà.`);
      }

      const [role] = await tx
        .insert(roles)
        .values({
          identifier: input.identifier,
          name: input.name,
          description: input.description ?? '',
          isSystem: false,
        })
        .returning();
      if (!role) {
        throw new Error('Échec création du rôle.');
      }

      if (input.policies.length > 0) {
        await tx.insert(policies).values(
          input.policies.map((p) => ({
            roleId: role.id,
            module: p.module,
            action: p.action,
            limitations: p.limitations ?? {},
          })),
        );
      }

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'role.created',
        targetType: 'role',
        targetId: role.id,
        status: 'SUCCESS',
        metadata: { identifier: role.identifier, policyCount: input.policies.length },
      });

      return role;
    });
  }

  /**
   * Associe directement un `Role` à un utilisateur (`user_roles`).
   *
   * @security Vérifie `role:manage` et `assertCanGrantPolicies` (anti-élévation).
   */
  public async assignRoleToUser(
    actor: AuthenticatedActor,
    roleId: string,
    userId: string,
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ): Promise<void> {
    this.pdp.assertCan(actor, { module: 'role', action: 'manage' });
    await this.assertRoleGrantable(actor, roleId);

    const [user] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!user) {
      throw new NotFoundError('Utilisateur introuvable.');
    }

    await this.db.insert(userRoles).values({ userId, roleId }).onConflictDoNothing();
    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'role.assigned_to_user',
      targetType: 'user',
      targetId: userId,
      status: 'SUCCESS',
      metadata: { roleId },
    });
  }

  /**
   * Associe un `Role` à un groupe d'utilisateurs (`Content` de type `user_group` sous `/1/2/`).
   * Tous les utilisateurs placés dans le sous-arbre de ce groupe héritent automatiquement du rôle.
   *
   * @security Vérifie `role:manage`, `assertCanGrantPolicies` et que le contenu cible est bien un `user_group`.
   */
  public async assignRoleToGroup(
    actor: AuthenticatedActor,
    roleId: string,
    groupContentId: string,
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ): Promise<void> {
    this.pdp.assertCan(actor, { module: 'role', action: 'manage' });
    await this.assertRoleGrantable(actor, roleId);

    const [groupRow] = await this.db
      .select({ contentId: contents.id, typeIdent: contentTypes.identifier })
      .from(contents)
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(contents.id, groupContentId))
      .limit(1);

    if (!groupRow || groupRow.typeIdent !== 'user_group') {
      throw new NotFoundError('Groupe d’utilisateurs (`user_group`) introuvable.');
    }

    await this.db.insert(groupRoles).values({ groupContentId, roleId }).onConflictDoNothing();
    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'role.assigned_to_group',
      targetType: 'user_group',
      targetId: groupContentId,
      status: 'SUCCESS',
      metadata: { roleId },
    });
  }

  /**
   * Liste tous les groupes d'utilisateurs (`user_group`) de l'arbre `/1/2/...` et leurs rôles associés.
   */
  public async listUserGroups(actor: AuthenticatedActor) {
    this.pdp.assertCan(actor, { module: 'user', action: 'read' });

    const groupRows = await this.db
      .select({
        contentId: contents.id,
        locationPublicId: locations.publicId,
        pathString: locations.pathString,
        name: contentTranslations.name,
        languageCode: contentTranslations.languageCode,
      })
      .from(contents)
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .innerJoin(locations, eq(locations.contentId, contents.id))
      .innerJoin(contentVersions, eq(contentVersions.contentId, contents.id))
      .innerJoin(contentTranslations, eq(contentTranslations.contentVersionId, contentVersions.id))
      .where(eq(contentTypes.identifier, 'user_group'))
      .orderBy(asc(locations.pathString));

    const assignments = await this.db
      .select({
        groupContentId: groupRoles.groupContentId,
        roleId: roles.id,
        roleIdentifier: roles.identifier,
        roleName: roles.name,
      })
      .from(groupRoles)
      .innerJoin(roles, eq(groupRoles.roleId, roles.id));

    const byContent = new Map<
      string,
      {
        contentId: string;
        locationPublicId: string;
        pathString: string;
        name: string;
        roles: { id: string; identifier: string; name: string }[];
      }
    >();

    for (const row of groupRows) {
      const existing = byContent.get(row.contentId);
      if (!existing || row.languageCode === 'fr-FR') {
        byContent.set(row.contentId, {
          contentId: row.contentId,
          locationPublicId: row.locationPublicId,
          pathString: row.pathString,
          name: row.name,
          roles: assignments
            .filter((a) => a.groupContentId === row.contentId)
            .map((a) => ({ id: a.roleId, identifier: a.roleIdentifier, name: a.roleName })),
        });
      }
    }

    return [...byContent.values()];
  }

  /**
   * Crée un utilisateur Admin avec mot de passe haché Argon2id.
   */
  public async createUser(
    actor: AuthenticatedActor,
    input: {
      readonly email: string;
      readonly password: string;
      readonly displayName: string;
      readonly roleIds?: readonly string[];
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'user', action: 'manage' });

    const normalizedEmail = input.email.trim().toLowerCase();
    const roleIds = input.roleIds ?? [];

    for (const roleId of roleIds) {
      await this.assertRoleGrantable(actor, roleId);
    }

    const passwordHash = await hashPassword(input.password);

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existing) {
        throw new DomainConflictError('Un compte avec cette adresse e-mail existe déjà.');
      }

      const [created] = await tx
        .insert(users)
        .values({
          email: normalizedEmail,
          passwordHash,
          displayName: input.displayName.trim(),
          isActive: true,
        })
        .returning({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          isActive: users.isActive,
          mfaEnabled: users.mfaEnabled,
          createdAt: users.createdAt,
        });
      if (!created) {
        throw new Error('Échec création utilisateur.');
      }

      for (const roleId of roleIds) {
        await tx.insert(userRoles).values({ userId: created.id, roleId });
      }

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'user.created',
        targetType: 'user',
        targetId: created.id,
        status: 'SUCCESS',
        metadata: { email: created.email, assignedRoles: roleIds.length },
      });

      return created;
    });
  }

  /** Vérifie que le rôle existe et que toutes ses politiques sont couvertes par `actor`. */
  private async assertRoleGrantable(actor: AuthenticatedActor, roleId: string): Promise<void> {
    const [role] = await this.db.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId));
    if (!role) {
      throw new NotFoundError(`Rôle ${roleId} introuvable.`);
    }
    const rolePolicies = await this.db.select().from(policies).where(eq(policies.roleId, roleId));
    this.pdp.assertCanGrantPolicies(
      actor,
      rolePolicies.map((p) => ({
        module: p.module,
        action: p.action,
        limitations: p.limitations,
      })),
    );
  }
}
