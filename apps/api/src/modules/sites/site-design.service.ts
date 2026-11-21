import { asc, eq } from 'drizzle-orm';
import type { AuthenticatedActor, DesignConfigDto, DesignTarget } from '@cms/shared-types';
import { designTokenOverridesSchema } from '@cms/validation';
import type { CmsDatabase } from '../../db/client';
import { designs, locations, sites } from '../../db/schema/index';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';

/**
 * Normalise et valide une chaîne hiérarchique de thèmes en garantissant que `core.default`
 * est toujours présent en dernier recours (fallback universel).
 */
export function normalizeThemeChain(themes: readonly string[]): string[] {
  const deduped: string[] = [];
  for (const theme of themes) {
    const trimmed = theme.trim();
    if (trimmed.length > 0 && !deduped.includes(trimmed)) {
      deduped.push(trimmed);
    }
  }
  const withoutDefault = deduped.filter((t) => t !== 'core.default');
  return [...withoutDefault, 'core.default'];
}

/**
 * Service métier de gestion des **Sites (Multi-sites)** (`#18`) et des
 * **Designs hiérarchiques de Thèmes** (`#24`).
 */
export class SiteDesignService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly audit: AuditService,
  ) {}

  // --- Designs hiérarchiques (#24) ---

  /** Liste tous les `Designs` enregistrés en base de données. */
  public async listDesigns(actor: AuthenticatedActor) {
    this.pdp.assertCan(actor, { module: 'design', action: 'read' });
    return this.db.select().from(designs).orderBy(asc(designs.identifier));
  }

  /**
   * Crée un `Design` hiérarchique avec validation anti-injection CSS sur `tokenOverrides`.
   *
   * @security Valide strictement `tokenOverrides` via `designTokenOverridesSchema` et garantit
   *           la présence de `core.default` en fin de chaîne de thèmes.
   */
  public async createDesign(
    actor: AuthenticatedActor,
    input: {
      readonly identifier: string;
      readonly name: Record<string, string>;
      readonly description?: Record<string, string>;
      readonly target: DesignTarget;
      readonly themes: readonly string[];
      readonly tokenOverrides?: Record<string, string>;
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'design', action: 'manage' });

    const parsedTokens = designTokenOverridesSchema.safeParse(input.tokenOverrides ?? {});
    if (!parsedTokens.success) {
      throw new ValidationError('Surcharges de Design Tokens CSS invalides ou dangereuses.', {
        tokenOverrides: parsedTokens.error.issues.map((i) => i.message),
      });
    }

    const [existing] = await this.db
      .select({ id: designs.id })
      .from(designs)
      .where(eq(designs.identifier, input.identifier))
      .limit(1);
    if (existing) {
      throw new DomainConflictError(`Le Design "${input.identifier}" existe déjà.`);
    }

    const normalizedThemes = normalizeThemeChain(input.themes);
    const [created] = await this.db
      .insert(designs)
      .values({
        identifier: input.identifier,
        name: input.name,
        description: input.description ?? {},
        target: input.target,
        themes: normalizedThemes,
        tokenOverrides: parsedTokens.data,
      })
      .returning();

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'design.created',
      targetType: 'design',
      targetId: created?.id ?? input.identifier,
      status: 'SUCCESS',
      metadata: { identifier: input.identifier, themes: normalizedThemes },
    });

    return created;
  }

  /**
   * Met à jour la pile de thèmes et/ou les Design Tokens d'un `Design` existant.
   */
  public async updateDesign(
    actor: AuthenticatedActor,
    identifier: string,
    input: {
      readonly themes?: readonly string[];
      readonly tokenOverrides?: Record<string, string>;
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'design', action: 'manage' });

    const [existing] = await this.db
      .select()
      .from(designs)
      .where(eq(designs.identifier, identifier))
      .limit(1);
    if (!existing) {
      throw new NotFoundError(`Design "${identifier}" introuvable.`);
    }

    let nextTokens = existing.tokenOverrides;
    if (input.tokenOverrides !== undefined) {
      const parsedTokens = designTokenOverridesSchema.safeParse(input.tokenOverrides);
      if (!parsedTokens.success) {
        throw new ValidationError('Surcharges de Design Tokens CSS invalides ou dangereuses.', {
          tokenOverrides: parsedTokens.error.issues.map((i) => i.message),
        });
      }
      nextTokens = parsedTokens.data;
    }

    const nextThemes = input.themes ? normalizeThemeChain(input.themes) : existing.themes;
    const [updated] = await this.db
      .update(designs)
      .set({
        themes: nextThemes,
        tokenOverrides: nextTokens,
        updatedAt: new Date(),
      })
      .where(eq(designs.id, existing.id))
      .returning();

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'design.updated',
      targetType: 'design',
      targetId: existing.id,
      status: 'SUCCESS',
      metadata: { identifier, themes: nextThemes },
    });

    return updated;
  }

  // --- Sites multi-racines (#18) ---

  /** Liste tous les `Sites` configurés avec leur `Location` racine et leur `Design`. */
  public async listSites(actor: AuthenticatedActor) {
    this.pdp.assertCan(actor, { module: 'site', action: 'read' });
    const rows = await this.db
      .select({
        site: sites,
        rootLocation: locations,
        design: designs,
      })
      .from(sites)
      .innerJoin(locations, eq(sites.rootLocationId, locations.id))
      .innerJoin(designs, eq(sites.designId, designs.id))
      .orderBy(asc(sites.identifier));

    return rows.map((row) => ({
      id: row.site.id,
      identifier: row.site.identifier,
      name: row.site.name,
      rootLocationPublicId: row.rootLocation.publicId,
      rootPathString: row.rootLocation.pathString,
      designId: row.design.id,
      designIdentifier: row.design.identifier,
      design: {
        identifier: row.design.identifier,
        target: row.design.target as DesignTarget,
        themes: row.design.themes,
        tokenOverrides: row.design.tokenOverrides,
      } satisfies DesignConfigDto,
      hostnames: row.site.hostnames,
      defaultLanguage: row.site.defaultLanguage,
      enabledLanguages: row.site.enabledLanguages,
      isActive: row.site.isActive,
    }));
  }

  /**
   * Crée un nouveau `Site` pointant vers une `Location` racine et un `Design` cible `site`.
   */
  public async createSite(
    actor: AuthenticatedActor,
    input: {
      readonly identifier: string;
      readonly name: string;
      readonly rootLocationPublicId: string;
      readonly designIdentifier: string;
      readonly hostnames: readonly string[];
      readonly defaultLanguage: string;
      readonly enabledLanguages: readonly string[];
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'site', action: 'configure' });

    const [rootLoc] = await this.db
      .select()
      .from(locations)
      .where(eq(locations.publicId, input.rootLocationPublicId))
      .limit(1);
    if (!rootLoc) {
      throw new NotFoundError('Location racine de site introuvable.');
    }

    const [design] = await this.db
      .select()
      .from(designs)
      .where(eq(designs.identifier, input.designIdentifier))
      .limit(1);
    if (!design) {
      throw new NotFoundError(`Design "${input.designIdentifier}" introuvable.`);
    }

    const [existing] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.identifier, input.identifier))
      .limit(1);
    if (existing) {
      throw new DomainConflictError(`Le Site "${input.identifier}" existe déjà.`);
    }

    const normalizedHosts = input.hostnames
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h.length > 0);

    const [created] = await this.db
      .insert(sites)
      .values({
        identifier: input.identifier,
        name: input.name.trim(),
        rootLocationId: rootLoc.id,
        designId: design.id,
        hostnames: normalizedHosts,
        defaultLanguage: input.defaultLanguage,
        enabledLanguages: [...new Set([input.defaultLanguage, ...input.enabledLanguages])],
        isActive: true,
      })
      .returning();

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'site.created',
      targetType: 'site',
      targetId: created?.id ?? input.identifier,
      status: 'SUCCESS',
      metadata: {
        identifier: input.identifier,
        rootPath: rootLoc.pathString,
        design: design.identifier,
        hostnames: normalizedHosts,
      },
    });

    return created;
  }

  /**
   * Met à jour le `Design`, les hôtes ou les langues d'un `Site` existant.
   */
  public async updateSite(
    actor: AuthenticatedActor,
    identifier: string,
    input: {
      readonly name?: string;
      readonly designIdentifier?: string;
      readonly hostnames?: readonly string[];
      readonly defaultLanguage?: string;
      readonly enabledLanguages?: readonly string[];
      readonly isActive?: boolean;
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'site', action: 'configure' });

    const [existing] = await this.db
      .select()
      .from(sites)
      .where(eq(sites.identifier, identifier))
      .limit(1);
    if (!existing) {
      throw new NotFoundError(`Site "${identifier}" introuvable.`);
    }

    let nextDesignId = existing.designId;
    if (input.designIdentifier) {
      const [design] = await this.db
        .select()
        .from(designs)
        .where(eq(designs.identifier, input.designIdentifier))
        .limit(1);
      if (!design) {
        throw new NotFoundError(`Design "${input.designIdentifier}" introuvable.`);
      }
      nextDesignId = design.id;
    }

    const [updated] = await this.db
      .update(sites)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        designId: nextDesignId,
        ...(input.hostnames !== undefined
          ? {
              hostnames: input.hostnames
                .map((h) => h.trim().toLowerCase())
                .filter((h) => h.length > 0),
            }
          : {}),
        ...(input.defaultLanguage !== undefined ? { defaultLanguage: input.defaultLanguage } : {}),
        ...(input.enabledLanguages !== undefined
          ? { enabledLanguages: [...input.enabledLanguages] }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(sites.id, existing.id))
      .returning();

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'site.updated',
      targetType: 'site',
      targetId: existing.id,
      status: 'SUCCESS',
      metadata: { identifier, designIdentifier: input.designIdentifier },
    });

    return updated;
  }
}
