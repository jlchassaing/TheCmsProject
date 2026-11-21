import { eq } from 'drizzle-orm';
import type { AuthenticatedActor, LocalizedTextMap } from '@cms/shared-types';
import type { FieldTypeRegistry } from '@cms/field-types';
import type { CmsDatabase } from '../../db/client';
import { contentTypes, fieldDefinitions } from '../../db/schema/index';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';

/** Définition d'entrée pour créer un champ sur un `ContentType`. */
export interface CreateFieldDefinitionInput {
  readonly identifier: string;
  readonly fieldType: string;
  readonly label: LocalizedTextMap;
  readonly fieldGroup?: string;
  readonly position?: number;
  readonly isRequired?: boolean;
  readonly isTranslatable?: boolean;
  readonly isSearchable?: boolean;
  readonly settings?: Record<string, unknown>;
}

/** Définition d'entrée pour créer un `ContentType`. */
export interface CreateContentTypeInput {
  readonly identifier: string;
  readonly name: LocalizedTextMap;
  readonly description?: LocalizedTextMap;
  readonly isContainer?: boolean;
  readonly allowedChildTypes?: string[] | null;
  readonly fields: readonly CreateFieldDefinitionInput[];
}

/**
 * Service de gestion des `ContentTypes` et de leurs `FieldDefinitions` (`#8` `[M1-05]`).
 *
 * Valide chaque `fieldType` et ses `settings` contre le `FieldTypeRegistry` avant persistance.
 */
export class ContentTypeService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly fieldTypes: FieldTypeRegistry,
    private readonly audit: AuditService,
  ) {}

  /**
   * Liste tous les `ContentTypes` accompagnés de leurs `FieldDefinitions`.
   */
  public async list(actor: AuthenticatedActor) {
    this.pdp.assertCan(actor, { module: 'content_type', action: 'read' });
    const types = await this.db.select().from(contentTypes);
    const defs = await this.db.select().from(fieldDefinitions);
    return types.map((ct) => ({
      ...ct,
      fields: defs.filter((d) => d.contentTypeId === ct.id).sort((a, b) => a.position - b.position),
    }));
  }

  /**
   * Crée un nouveau `ContentType` et ses `FieldDefinitions` dans une transaction atomique.
   *
   * @security Exige `content_type:manage`, vérifie l'existence de chaque `FieldType`
   *           et valide strictement chaque `settings` par son schéma Zod.
   */
  public async create(
    actor: AuthenticatedActor,
    input: CreateContentTypeInput,
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'content_type', action: 'manage' });

    const fieldErrors: Record<string, string[]> = {};
    const validatedFields: Array<
      CreateFieldDefinitionInput & { validatedSettings: Record<string, unknown> }
    > = [];

    for (const field of input.fields) {
      const def = this.fieldTypes.get(field.fieldType);
      if (!def) {
        fieldErrors[field.identifier] = [`FieldType inconnu : "${field.fieldType}".`];
        continue;
      }
      const parsedSettings = def.settingsSchema.safeParse(field.settings ?? {});
      if (!parsedSettings.success) {
        fieldErrors[field.identifier] = parsedSettings.error.issues.map((i) => i.message);
        continue;
      }
      validatedFields.push({
        ...field,
        validatedSettings: parsedSettings.data as Record<string, unknown>,
      });
    }

    if (Object.keys(fieldErrors).length > 0) {
      throw new ValidationError('Définitions de champs invalides.', fieldErrors);
    }

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: contentTypes.id })
        .from(contentTypes)
        .where(eq(contentTypes.identifier, input.identifier))
        .limit(1);
      if (existing) {
        throw new DomainConflictError(`Le ContentType "${input.identifier}" existe déjà.`);
      }

      const [created] = await tx
        .insert(contentTypes)
        .values({
          identifier: input.identifier,
          name: input.name,
          description: input.description ?? {},
          isContainer: input.isContainer ?? false,
          allowedChildTypes: input.allowedChildTypes ?? null,
        })
        .returning();
      if (!created) {
        throw new Error('Échec création du ContentType.');
      }

      if (validatedFields.length > 0) {
        await tx.insert(fieldDefinitions).values(
          validatedFields.map((field, index) => ({
            contentTypeId: created.id,
            identifier: field.identifier,
            fieldType: field.fieldType,
            label: field.label,
            fieldGroup: field.fieldGroup ?? 'content',
            position: field.position ?? index,
            isRequired: field.isRequired ?? false,
            isTranslatable: field.isTranslatable ?? true,
            isSearchable: field.isSearchable ?? true,
            settings: field.validatedSettings,
          })),
        );
      }

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'content_type.created',
        targetType: 'content_type',
        targetId: created.id,
        status: 'SUCCESS',
        metadata: { identifier: created.identifier, fieldCount: validatedFields.length },
      });

      return created;
    });
  }

  /**
   * Met à jour la caractéristique conteneur (`isContainer` et `allowedChildTypes`) d'un `ContentType`.
   *
   * @security Exige `content_type:manage` et journalise l'opération dans `audit_logs`.
   */
  public async updateContainerConfig(
    actor: AuthenticatedActor,
    identifier: string,
    input: {
      readonly isContainer: boolean;
      readonly allowedChildTypes?: string[] | null;
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'content_type', action: 'manage' });

    const [existing] = await this.db
      .select()
      .from(contentTypes)
      .where(eq(contentTypes.identifier, identifier))
      .limit(1);
    if (!existing) {
      throw new NotFoundError(`ContentType "${identifier}" introuvable.`);
    }

    const [updated] = await this.db
      .update(contentTypes)
      .set({
        isContainer: input.isContainer,
        ...(input.allowedChildTypes !== undefined
          ? { allowedChildTypes: input.isContainer ? input.allowedChildTypes : null }
          : !input.isContainer
            ? { allowedChildTypes: null }
            : {}),
        updatedAt: new Date(),
      })
      .where(eq(contentTypes.id, existing.id))
      .returning();

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'content_type.container_updated',
      targetType: 'content_type',
      targetId: existing.id,
      status: 'SUCCESS',
      metadata: {
        identifier,
        isContainer: input.isContainer,
        allowedChildTypes: input.allowedChildTypes ?? null,
      },
    });

    return updated;
  }

  /**
   * Récupère un `ContentType` et ses champs par identifiant technique.
   */
  public async getByIdentifier(actor: AuthenticatedActor, identifier: string) {
    this.pdp.assertCan(actor, { module: 'content_type', action: 'read' });
    const [ct] = await this.db
      .select()
      .from(contentTypes)
      .where(eq(contentTypes.identifier, identifier))
      .limit(1);
    if (!ct) {
      throw new NotFoundError(`ContentType "${identifier}" introuvable.`);
    }
    const defs = await this.db
      .select()
      .from(fieldDefinitions)
      .where(eq(fieldDefinitions.contentTypeId, ct.id));
    return { ...ct, fields: defs.sort((a, b) => a.position - b.position) };
  }
}
