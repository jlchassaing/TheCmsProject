import { and, desc, eq } from 'drizzle-orm';
import type { AuthenticatedActor } from '@cms/shared-types';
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
  sites,
} from '../../db/schema/index';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';
import { resolveContentName } from '../content-types/name-schema';
import { slugifyTitle, type UrlAliasService } from '../i18n/url-alias.service';

/** Entrée unitaire de diff entre deux versions d'un champ. */
export interface FieldDiffEntry {
  readonly fieldIdentifier: string;
  readonly changeType: 'added' | 'removed' | 'changed' | 'unchanged';
  readonly before: unknown;
  readonly after: unknown;
}

/**
 * Calcule un diff déterministe champ par champ entre deux instantanés de champs.
 *
 * @param fromFields - Champs de la version source.
 * @param toFields - Champs de la version cible.
 * @returns Liste ordonnée des différences par champ.
 */
export function computeFieldDiff(
  fromFields: Readonly<Record<string, unknown>>,
  toFields: Readonly<Record<string, unknown>>,
): FieldDiffEntry[] {
  const keys = [...new Set([...Object.keys(fromFields), ...Object.keys(toFields)])].sort();
  return keys.map((key) => {
    const before = fromFields[key];
    const after = toFields[key];
    const hasBefore = before !== undefined;
    const hasAfter = after !== undefined;

    if (!hasBefore && hasAfter) {
      return { fieldIdentifier: key, changeType: 'added', before: null, after };
    }
    if (hasBefore && !hasAfter) {
      return { fieldIdentifier: key, changeType: 'removed', before, after: null };
    }
    const equal = JSON.stringify(before) === JSON.stringify(after);
    return {
      fieldIdentifier: key,
      changeType: equal ? 'unchanged' : 'changed',
      before,
      after,
    };
  });
}

/**
 * Service de versioning complet (`DRAFT` / `PUBLISHED` / `ARCHIVED`), diff, restauration
 * et édition multi-langue (`#14`, `#15`).
 *
 * @security Garantit l'immuabilité stricte des versions `PUBLISHED` et `ARCHIVED`,
 *           valide tout champ via `FieldTypeRegistry` + `RichTextServerValidator`,
 *           et vérifie systématiquement les politiques RBAC/ABAC par sous-arbre et langue.
 */
export class ContentVersioningService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly fieldTypes: FieldTypeRegistry,
    private readonly urlAliases: UrlAliasService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Retourne l'historique complet des versions d'un `Content` avec leurs traductions.
   */
  public async listVersions(actor: AuthenticatedActor, contentId: string) {
    const ctx = await this.loadContentAuthContext(contentId);
    this.pdp.assertCan(actor, {
      module: 'content',
      action: 'read',
      resource: ctx.resource,
    });

    const versions = await this.db
      .select()
      .from(contentVersions)
      .where(eq(contentVersions.contentId, contentId))
      .orderBy(desc(contentVersions.versionNo));

    const result = [];
    for (const v of versions) {
      const translations = await this.db
        .select()
        .from(contentTranslations)
        .where(eq(contentTranslations.contentVersionId, v.id));
      result.push({ ...v, translations });
    }
    return result;
  }

  /**
   * Crée un nouveau brouillon (`DRAFT`) en clonant la version courante ou une ancienne
   * version archivée (`fromVersionNo`, permettant la **restauration** sans écraser l'historique).
   */
  public async createDraft(
    actor: AuthenticatedActor,
    contentId: string,
    options: { readonly fromVersionNo?: number; readonly changeNote?: string } = {},
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    const ctx = await this.loadContentAuthContext(contentId);
    this.pdp.assertCan(actor, {
      module: 'content',
      action: 'edit',
      resource: ctx.resource,
    });

    return this.db.transaction(async (tx) => {
      const existingVersions = await tx
        .select()
        .from(contentVersions)
        .where(eq(contentVersions.contentId, contentId))
        .orderBy(desc(contentVersions.versionNo));

      const latest = existingVersions[0];
      if (!latest) {
        throw new NotFoundError('Aucune version existante pour ce contenu.');
      }

      const sourceVersionNo = options.fromVersionNo ?? ctx.content.currentVersionNo;
      const sourceVersion = existingVersions.find((v) => v.versionNo === sourceVersionNo) ?? latest;

      const sourceTranslations = await tx
        .select()
        .from(contentTranslations)
        .where(eq(contentTranslations.contentVersionId, sourceVersion.id));

      const nextVersionNo = latest.versionNo + 1;
      const [newVersion] = await tx
        .insert(contentVersions)
        .values({
          contentId,
          versionNo: nextVersionNo,
          status: 'DRAFT',
          workflowState: 'draft',
          creatorId: actor.userId,
          changeNote:
            options.changeNote ??
            (options.fromVersionNo !== undefined
              ? `Restauration depuis la version v${options.fromVersionNo}`
              : `Brouillon basé sur v${sourceVersion.versionNo}`),
        })
        .returning();
      if (!newVersion) {
        throw new Error('Échec création du brouillon.');
      }

      if (sourceTranslations.length > 0) {
        await tx.insert(contentTranslations).values(
          sourceTranslations.map((t) => ({
            contentVersionId: newVersion.id,
            languageCode: t.languageCode,
            name: t.name,
            fields: t.fields,
          })),
        );
      }

      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action:
          options.fromVersionNo !== undefined
            ? 'content.version_restored_to_draft'
            : 'content.draft_created',
        targetType: 'content',
        targetId: contentId,
        status: 'SUCCESS',
        metadata: { versionNo: nextVersionNo, sourceVersionNo: sourceVersion.versionNo },
      });

      return newVersion;
    });
  }

  /**
   * Crée ou met à jour une traduction (`languageCode`) sur une version `DRAFT` uniquement.
   *
   * @security Refuse toute modification sur une version non-`DRAFT` (immuabilité des versions publiées/archivées),
   *           valide tous les champs via `FieldTypeRegistry` + `RichTextServerValidator`.
   */
  public async upsertDraftTranslation(
    actor: AuthenticatedActor,
    contentId: string,
    versionNo: number,
    languageCode: string,
    input: {
      readonly name?: string;
      readonly fields: Record<string, unknown>;
      readonly changeNote?: string;
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    const ctx = await this.loadContentAuthContext(contentId);
    this.pdp.assertCan(actor, {
      module: 'content',
      action: 'edit',
      resource: { ...ctx.resource, language: languageCode },
    });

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

    // INVARIANT : une version PUBLISHED, IN_REVIEW, APPROVED ou ARCHIVED est strictement immuable
    if (version.status !== 'DRAFT') {
      throw new DomainConflictError(
        `La version v${versionNo} (statut ${version.status}) est immuable. Créez un nouveau brouillon.`,
      );
    }

    const defs = await this.db
      .select()
      .from(fieldDefinitions)
      .where(eq(fieldDefinitions.contentTypeId, ctx.contentType.id));

    const validation = validateAndSanitizeContentFields(this.fieldTypes, defs, input.fields);
    if (!validation.ok) {
      throw new ValidationError('Champs de la traduction invalides.', validation.errors);
    }

    const finalFields: Record<string, unknown> = { ...validation.data };
    for (const def of defs) {
      if (def.fieldType === 'core.rich_text' && typeof finalFields[def.identifier] === 'string') {
        const rt = validateAndSanitizeRichTextHtml(
          finalFields[def.identifier] as string,
          def.settings as RichTextFieldSettings,
        );
        if (!rt.ok) {
          if (rt.injectionDetected) {
            await this.audit.record({
              actorUserId: actor.userId,
              actorIp: meta.ip ?? null,
              requestId: meta.requestId ?? null,
              action: 'security.richtext_injection_blocked',
              targetType: 'field',
              targetId: `${ctx.contentType.identifier}.${def.identifier}`,
              status: 'DENIED',
              metadata: { reasons: rt.reasons, contentId, versionNo },
            });
          }
          throw new ValidationError('Contenu HTML riche rejeté par le validateur sécurité.', {
            [def.identifier]: [...rt.reasons],
          });
        }
        finalFields[def.identifier] = rt.html;
      }
    }

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(contentTranslations)
        .where(
          and(
            eq(contentTranslations.contentVersionId, version.id),
            eq(contentTranslations.languageCode, languageCode),
          ),
        )
        .limit(1);

      const resolvedName = resolveContentName(
        ctx.contentType.nameSchema,
        finalFields,
        input.name ?? existing?.name,
      );
      if (resolvedName.length === 0) {
        throw new ValidationError('Le nom du contenu est requis.', {
          name: ['Renseignez un nom ou remplissez les champs définis par le modèle de nommage.'],
        });
      }

      let saved;
      if (existing) {
        [saved] = await tx
          .update(contentTranslations)
          .set({ name: resolvedName, fields: finalFields, updatedAt: new Date() })
          .where(eq(contentTranslations.id, existing.id))
          .returning();
      } else {
        [saved] = await tx
          .insert(contentTranslations)
          .values({
            contentVersionId: version.id,
            languageCode,
            name: resolvedName,
            fields: finalFields,
          })
          .returning();
      }

      // Propager les champs non traduisibles (`isTranslatable = false`) aux autres langues de la même version
      const sharedKeys = defs.filter((d) => !d.isTranslatable).map((d) => d.identifier);
      if (sharedKeys.length > 0) {
        const otherTranslations = await tx
          .select()
          .from(contentTranslations)
          .where(eq(contentTranslations.contentVersionId, version.id));
        for (const other of otherTranslations) {
          if (other.languageCode === languageCode) continue;
          const nextOtherFields = { ...other.fields };
          for (const key of sharedKeys) {
            if (key in finalFields) {
              nextOtherFields[key] = finalFields[key];
            }
          }
          await tx
            .update(contentTranslations)
            .set({ fields: nextOtherFields, updatedAt: new Date() })
            .where(eq(contentTranslations.id, other.id));
        }
      }

      if (input.changeNote !== undefined) {
        await tx
          .update(contentVersions)
          .set({ changeNote: input.changeNote, updatedAt: new Date() })
          .where(eq(contentVersions.id, version.id));
      }

      return saved;
    });
  }

  /**
   * Compare deux versions d'un contenu pour une langue donnée (diff champ par champ).
   */
  public async diffVersions(
    actor: AuthenticatedActor,
    contentId: string,
    fromVersionNo: number,
    toVersionNo: number,
    languageCode: string,
  ): Promise<{
    readonly fromVersionNo: number;
    readonly toVersionNo: number;
    readonly languageCode: string;
    readonly fields: readonly FieldDiffEntry[];
  }> {
    const ctx = await this.loadContentAuthContext(contentId);
    this.pdp.assertCan(actor, { module: 'content', action: 'read', resource: ctx.resource });

    const loadFields = async (vNo: number): Promise<Record<string, unknown>> => {
      const [ver] = await this.db
        .select()
        .from(contentVersions)
        .where(and(eq(contentVersions.contentId, contentId), eq(contentVersions.versionNo, vNo)))
        .limit(1);
      if (!ver) {
        throw new NotFoundError(`Version v${vNo} introuvable.`);
      }
      const [tr] = await this.db
        .select()
        .from(contentTranslations)
        .where(
          and(
            eq(contentTranslations.contentVersionId, ver.id),
            eq(contentTranslations.languageCode, languageCode),
          ),
        )
        .limit(1);
      return tr?.fields ?? {};
    };

    const [fromFields, toFields] = await Promise.all([
      loadFields(fromVersionNo),
      loadFields(toVersionNo),
    ]);

    return {
      fromVersionNo,
      toVersionNo,
      languageCode,
      fields: computeFieldDiff(fromFields, toFields),
    };
  }

  /**
   * Publie une version (`DRAFT` ou `APPROVED`), archive l'ancienne version publiée,
   * et met à jour automatiquement les URL Aliases canoniques (+ redirections 301).
   */
  public async publishVersion(
    actor: AuthenticatedActor,
    contentId: string,
    versionNo: number,
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    const ctx = await this.loadContentAuthContext(contentId);
    this.pdp.assertCan(actor, {
      module: 'content',
      action: 'publish',
      resource: ctx.resource,
    });

    return this.publishVersionInternal(contentId, versionNo, actor.userId, meta);
  }

  /**
   * Méthode interne partagée par la publication manuelle, le workflow et le worker programmé.
   */
  public async publishVersionInternal(
    contentId: string,
    versionNo: number,
    actorUserId: string | null,
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    const [targetVersion] = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(eq(contentVersions.contentId, contentId), eq(contentVersions.versionNo, versionNo)),
      )
      .limit(1);
    if (!targetVersion) {
      throw new NotFoundError(`Version v${versionNo} introuvable.`);
    }

    const now = new Date();
    await this.db.transaction(async (tx) => {
      // Archiver toute ancienne version PUBLISHED
      await tx
        .update(contentVersions)
        .set({ status: 'ARCHIVED', workflowState: 'archived', updatedAt: now })
        .where(
          and(eq(contentVersions.contentId, contentId), eq(contentVersions.status, 'PUBLISHED')),
        );

      // Publier la version cible
      await tx
        .update(contentVersions)
        .set({ status: 'PUBLISHED', workflowState: 'published', updatedAt: now })
        .where(eq(contentVersions.id, targetVersion.id));

      const [currentContent] = await tx
        .select()
        .from(contents)
        .where(eq(contents.id, contentId))
        .limit(1);

      await tx
        .update(contents)
        .set({
          currentVersionNo: versionNo,
          status: 'PUBLISHED',
          publishedAt: currentContent?.publishedAt ?? now,
          modifiedAt: now,
        })
        .where(eq(contents.id, contentId));
    });

    // Générer/mettre à jour les URL Aliases localisés (+ 301 si slug renommé) sur les sites concernés
    const translations = await this.db
      .select()
      .from(contentTranslations)
      .where(eq(contentTranslations.contentVersionId, targetVersion.id));
    const contentLocations = await this.db
      .select()
      .from(locations)
      .where(eq(locations.contentId, contentId));
    const activeSites = await this.db.select().from(sites).where(eq(sites.isActive, true));

    for (const site of activeSites) {
      const [siteRoot] = await this.db
        .select()
        .from(locations)
        .where(eq(locations.id, site.rootLocationId))
        .limit(1);
      if (!siteRoot) continue;

      for (const loc of contentLocations) {
        if (!loc.pathString.startsWith(siteRoot.pathString)) continue;
        for (const tr of translations) {
          const path = loc.id === siteRoot.id ? '/' : `/${slugifyTitle(tr.name)}`;
          await this.urlAliases.upsertCanonicalAlias({
            siteId: site.id,
            locationId: loc.id,
            languageCode: tr.languageCode,
            path,
          });
        }
      }
    }

    await this.audit.record({
      actorUserId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'content.published',
      targetType: 'content',
      targetId: contentId,
      status: 'SUCCESS',
      metadata: { versionNo },
    });

    return { contentId, versionNo, status: 'PUBLISHED' as const };
  }

  private async loadContentAuthContext(contentId: string) {
    const [row] = await this.db
      .select({ content: contents, contentType: contentTypes })
      .from(contents)
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(contents.id, contentId))
      .limit(1);
    if (!row) {
      throw new NotFoundError('Contenu introuvable.');
    }
    const [mainLoc] = row.content.mainLocationId
      ? await this.db
          .select()
          .from(locations)
          .where(eq(locations.id, row.content.mainLocationId))
          .limit(1)
      : [];
    return {
      content: row.content,
      contentType: row.contentType,
      resource: {
        ...(mainLoc ? { locationPath: mainLoc.pathString } : {}),
        contentType: row.contentType.identifier,
        sectionId: row.content.sectionId,
        ownerId: row.content.ownerId,
      },
    };
  }
}
