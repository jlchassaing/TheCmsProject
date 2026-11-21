import { eq } from 'drizzle-orm';
import type { AuthenticatedActor, PolicyDto } from '@cms/shared-types';
import type { CmsDatabase } from '../../db/client';
import { policies, roles, userRoles, users } from '../../db/schema/index';
import { DomainConflictError, NotFoundError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import { hashPassword } from '../../security/crypto';
import type { PolicyDecisionPoint } from '../../security/pdp';

/**
 * Service sécurisé de gestion des Utilisateurs, Rôles et Politiques RBAC/ABAC (`#6` `[M1-03]`).
 *
 * @security Applique systématiquement `pdp.assertCanGrantPolicies` pour empêcher toute
 *           élévation de privilèges horizontale ou verticale.
 */
export class RbacService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly audit: AuditService,
  ) {}

  /**
   * Crée un rôle et ses politiques associées après vérification anti-élévation de privilèges.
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

    // SECURITY : vérifier que l'acteur détient toutes les politiques des rôles qu'il assigne
    for (const roleId of roleIds) {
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
        const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId));
        if (!role) {
          throw new NotFoundError(`Rôle ${roleId} introuvable.`);
        }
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
}
