import { eq, sql } from 'drizzle-orm';
import type { AuthenticatedActor, LocalizedTextMap } from '@cms/shared-types';
import type { FieldTypeRegistry } from '@cms/field-types';
import type { CmsDatabase } from '../../db/client';
import { contents, contentTypes, fieldDefinitions } from '../../db/schema/index';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';
import { validateContentTypeNameSchema } from './name-schema';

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
  readonly nameSchema?: string;
  readonly isContainer?: boolean;
  readonly allowedChildTypes?: string[] | null;
  readonly fields: readonly CreateFieldDefinitionInput[];
}

/** Définition d'entrée pour mettre à jour un `ContentType` et ses champs. */
export interface UpdateContentTypeInput {
  readonly name?: LocalizedTextMap;
  readonly description?: LocalizedTextMap;
  readonly nameSchema?: string;
  readonly isContainer?: boolean;
  readonly allowedChildTypes?: string[] | null;
  readonly fields?: readonly CreateFieldDefinitionInput[];
}

/**
 * Valide une liste de `FieldDefinitions` contre le `FieldTypeRegistry` (unicité, existence du type, schéma Zod).
 */
export function validateFieldDefinitions(
  fieldTypes: FieldTypeRegistry,
  fields: readonly CreateFieldDefinitionInput[],
): Array<CreateFieldDefinitionInput & { validatedSettings: Record<string, unknown> }> {
  const fieldErrors: Record<string, string[]> = {};
  const seenIdentifiers = new Set<string>();
  const validatedFields: Array<
    CreateFieldDefinitionInput & { validatedSettings: Record<string, unknown> }
  > = [];

  for (const field of fields) {
    if (seenIdentifiers.has(field.identifier)) {
      fieldErrors[field.identifier] = [`Identifiant de champ dupliqué : "${field.identifier}".`];
      continue;
    }
    seenIdentifiers.add(field.identifier);

    const def = fieldTypes.get(field.fieldType);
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

  return validatedFields;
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
   * Liste tous les `ContentTypes` accompagnés de leurs `FieldDefinitions` et du nombre de contenus liés.
   */
  public async list(actor: AuthenticatedActor) {
    this.pdp.assertCan(actor, { module: 'content_type', action: 'read' });
    const types = await this.db.select().from(contentTypes);
    const defs = await this.db.select().from(fieldDefinitions);
    const usageRows = await this.db
      .select({
        contentTypeId: contents.contentTypeId,
        count: sql<number>`count(*)::int`,
      })
      .from(contents)
      .groupBy(contents.contentTypeId);
    const countByTypeId = new Map(usageRows.map((row) => [row.contentTypeId, Number(row.count)]));

    return types.map((ct) => ({
      ...ct,
      contentCount: countByTypeId.get(ct.id) ?? 0,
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

    const validatedFields = validateFieldDefinitions(this.fieldTypes, input.fields);

    const normalizedNameSchema = (input.nameSchema ?? '').trim();
    if (normalizedNameSchema.length > 0) {
      const schemaError = validateContentTypeNameSchema(
        normalizedNameSchema,
        validatedFields.map((f) => f.identifier),
      );
      if (schemaError) {
        throw new ValidationError(schemaError, { nameSchema: [schemaError] });
      }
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
          nameSchema: normalizedNameSchema,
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
   * Met à jour un `ContentType` (libellé, description, capacités conteneur et/ou définitions de champs)
   * dans une transaction atomique.
   *
   * @security Exige `content_type:manage`, valide chaque champ contre le `FieldTypeRegistry`
   *           et journalise l'opération dans `audit_logs`.
   */
  public async update(
    actor: AuthenticatedActor,
    identifier: string,
    input: UpdateContentTypeInput,
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    this.pdp.assertCan(actor, { module: 'content_type', action: 'manage' });

    const validatedFields =
      input.fields !== undefined ? validateFieldDefinitions(this.fieldTypes, input.fields) : null;

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(contentTypes)
        .where(eq(contentTypes.identifier, identifier))
        .limit(1);
      if (!existing) {
        throw new NotFoundError(`ContentType "${identifier}" introuvable.`);
      }

      const nextNameSchema =
        input.nameSchema !== undefined ? input.nameSchema.trim() : existing.nameSchema;
      if (nextNameSchema.length > 0) {
        const effectiveFieldIdents =
          validatedFields !== null
            ? validatedFields.map((f) => f.identifier)
            : (
                await tx
                  .select({ identifier: fieldDefinitions.identifier })
                  .from(fieldDefinitions)
                  .where(eq(fieldDefinitions.contentTypeId, existing.id))
              ).map((f) => f.identifier);
        const schemaError = validateContentTypeNameSchema(nextNameSchema, effectiveFieldIdents);
        if (schemaError) {
          throw new ValidationError(schemaError, { nameSchema: [schemaError] });
        }
      }

      const nextIsContainer = input.isContainer ?? existing.isContainer;
      const nextAllowedChildTypes = !nextIsContainer
        ? null
        : input.allowedChildTypes !== undefined
          ? input.allowedChildTypes
          : existing.allowedChildTypes;

      const [updated] = await tx
        .update(contentTypes)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.nameSchema !== undefined ? { nameSchema: nextNameSchema } : {}),
          isContainer: nextIsContainer,
          allowedChildTypes: nextAllowedChildTypes,
          updatedAt: new Date(),
        })
        .where(eq(contentTypes.id, existing.id))
        .returning();
      if (!updated) {
        throw new Error('Échec mise à jour du ContentType.');
      }

      if (validatedFields !== null) {
        await tx.delete(fieldDefinitions).where(eq(fieldDefinitions.contentTypeId, existing.id));
        if (validatedFields.length > 0) {
          await tx.insert(fieldDefinitions).values(
            validatedFields.map((field, index) => ({
              contentTypeId: existing.id,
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
      }

      const defs = await tx
        .select()
        .from(fieldDefinitions)
        .where(eq(fieldDefinitions.contentTypeId, existing.id));
      const sortedFields = defs.sort((a, b) => a.position - b.position);

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'content_type.updated',
        targetType: 'content_type',
        targetId: existing.id,
        status: 'SUCCESS',
        metadata: {
          identifier,
          isContainer: nextIsContainer,
          allowedChildTypes: nextAllowedChildTypes,
          fieldCount: sortedFields.length,
        },
      });

      return { ...updated, fields: sortedFields };
    });
  }

  /**
   * Met à jour la caractéristique conteneur (`isContainer` et `allowedChildTypes`) d'un `ContentType`.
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
    return this.update(actor, identifier, input, meta);
  }

  /**
   * Supprime un `ContentType` uniquement si aucun `Content` n'en dépend.
   *
   * @security Exige `content_type:manage`, bloque par contrôle applicatif + contrainte FK `ON DELETE RESTRICT`
   *           si des contenus existent, et journalise la suppression dans `audit_logs`.
   */
  public async delete(
    actor: AuthenticatedActor,
    identifier: string,
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ): Promise<void> {
    this.pdp.assertCan(actor, { module: 'content_type', action: 'manage' });

    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: contentTypes.id, identifier: contentTypes.identifier })
        .from(contentTypes)
        .where(eq(contentTypes.identifier, identifier))
        .limit(1);
      if (!existing) {
        throw new NotFoundError(`ContentType "${identifier}" introuvable.`);
      }

      const [usage] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(contents)
        .where(eq(contents.contentTypeId, existing.id));
      const dependentCount = Number(usage?.count ?? 0);
      if (dependentCount > 0) {
        throw new DomainConflictError(
          `Impossible de supprimer le ContentType "${identifier}" : ${dependentCount} contenu(s) en dépendent.`,
        );
      }

      try {
        await tx.delete(contentTypes).where(eq(contentTypes.id, existing.id));
      } catch (err) {
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: string }).code === '23503'
        ) {
          throw new DomainConflictError(
            `Impossible de supprimer le ContentType "${identifier}" : des contenus en dépendent.`,
          );
        }
        throw err;
      }

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'content_type.deleted',
        targetType: 'content_type',
        targetId: existing.id,
        status: 'SUCCESS',
        metadata: { identifier: existing.identifier },
      });
    });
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
