import { and, eq, isNotNull, lte } from 'drizzle-orm';
import type { AuthenticatedActor } from '@cms/shared-types';
import type { CmsDatabase } from '../../db/client';
import { contents, contentTypes, contentVersions, locations } from '../../db/schema/index';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';
import type { ContentVersioningService } from '../versioning/versioning.service';

/** Actions de transition supportées par le workflow éditorial multi-étapes. */
export type WorkflowAction = 'submit' | 'approve' | 'reject' | 'publish';

/** Résultat calculé par la machine d'état du workflow éditorial. */
export interface WorkflowTransitionSpec {
  readonly nextStatus: 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED';
  readonly nextWorkflowState: 'draft' | 'in_review' | 'approved' | 'published';
  readonly requiredPermission: { readonly module: string; readonly action: string };
}

/**
 * Évalue de façon pure et déterministe la validité d'une transition de workflow éditorial.
 *
 * Cycle autorisé :
 * - `draft` --(`submit`)--> `in_review`
 * - `in_review` --(`approve`)--> `approved`
 * - `in_review` --(`reject`, commentaire obligatoire)--> `draft`
 * - `approved` | `draft` --(`publish`)--> `published`
 *
 * @param currentState - État courant de la version (`draft`, `in_review`, `approved`, `published`, `archived`).
 * @param action - Action demandée.
 * @param comment - Commentaire optionnel (obligatoire pour `reject`).
 * @throws {DomainConflictError} Si la transition est interdite depuis l'état courant.
 * @throws {ValidationError} Si un rejet est demandé sans commentaire explicatif.
 */
export function resolveWorkflowTransition(
  currentState: string,
  action: WorkflowAction,
  comment?: string,
): WorkflowTransitionSpec {
  if (action === 'submit') {
    if (currentState !== 'draft') {
      throw new DomainConflictError(
        `Impossible de soumettre en revue depuis l'état "${currentState}".`,
      );
    }
    return {
      nextStatus: 'IN_REVIEW',
      nextWorkflowState: 'in_review',
      requiredPermission: { module: 'workflow', action: 'submit' },
    };
  }

  if (action === 'approve') {
    if (currentState !== 'in_review') {
      throw new DomainConflictError(`Impossible d'approuver depuis l'état "${currentState}".`);
    }
    return {
      nextStatus: 'APPROVED',
      nextWorkflowState: 'approved',
      requiredPermission: { module: 'workflow', action: 'approve' },
    };
  }

  if (action === 'reject') {
    if (currentState !== 'in_review') {
      throw new DomainConflictError(`Impossible de rejeter depuis l'état "${currentState}".`);
    }
    if (!comment || comment.trim().length < 3) {
      throw new ValidationError('Un commentaire explicatif est obligatoire lors d’un rejet.');
    }
    return {
      nextStatus: 'DRAFT',
      nextWorkflowState: 'draft',
      requiredPermission: { module: 'workflow', action: 'approve' },
    };
  }

  // action === 'publish'
  if (currentState !== 'approved' && currentState !== 'draft') {
    throw new DomainConflictError(`Impossible de publier depuis l'état "${currentState}".`);
  }
  return {
    nextStatus: 'PUBLISHED',
    nextWorkflowState: 'published',
    requiredPermission: { module: 'content', action: 'publish' },
  };
}

/**
 * Service de gestion du workflow éditorial multi-étapes et de la publication programmée (`#17`).
 */
export class WorkflowService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly versioning: ContentVersioningService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Exécute une transition de workflow sur une version donnée après contrôle RBAC/ABAC.
   */
  public async transition(
    actor: AuthenticatedActor,
    contentId: string,
    versionNo: number,
    input: { readonly action: WorkflowAction; readonly comment?: string },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    const [row] = await this.db
      .select({ content: contents, contentType: contentTypes })
      .from(contents)
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(contents.id, contentId))
      .limit(1);
    if (!row) {
      throw new NotFoundError('Contenu introuvable.');
    }

    const [version] = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(eq(contentVersions.contentId, contentId), eq(contentVersions.versionNo, versionNo)),
      )
      .limit(1);
    if (!version) {
      throw new NotFoundError(`Version v${versionNo} introuvable.`);
    }

    const spec = resolveWorkflowTransition(version.workflowState, input.action, input.comment);

    const [mainLoc] = row.content.mainLocationId
      ? await this.db
          .select()
          .from(locations)
          .where(eq(locations.id, row.content.mainLocationId))
          .limit(1)
      : [];

    this.pdp.assertCan(actor, {
      module: spec.requiredPermission.module,
      action: spec.requiredPermission.action,
      resource: {
        ...(mainLoc ? { locationPath: mainLoc.pathString } : {}),
        contentType: row.contentType.identifier,
        sectionId: row.content.sectionId,
        ownerId: row.content.ownerId,
      },
    });

    if (input.action === 'publish') {
      return this.versioning.publishVersionInternal(contentId, versionNo, actor.userId, meta);
    }

    const noteSuffix = input.comment ? ` [${input.action}: ${input.comment.trim()}]` : '';
    await this.db
      .update(contentVersions)
      .set({
        status: spec.nextStatus,
        workflowState: spec.nextWorkflowState,
        changeNote: `${version.changeNote}${noteSuffix}`.trim(),
        updatedAt: new Date(),
      })
      .where(eq(contentVersions.id, version.id));

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: `workflow.${input.action}`,
      targetType: 'content_version',
      targetId: `${contentId}:v${versionNo}`,
      status: 'SUCCESS',
      metadata: {
        fromState: version.workflowState,
        toState: spec.nextWorkflowState,
        comment: input.comment ?? null,
      },
    });

    return { contentId, versionNo, status: spec.nextStatus, workflowState: spec.nextWorkflowState };
  }

  /**
   * Programme une date/heure UTC de publication (`publishAt`) et/ou dépublication (`unpublishAt`).
   */
  public async schedulePublication(
    actor: AuthenticatedActor,
    contentId: string,
    versionNo: number,
    input: { readonly publishAt?: Date | null; readonly unpublishAt?: Date | null },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    if (input.publishAt && input.unpublishAt && input.unpublishAt <= input.publishAt) {
      throw new ValidationError('unpublishAt doit être strictement postérieure à publishAt.');
    }

    this.pdp.assertCan(actor, { module: 'content', action: 'publish' });

    const [version] = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(eq(contentVersions.contentId, contentId), eq(contentVersions.versionNo, versionNo)),
      )
      .limit(1);
    if (!version) {
      throw new NotFoundError(`Version v${versionNo} introuvable.`);
    }

    await this.db
      .update(contentVersions)
      .set({
        publishAt: input.publishAt ?? null,
        unpublishAt: input.unpublishAt ?? null,
        updatedAt: new Date(),
      })
      .where(eq(contentVersions.id, version.id));

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'workflow.scheduled',
      targetType: 'content_version',
      targetId: `${contentId}:v${versionNo}`,
      status: 'SUCCESS',
      metadata: {
        publishAt: input.publishAt?.toISOString() ?? null,
        unpublishAt: input.unpublishAt?.toISOString() ?? null,
      },
    });

    return {
      contentId,
      versionNo,
      publishAt: input.publishAt ?? null,
      unpublishAt: input.unpublishAt ?? null,
    };
  }

  /**
   * Exécution idempotente (destinée au worker périodique) des publications et dépublications
   * programmées échues à l'instant `now` (UTC).
   */
  public async processDueScheduledVersions(now = new Date()): Promise<{
    readonly publishedCount: number;
    readonly unpublishedCount: number;
  }> {
    const duePublish = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(
          eq(contentVersions.status, 'APPROVED'),
          isNotNull(contentVersions.publishAt),
          lte(contentVersions.publishAt, now),
        ),
      );

    let publishedCount = 0;
    for (const v of duePublish) {
      await this.versioning.publishVersionInternal(v.contentId, v.versionNo, null);
      publishedCount += 1;
    }

    const dueUnpublish = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(
          eq(contentVersions.status, 'PUBLISHED'),
          isNotNull(contentVersions.unpublishAt),
          lte(contentVersions.unpublishAt, now),
        ),
      );

    let unpublishedCount = 0;
    for (const v of dueUnpublish) {
      await this.db
        .update(contentVersions)
        .set({ status: 'ARCHIVED', workflowState: 'archived', updatedAt: now })
        .where(eq(contentVersions.id, v.id));
      await this.db
        .update(contents)
        .set({ status: 'DRAFT', modifiedAt: now })
        .where(eq(contents.id, v.contentId));
      unpublishedCount += 1;
    }

    return { publishedCount, unpublishedCount };
  }
}
