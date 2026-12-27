import { and, asc, desc, eq, inArray, isNull, like, ne, sql } from 'drizzle-orm';
import type {
  AuthenticatedActor,
  ContentDto,
  ContentStatus,
  LocationDto,
  LocationSortField,
  SortOrder,
} from '@cms/shared-types';
import { type FieldTypeRegistry, validateAndSanitizeContentFields } from '@cms/field-types';
import {
  validateAndSanitizeRichTextHtml,
  type RichTextFieldSettings,
} from '@cms/richtext-ckeditor';
import type { CmsDatabase } from '../../db/client';
import {
  contents,
  contentTranslations,
  contentTypes,
  contentVersions,
  fieldDefinitions,
  locations,
} from '../../db/schema/index';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';
import { resolveContentName } from '../content-types/name-schema';

/** Clé constante de verrou consultatif PostgreSQL (`pg_advisory_xact_lock`) pour les mutations structurelles d'arbre. */
const TREE_MUTATION_ADVISORY_LOCK_KEY = 4_200_001;

/** Contexte réseau pour la traçabilité d'audit. */
export interface OperationMeta {
  readonly ip?: string | null;
  readonly requestId?: string | null;
}

/**
 * Extrait les identifiants `bigint` des ancêtres depuis un `path_string` (ex. `/1/2/15/` -> `[1n, 2n, 15n]`).
 *
 * @param pathString - Chemin matérialisé normalisé.
 * @returns Liste ordonnée des identifiants `bigint` de la racine au nœud courant.
 */
export function parsePathIds(pathString: string): bigint[] {
  return pathString
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => BigInt(segment));
}

/**
 * Vérifie si déplacer `sourcePath` sous `targetParentPath` créerait un cycle hiérarchique.
 *
 * @security Empêche toute corruption d'arbre et boucle infinie (DoS).
 * @param sourcePath - Chemin matérialisé de la racine du sous-arbre déplacé.
 * @param targetParentPath - Chemin matérialisé du nouveau parent souhaité.
 * @returns `true` si un cycle serait créé.
 */
export function wouldCreateCycle(sourcePath: string, targetParentPath: string): boolean {
  const normSource = sourcePath.endsWith('/') ? sourcePath : `${sourcePath}/`;
  const normTarget = targetParentPath.endsWith('/') ? targetParentPath : `${targetParentPath}/`;
  return normTarget.startsWith(normSource);
}

/**
 * Calcule le nouveau `path_string` et la nouvelle `depth` d'un nœud appartenant à un sous-arbre déplacé.
 *
 * @param nodePath - Ancien chemin matérialisé du nœud (source ou descendant).
 * @param sourceOldPath - Ancien chemin matérialisé de la racine déplacée.
 * @param sourceNewPath - Nouveau chemin matérialisé de la racine déplacée.
 * @param depthDelta - Variation de profondeur (`newSourceDepth - oldSourceDepth`).
 * @param nodeOldDepth - Ancienne profondeur du nœud.
 * @returns Nouveau chemin matérialisé et nouvelle profondeur.
 */
export function computeMovedPathAndDepth(
  nodePath: string,
  sourceOldPath: string,
  sourceNewPath: string,
  depthDelta: number,
  nodeOldDepth: number,
): { readonly pathString: string; readonly depth: number } {
  const suffix = nodePath.slice(sourceOldPath.length);
  return {
    pathString: `${sourceNewPath}${suffix}`,
    depth: nodeOldDepth + depthDelta,
  };
}

/**
 * Service métier de gestion des `Contents` et de l'arbre unique de `Locations` (`#9` `[M1-06]`).
 *
 * Garantit :
 * - Multi-placement natif : un `Content` peut être associé à 1..N `Locations` sans duplication.
 * - Opérations d'arbre atomiques et verrouillées (`moveSubtree`, `setLocationHidden`, `removeLocation`).
 * - Vérifications RBAC/ABAC systématiques par sous-arbre (`PolicyDecisionPoint`).
 * - Exposition externe exclusivement par `publicId` (UUID), jamais par `id` séquentiel.
 */
export class LocationTreeService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly fieldTypes: FieldTypeRegistry,
    private readonly audit: AuditService,
  ) {}

  /**
   * Crée un nouveau `Content` (version 1 `DRAFT`) et sa `Location` principale sous `parentPublicId`.
   *
   * @security Vérifie `content:create` et `location:create_child` sur le sous-arbre parent,
   *           ainsi que la validation stricte des champs via `FieldTypeRegistry`.
   */
  public async createContentWithLocation(
    actor: AuthenticatedActor,
    input: {
      readonly parentPublicId: string;
      readonly contentTypeIdentifier: string;
      readonly sectionId: string;
      readonly languageCode: string;
      readonly name?: string;
      readonly fields: Record<string, unknown>;
      readonly priority?: number;
    },
    meta: OperationMeta = {},
  ): Promise<{ readonly content: ContentDto; readonly location: LocationDto }> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${TREE_MUTATION_ADVISORY_LOCK_KEY})`);

      const [parentRow] = await tx
        .select({
          location: locations,
          parentContentType: contentTypes,
        })
        .from(locations)
        .innerJoin(contents, eq(locations.contentId, contents.id))
        .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
        .where(eq(locations.publicId, input.parentPublicId))
        .limit(1);

      if (!parentRow) {
        throw new NotFoundError('Location parente introuvable.');
      }

      if (!parentRow.parentContentType.isContainer) {
        throw new DomainConflictError(
          `Le ContentType parent "${parentRow.parentContentType.identifier}" n'accepte pas d'enfants.`,
        );
      }

      if (
        parentRow.parentContentType.allowedChildTypes &&
        !parentRow.parentContentType.allowedChildTypes.includes(input.contentTypeIdentifier)
      ) {
        throw new DomainConflictError(
          `Le ContentType "${input.contentTypeIdentifier}" n'est pas autorisé sous ce parent.`,
        );
      }

      // SECURITY : vérification RBAC/ABAC sur le sous-arbre cible et le ContentType
      this.pdp.assertCan(actor, {
        module: 'content',
        action: 'create',
        resource: {
          locationPath: parentRow.location.pathString,
          contentType: input.contentTypeIdentifier,
          sectionId: input.sectionId,
          language: input.languageCode,
        },
      });
      this.pdp.assertCan(actor, {
        module: 'location',
        action: 'create_child',
        resource: {
          locationPath: parentRow.location.pathString,
          contentType: input.contentTypeIdentifier,
          sectionId: input.sectionId,
        },
      });

      const [contentType] = await tx
        .select()
        .from(contentTypes)
        .where(eq(contentTypes.identifier, input.contentTypeIdentifier))
        .limit(1);
      if (!contentType) {
        throw new NotFoundError(`ContentType "${input.contentTypeIdentifier}" introuvable.`);
      }

      const defs = await tx
        .select()
        .from(fieldDefinitions)
        .where(eq(fieldDefinitions.contentTypeId, contentType.id));

      const validation = validateAndSanitizeContentFields(this.fieldTypes, defs, input.fields);
      if (!validation.ok) {
        throw new ValidationError('Champs du contenu invalides.', validation.errors);
      }

      // SECURITY : passage obligatoire dans le validateur HTML5 CKEditor 5 synchronisé
      // pour tous les champs `core.rich_text` (liste blanche dérivée des settings + extensions)
      const finalFields: Record<string, unknown> = { ...validation.data };
      for (const def of defs) {
        if (def.fieldType === 'core.rich_text' && typeof finalFields[def.identifier] === 'string') {
          const rtResult = validateAndSanitizeRichTextHtml(
            finalFields[def.identifier] as string,
            def.settings as RichTextFieldSettings,
          );
          if (!rtResult.ok) {
            if (rtResult.injectionDetected) {
              await this.audit.record({
                actorUserId: actor.userId,
                actorIp: meta.ip ?? null,
                requestId: meta.requestId ?? null,
                action: 'security.richtext_injection_blocked',
                targetType: 'field',
                targetId: `${contentType.identifier}.${def.identifier}`,
                status: 'DENIED',
                metadata: { reasons: rtResult.reasons },
              });
            }
            throw new ValidationError('Contenu HTML riche rejeté par le validateur sécurité.', {
              [def.identifier]: [...rtResult.reasons],
            });
          }
          finalFields[def.identifier] = rtResult.html;
        }
      }

      const resolvedName = resolveContentName(contentType.nameSchema, finalFields, input.name);
      if (resolvedName.length === 0) {
        throw new ValidationError('Le nom du contenu est requis.', {
          name: ['Renseignez un nom ou remplissez les champs définis par le modèle de nommage.'],
        });
      }

      const [createdContent] = await tx
        .insert(contents)
        .values({
          contentTypeId: contentType.id,
          sectionId: input.sectionId,
          ownerId: actor.userId,
          currentVersionNo: 1,
          status: 'DRAFT',
        })
        .returning();
      if (!createdContent) {
        throw new Error('Échec création du Content.');
      }

      const [createdVersion] = await tx
        .insert(contentVersions)
        .values({
          contentId: createdContent.id,
          versionNo: 1,
          status: 'DRAFT',
          workflowState: 'draft',
          creatorId: actor.userId,
        })
        .returning();
      if (!createdVersion) {
        throw new Error('Échec création de ContentVersion.');
      }

      await tx.insert(contentTranslations).values({
        contentVersionId: createdVersion.id,
        languageCode: input.languageCode,
        name: resolvedName,
        fields: finalFields,
      });

      const isInheritedInvisible = parentRow.location.hidden || parentRow.location.invisible;
      const [createdLocation] = await tx
        .insert(locations)
        .values({
          parentId: parentRow.location.id,
          contentId: createdContent.id,
          pathString: '/pending/',
          depth: parentRow.location.depth + 1,
          priority: input.priority ?? 0,
          sortField: contentType.defaultSortField,
          sortOrder: contentType.defaultSortOrder,
          hidden: false,
          invisible: isInheritedInvisible,
        })
        .returning();
      if (!createdLocation) {
        throw new Error('Échec création de la Location.');
      }

      const finalPath = `${parentRow.location.pathString}${createdLocation.id.toString()}/`;
      await tx
        .update(locations)
        .set({ pathString: finalPath })
        .where(eq(locations.id, createdLocation.id));

      await tx
        .update(contents)
        .set({ mainLocationId: createdLocation.id })
        .where(eq(contents.id, createdContent.id));

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'content.created',
        targetType: 'content',
        targetId: createdContent.id,
        status: 'SUCCESS',
        metadata: {
          contentType: contentType.identifier,
          locationPublicId: createdLocation.publicId,
          pathString: finalPath,
        },
      });

      return {
        content: {
          id: createdContent.id,
          contentTypeIdentifier: contentType.identifier,
          sectionId: createdContent.sectionId,
          ownerId: createdContent.ownerId,
          mainLocationPublicId: createdLocation.publicId,
          currentVersionNo: createdContent.currentVersionNo,
          status: createdContent.status as ContentStatus,
          publishedAt: createdContent.publishedAt?.toISOString() ?? null,
          modifiedAt: createdContent.modifiedAt.toISOString(),
        },
        location: {
          publicId: createdLocation.publicId,
          parentPublicId: parentRow.location.publicId,
          contentId: createdContent.id,
          pathString: finalPath,
          depth: createdLocation.depth,
          priority: createdLocation.priority,
          sortField: createdLocation.sortField as LocationSortField,
          sortOrder: createdLocation.sortOrder as SortOrder,
          hidden: createdLocation.hidden,
          invisible: createdLocation.invisible,
          isMain: true,
          contentTypeIdentifier: contentType.identifier,
          isContainer: contentType.isContainer,
        },
      };
    });
  }

  /**
   * Associe un `Content` existant à une `Location` secondaire (multi-placement sans duplication).
   *
   * @security Exige `content:read` sur le contenu et `location:create_child` sur le parent cible.
   */
  public async addSecondaryLocation(
    actor: AuthenticatedActor,
    contentId: string,
    targetParentPublicId: string,
    meta: OperationMeta = {},
  ): Promise<LocationDto> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${TREE_MUTATION_ADVISORY_LOCK_KEY})`);

      const [contentRow] = await tx
        .select({ content: contents, contentType: contentTypes })
        .from(contents)
        .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
        .where(eq(contents.id, contentId))
        .limit(1);
      if (!contentRow) {
        throw new NotFoundError('Contenu introuvable.');
      }

      const [parentRow] = await tx
        .select({ location: locations, parentType: contentTypes })
        .from(locations)
        .innerJoin(contents, eq(locations.contentId, contents.id))
        .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
        .where(eq(locations.publicId, targetParentPublicId))
        .limit(1);
      if (!parentRow) {
        throw new NotFoundError('Location parente cible introuvable.');
      }
      if (!parentRow.parentType.isContainer) {
        throw new DomainConflictError("La Location cible n'est pas un conteneur.");
      }
      if (
        parentRow.parentType.allowedChildTypes &&
        !parentRow.parentType.allowedChildTypes.includes(contentRow.contentType.identifier)
      ) {
        throw new DomainConflictError(
          `Le ContentType "${contentRow.contentType.identifier}" n'est pas autorisé sous "${parentRow.parentType.identifier}".`,
        );
      }

      this.pdp.assertCan(actor, {
        module: 'location',
        action: 'create_child',
        resource: {
          locationPath: parentRow.location.pathString,
          contentType: contentRow.contentType.identifier,
          sectionId: contentRow.content.sectionId,
          ownerId: contentRow.content.ownerId,
        },
      });

      const [duplicate] = await tx
        .select({ id: locations.id })
        .from(locations)
        .where(
          and(eq(locations.parentId, parentRow.location.id), eq(locations.contentId, contentId)),
        )
        .limit(1);
      if (duplicate) {
        throw new DomainConflictError('Ce contenu possède déjà une Location sous ce parent.');
      }

      const isInheritedInvisible = parentRow.location.hidden || parentRow.location.invisible;
      const [created] = await tx
        .insert(locations)
        .values({
          parentId: parentRow.location.id,
          contentId,
          pathString: '/pending/',
          depth: parentRow.location.depth + 1,
          hidden: false,
          invisible: isInheritedInvisible,
        })
        .returning();
      if (!created) {
        throw new Error('Échec ajout de Location secondaire.');
      }

      const finalPath = `${parentRow.location.pathString}${created.id.toString()}/`;
      await tx.update(locations).set({ pathString: finalPath }).where(eq(locations.id, created.id));

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'location.secondary_added',
        targetType: 'location',
        targetId: created.publicId,
        status: 'SUCCESS',
        metadata: { contentId, pathString: finalPath },
      });

      return {
        publicId: created.publicId,
        parentPublicId: parentRow.location.publicId,
        contentId,
        pathString: finalPath,
        depth: created.depth,
        priority: created.priority,
        sortField: created.sortField as LocationSortField,
        sortOrder: created.sortOrder as SortOrder,
        hidden: created.hidden,
        invisible: created.invisible,
        isMain: false,
      };
    });
  }

  /**
   * Déplace atomiquement une `Location` et tout son sous-arbre vers un nouveau parent.
   *
   * @security Contrôle double RBAC/ABAC : `location:move` sur la source ET `location:create_child`
   *           sur la destination. Empêche tout cycle hiérarchique et recalcule `path_string`,
   *           `depth` et `invisible` sur tous les descendants.
   */
  public async moveSubtree(
    actor: AuthenticatedActor,
    sourcePublicId: string,
    targetParentPublicId: string,
    meta: OperationMeta = {},
  ): Promise<LocationDto> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${TREE_MUTATION_ADVISORY_LOCK_KEY})`);

      const [sourceRow] = await tx
        .select({
          location: locations,
          content: contents,
          contentType: contentTypes,
        })
        .from(locations)
        .innerJoin(contents, eq(locations.contentId, contents.id))
        .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
        .where(eq(locations.publicId, sourcePublicId))
        .limit(1);
      if (!sourceRow) {
        throw new NotFoundError('Location source introuvable.');
      }
      if (sourceRow.location.parentId === null) {
        throw new DomainConflictError('La Location racine ne peut pas être déplacée.');
      }

      const [targetRow] = await tx
        .select({
          location: locations,
          parentType: contentTypes,
        })
        .from(locations)
        .innerJoin(contents, eq(locations.contentId, contents.id))
        .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
        .where(eq(locations.publicId, targetParentPublicId))
        .limit(1);
      if (!targetRow) {
        throw new NotFoundError('Location parente cible introuvable.');
      }
      if (!targetRow.parentType.isContainer) {
        throw new DomainConflictError("La Location cible n'est pas un conteneur.");
      }
      if (
        targetRow.parentType.allowedChildTypes &&
        !targetRow.parentType.allowedChildTypes.includes(sourceRow.contentType.identifier)
      ) {
        throw new DomainConflictError(
          `Le ContentType "${sourceRow.contentType.identifier}" n'est pas autorisé sous "${targetRow.parentType.identifier}".`,
        );
      }

      // INVARIANT : prévention stricte de cycle hiérarchique
      if (wouldCreateCycle(sourceRow.location.pathString, targetRow.location.pathString)) {
        throw new DomainConflictError(
          'Déplacement interdit : la cible est la source ou un descendant de la source (cycle).',
        );
      }

      // SECURITY : vérification double source ET destination
      this.pdp.assertCan(actor, {
        module: 'location',
        action: 'move',
        resource: {
          locationPath: sourceRow.location.pathString,
          contentType: sourceRow.contentType.identifier,
          sectionId: sourceRow.content.sectionId,
          ownerId: sourceRow.content.ownerId,
        },
      });
      this.pdp.assertCan(actor, {
        module: 'location',
        action: 'create_child',
        resource: {
          locationPath: targetRow.location.pathString,
          contentType: sourceRow.contentType.identifier,
          sectionId: sourceRow.content.sectionId,
        },
      });

      const oldSourcePath = sourceRow.location.pathString;
      const newSourcePath = `${targetRow.location.pathString}${sourceRow.location.id.toString()}/`;
      const newSourceDepth = targetRow.location.depth + 1;
      const depthDelta = newSourceDepth - sourceRow.location.depth;

      const subtreeNodes = await tx
        .select()
        .from(locations)
        .where(like(locations.pathString, `${oldSourcePath}%`))
        .orderBy(asc(locations.depth));

      const targetBlocksVisibility = targetRow.location.hidden || targetRow.location.invisible;
      const hiddenAncestorPaths = new Set<string>();

      for (const node of subtreeNodes) {
        const moved = computeMovedPathAndDepth(
          node.pathString,
          oldSourcePath,
          newSourcePath,
          depthDelta,
          node.depth,
        );
        const hasHiddenMovedAncestor = [...hiddenAncestorPaths].some((hp) =>
          moved.pathString.startsWith(hp),
        );
        const nextInvisible = targetBlocksVisibility || node.hidden || hasHiddenMovedAncestor;
        if (node.hidden) {
          hiddenAncestorPaths.add(moved.pathString);
        }

        await tx
          .update(locations)
          .set({
            parentId: node.id === sourceRow.location.id ? targetRow.location.id : node.parentId,
            pathString: moved.pathString,
            depth: moved.depth,
            invisible: nextInvisible,
            updatedAt: new Date(),
          })
          .where(eq(locations.id, node.id));
      }

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'location.moved',
        targetType: 'location',
        targetId: sourceRow.location.publicId,
        status: 'SUCCESS',
        metadata: {
          oldPath: oldSourcePath,
          newPath: newSourcePath,
          affectedNodes: subtreeNodes.length,
        },
      });

      return {
        publicId: sourceRow.location.publicId,
        parentPublicId: targetRow.location.publicId,
        contentId: sourceRow.content.id,
        pathString: newSourcePath,
        depth: newSourceDepth,
        priority: sourceRow.location.priority,
        sortField: sourceRow.location.sortField as LocationSortField,
        sortOrder: sourceRow.location.sortOrder as SortOrder,
        hidden: sourceRow.location.hidden,
        invisible: targetBlocksVisibility || sourceRow.location.hidden,
        isMain: sourceRow.content.mainLocationId === sourceRow.location.id,
      };
    });
  }

  /**
   * Masque ou affiche une `Location` et propage exactement l'état `invisible` sur son sous-arbre.
   *
   * @security Vérifie `location:hide` sur le sous-arbre cible.
   */
  public async setLocationHidden(
    actor: AuthenticatedActor,
    locationPublicId: string,
    hidden: boolean,
    meta: OperationMeta = {},
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${TREE_MUTATION_ADVISORY_LOCK_KEY})`);

      const [targetRow] = await tx
        .select({ location: locations, content: contents, contentType: contentTypes })
        .from(locations)
        .innerJoin(contents, eq(locations.contentId, contents.id))
        .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
        .where(eq(locations.publicId, locationPublicId))
        .limit(1);
      if (!targetRow) {
        throw new NotFoundError('Location introuvable.');
      }

      this.pdp.assertCan(actor, {
        module: 'location',
        action: 'hide',
        resource: {
          locationPath: targetRow.location.pathString,
          contentType: targetRow.contentType.identifier,
          sectionId: targetRow.content.sectionId,
          ownerId: targetRow.content.ownerId,
        },
      });

      // Vérifier si un ancêtre strict est lui-même masqué
      const ancestorIds = parsePathIds(targetRow.location.pathString).filter(
        (id) => id !== targetRow.location.id,
      );
      let hasHiddenStrictAncestor = false;
      if (ancestorIds.length > 0) {
        const hiddenAncestors = await tx
          .select({ id: locations.id })
          .from(locations)
          .where(and(inArray(locations.id, ancestorIds), eq(locations.hidden, true)))
          .limit(1);
        hasHiddenStrictAncestor = hiddenAncestors.length > 0;
      }

      const subtree = await tx
        .select()
        .from(locations)
        .where(like(locations.pathString, `${targetRow.location.pathString}%`))
        .orderBy(asc(locations.depth));

      const hiddenSubtreePaths = new Set<string>();
      for (const node of subtree) {
        const nodeHidden = node.id === targetRow.location.id ? hidden : node.hidden;
        const blockedByDescendantHidden = [...hiddenSubtreePaths].some((hp) =>
          node.pathString.startsWith(hp),
        );
        const nextInvisible = hasHiddenStrictAncestor || nodeHidden || blockedByDescendantHidden;
        if (nodeHidden) {
          hiddenSubtreePaths.add(node.pathString);
        }

        await tx
          .update(locations)
          .set({
            hidden: nodeHidden,
            invisible: nextInvisible,
            updatedAt: new Date(),
          })
          .where(eq(locations.id, node.id));
      }

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: hidden ? 'location.hidden' : 'location.unhidden',
        targetType: 'location',
        targetId: targetRow.location.publicId,
        status: 'SUCCESS',
        metadata: { pathString: targetRow.location.pathString, affectedNodes: subtree.length },
      });
    });
  }

  /**
   * Supprime une `Location` : si le `Content` possède d'autres `Locations`, il est préservé
   * (et une nouvelle `mainLocation` est promue si nécessaire) ; sinon le `Content` passe en `TRASHED`.
   */
  public async removeLocation(
    actor: AuthenticatedActor,
    locationPublicId: string,
    meta: OperationMeta = {},
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${TREE_MUTATION_ADVISORY_LOCK_KEY})`);

      const [targetRow] = await tx
        .select({ location: locations, content: contents, contentType: contentTypes })
        .from(locations)
        .innerJoin(contents, eq(locations.contentId, contents.id))
        .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
        .where(eq(locations.publicId, locationPublicId))
        .limit(1);
      if (!targetRow) {
        throw new NotFoundError('Location introuvable.');
      }
      if (targetRow.location.parentId === null) {
        throw new DomainConflictError('La Location racine ne peut pas être supprimée.');
      }

      this.pdp.assertCan(actor, {
        module: 'location',
        action: 'delete',
        resource: {
          locationPath: targetRow.location.pathString,
          contentType: targetRow.contentType.identifier,
          sectionId: targetRow.content.sectionId,
          ownerId: targetRow.content.ownerId,
        },
      });

      const otherLocations = await tx
        .select()
        .from(locations)
        .where(
          and(
            eq(locations.contentId, targetRow.content.id),
            ne(locations.id, targetRow.location.id),
          ),
        )
        .orderBy(asc(locations.createdAt));

      if (otherLocations.length > 0 && targetRow.content.mainLocationId === targetRow.location.id) {
        await tx
          .update(contents)
          .set({ mainLocationId: otherLocations[0]!.id, modifiedAt: new Date() })
          .where(eq(contents.id, targetRow.content.id));
      } else if (otherLocations.length === 0) {
        await tx
          .update(contents)
          .set({ mainLocationId: null, status: 'TRASHED', modifiedAt: new Date() })
          .where(eq(contents.id, targetRow.content.id));
      }

      await tx.delete(locations).where(eq(locations.id, targetRow.location.id));

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'location.deleted',
        targetType: 'location',
        targetId: targetRow.location.publicId,
        status: 'SUCCESS',
        metadata: {
          contentId: targetRow.content.id,
          remainingLocations: otherLocations.length,
        },
      });
    });
  }

  /**
   * Retourne le fil d'Ariane (ancêtres de la racine au nœud courant) en O(1) via `path_string`.
   */
  public async getBreadcrumbs(
    actor: AuthenticatedActor,
    locationPublicId: string,
  ): Promise<LocationDto[]> {
    const [target] = await this.db
      .select({ location: locations, content: contents, contentType: contentTypes })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(locations.publicId, locationPublicId))
      .limit(1);
    if (!target) {
      throw new NotFoundError('Location introuvable.');
    }

    this.pdp.assertCan(actor, {
      module: 'location',
      action: 'read',
      resource: {
        locationPath: target.location.pathString,
        contentType: target.contentType.identifier,
        sectionId: target.content.sectionId,
        ownerId: target.content.ownerId,
      },
    });

    const ids = parsePathIds(target.location.pathString);
    const rows = await this.db
      .select({
        location: locations,
        mainLocationId: contents.mainLocationId,
        contentTypeIdentifier: contentTypes.identifier,
        isContainer: contentTypes.isContainer,
      })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(inArray(locations.id, ids))
      .orderBy(asc(locations.depth));

    const namesByContentId = await this.loadPreferredContentNames(
      rows.map((r) => r.location.contentId),
    );
    const publicIdById = new Map(rows.map((r) => [r.location.id, r.location.publicId]));

    return rows.map((row) => ({
      publicId: row.location.publicId,
      parentPublicId: row.location.parentId
        ? (publicIdById.get(row.location.parentId) ?? null)
        : null,
      contentId: row.location.contentId,
      pathString: row.location.pathString,
      depth: row.location.depth,
      priority: row.location.priority,
      sortField: row.location.sortField as LocationSortField,
      sortOrder: row.location.sortOrder as SortOrder,
      hidden: row.location.hidden,
      invisible: row.location.invisible,
      isMain: row.mainLocationId === row.location.id,
      ...(namesByContentId.has(row.location.contentId)
        ? { contentName: namesByContentId.get(row.location.contentId)! }
        : {}),
      contentTypeIdentifier: row.contentTypeIdentifier,
      isContainer: row.isContainer,
    }));
  }

  /**
   * Retourne les 3 nœuds racines fonctionnels par zone Back-office :
   * - `content` (`/1/4/` — section `content`, `site_root`)
   * - `media` (`/1/3/` — section `media`)
   * - `users` (`/1/2/` — section `users`)
   *
   * @security Filtre chaque racine via `pdp.can(actor, location:read)` : une branche
   *           hors périmètre RBAC/ABAC retourne `null` sans exposer son existence.
   */
  public async getSectionRoots(actor: AuthenticatedActor): Promise<{
    readonly content: LocationDto | null;
    readonly media: LocationDto | null;
    readonly users: LocationDto | null;
  }> {
    const canonicalPaths = ['/1/4/', '/1/3/', '/1/2/'];
    const rows = await this.db
      .select({ location: locations, content: contents, contentType: contentTypes })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(inArray(locations.pathString, canonicalPaths));

    const namesByContentId = await this.loadPreferredContentNames(rows.map((r) => r.content.id));

    const toAllowedDto = (path: string): LocationDto | null => {
      const row = rows.find((r) => r.location.pathString === path);
      if (!row) {
        return null;
      }
      const allowed = this.pdp.can(actor, {
        module: 'location',
        action: 'read',
        resource: {
          locationPath: row.location.pathString,
          contentType: row.contentType.identifier,
          sectionId: row.content.sectionId,
          ownerId: row.content.ownerId,
        },
      });
      if (!allowed) {
        return null;
      }
      return {
        publicId: row.location.publicId,
        parentPublicId: null,
        contentId: row.content.id,
        pathString: row.location.pathString,
        depth: row.location.depth,
        priority: row.location.priority,
        sortField: row.location.sortField as LocationSortField,
        sortOrder: row.location.sortOrder as SortOrder,
        hidden: row.location.hidden,
        invisible: row.location.invisible,
        isMain: row.content.mainLocationId === row.location.id,
        ...(namesByContentId.has(row.content.id)
          ? { contentName: namesByContentId.get(row.content.id)! }
          : {}),
        contentTypeIdentifier: row.contentType.identifier,
        isContainer: row.contentType.isContainer,
      };
    };

    return {
      content: toAllowedDto('/1/4/'),
      media: toAllowedDto('/1/3/'),
      users: toAllowedDto('/1/2/'),
    };
  }

  /**
   * Retourne la `Location` racine de l'arbre (`/1/`) pour initialiser l'explorateur Admin.
   */
  public async getRootLocation(actor: AuthenticatedActor): Promise<LocationDto> {
    const [row] = await this.db
      .select({ location: locations, content: contents, contentType: contentTypes })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(isNull(locations.parentId))
      .limit(1);
    if (!row) {
      throw new NotFoundError('Location racine introuvable (exécutez db:seed).');
    }

    this.pdp.assertCan(actor, {
      module: 'location',
      action: 'read',
      resource: {
        locationPath: row.location.pathString,
        contentType: row.contentType.identifier,
        sectionId: row.content.sectionId,
        ownerId: row.content.ownerId,
      },
    });

    const namesByContentId = await this.loadPreferredContentNames([row.content.id]);
    return {
      publicId: row.location.publicId,
      parentPublicId: null,
      contentId: row.content.id,
      pathString: row.location.pathString,
      depth: row.location.depth,
      priority: row.location.priority,
      sortField: row.location.sortField as LocationSortField,
      sortOrder: row.location.sortOrder as SortOrder,
      hidden: row.location.hidden,
      invisible: row.location.invisible,
      isMain: row.content.mainLocationId === row.location.id,
      ...(namesByContentId.has(row.content.id)
        ? { contentName: namesByContentId.get(row.content.id)! }
        : {}),
      contentTypeIdentifier: row.contentType.identifier,
      isContainer: row.contentType.isContainer,
    };
  }

  /**
   * Retourne les détails complets d'un `Content` : métadonnées, traductions courantes et
   * l'ensemble de ses `Locations` associées (multi-placement).
   */
  public async getContentDetails(actor: AuthenticatedActor, contentId: string) {
    const [row] = await this.db
      .select({ content: contents, contentType: contentTypes })
      .from(contents)
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(contents.id, contentId))
      .limit(1);
    if (!row) {
      throw new NotFoundError('Contenu introuvable.');
    }

    const contentLocs = await this.db
      .select()
      .from(locations)
      .where(eq(locations.contentId, contentId))
      .orderBy(asc(locations.depth));

    const mainLoc = contentLocs.find((l) => l.id === row.content.mainLocationId) ?? contentLocs[0];
    this.pdp.assertCan(actor, {
      module: 'content',
      action: 'read',
      resource: {
        ...(mainLoc ? { locationPath: mainLoc.pathString } : {}),
        contentType: row.contentType.identifier,
        sectionId: row.content.sectionId,
        ownerId: row.content.ownerId,
      },
    });

    const [version] = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(
          eq(contentVersions.contentId, contentId),
          eq(contentVersions.versionNo, row.content.currentVersionNo),
        ),
      )
      .limit(1);

    const translations = version
      ? await this.db
          .select()
          .from(contentTranslations)
          .where(eq(contentTranslations.contentVersionId, version.id))
      : [];

    const defs = await this.db
      .select()
      .from(fieldDefinitions)
      .where(eq(fieldDefinitions.contentTypeId, row.contentType.id))
      .orderBy(asc(fieldDefinitions.position));

    return {
      content: {
        id: row.content.id,
        contentTypeIdentifier: row.contentType.identifier,
        sectionId: row.content.sectionId,
        ownerId: row.content.ownerId,
        mainLocationPublicId: mainLoc?.publicId ?? '',
        currentVersionNo: row.content.currentVersionNo,
        status: row.content.status as ContentStatus,
        publishedAt: row.content.publishedAt?.toISOString() ?? null,
        modifiedAt: row.content.modifiedAt.toISOString(),
      },
      fieldDefinitions: defs,
      translations,
      locations: contentLocs.map((loc) => ({
        publicId: loc.publicId,
        parentPublicId: null,
        contentId: loc.contentId,
        pathString: loc.pathString,
        depth: loc.depth,
        priority: loc.priority,
        sortField: loc.sortField as LocationSortField,
        sortOrder: loc.sortOrder as SortOrder,
        hidden: loc.hidden,
        invisible: loc.invisible,
        isMain: row.content.mainLocationId === loc.id,
      })),
    };
  }

  /**
   * Liste les enfants directs d'une `Location` parente selon son critère de tri.
   */
  public async listChildren(
    actor: AuthenticatedActor,
    parentPublicId: string,
    pagination: { readonly limit?: number; readonly offset?: number } = {},
  ): Promise<LocationDto[]> {
    const [parent] = await this.db
      .select({ location: locations, content: contents, contentType: contentTypes })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(locations.publicId, parentPublicId))
      .limit(1);
    if (!parent) {
      throw new NotFoundError('Location parente introuvable.');
    }

    this.pdp.assertCan(actor, {
      module: 'location',
      action: 'read',
      resource: {
        locationPath: parent.location.pathString,
        contentType: parent.contentType.identifier,
        sectionId: parent.content.sectionId,
        ownerId: parent.content.ownerId,
      },
    });

    const limit = Math.min(Math.max(pagination.limit ?? 50, 1), 200);
    const offset = Math.max(pagination.offset ?? 0, 0);
    const orderExpr =
      parent.location.sortOrder === 'DESC' ? desc(locations.priority) : asc(locations.priority);

    const rows = await this.db
      .select({
        location: locations,
        mainLocationId: contents.mainLocationId,
        contentTypeIdentifier: contentTypes.identifier,
        isContainer: contentTypes.isContainer,
      })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(locations.parentId, parent.location.id))
      .orderBy(orderExpr, asc(locations.id))
      .limit(limit)
      .offset(offset);

    const namesByContentId = await this.loadPreferredContentNames(
      rows.map((r) => r.location.contentId),
    );

    return rows.map((row) => ({
      publicId: row.location.publicId,
      parentPublicId: parent.location.publicId,
      contentId: row.location.contentId,
      pathString: row.location.pathString,
      depth: row.location.depth,
      priority: row.location.priority,
      sortField: row.location.sortField as LocationSortField,
      sortOrder: row.location.sortOrder as SortOrder,
      hidden: row.location.hidden,
      invisible: row.location.invisible,
      isMain: row.mainLocationId === row.location.id,
      ...(namesByContentId.has(row.location.contentId)
        ? { contentName: namesByContentId.get(row.location.contentId)! }
        : {}),
      contentTypeIdentifier: row.contentTypeIdentifier,
      isContainer: row.isContainer,
    }));
  }

  /**
   * Charge le nom traduit préféré (`fr-FR` par défaut, sinon première langue disponible)
   * pour un lot de `contentIds` afin d'enrichir l'affichage de l'arbre.
   */
  private async loadPreferredContentNames(
    contentIds: readonly string[],
    preferredLanguage = 'fr-FR',
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (contentIds.length === 0) {
      return map;
    }

    const rows = await this.db
      .select({
        contentId: contentVersions.contentId,
        languageCode: contentTranslations.languageCode,
        name: contentTranslations.name,
      })
      .from(contentVersions)
      .innerJoin(contentTranslations, eq(contentTranslations.contentVersionId, contentVersions.id))
      .where(inArray(contentVersions.contentId, [...new Set(contentIds)]));

    for (const row of rows) {
      if (!map.has(row.contentId) || row.languageCode === preferredLanguage) {
        map.set(row.contentId, row.name);
      }
    }
    return map;
  }
}
