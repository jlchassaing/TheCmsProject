import { createHash, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import type { AuthenticatedActor } from '@cms/shared-types';
import type { CmsDatabase } from '../../db/client';
import {
  contents,
  contentTranslations,
  contentTypes,
  contentVersions,
  locations,
  mediaAssets,
  mediaVariants,
  sections,
} from '../../db/schema/index';
import { NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';
import type { StorageAdapter } from './storage.adapter';

/** Taille maximale par fichier uploadé (20 MiB). */
export const MAX_MEDIA_UPLOAD_BYTES = 20 * 1024 * 1024;
/** Plafond anti-decompression bomb pour `sharp` (25 mégapixels). */
const MAX_IMAGE_INPUT_PIXELS = 25_000_000;

/** Liste blanche stricte des types MIME détectés par *magic bytes*. */
const ALLOWED_MEDIA_MIME_TYPES: Readonly<
  Record<string, { readonly ext: string; readonly kind: 'image' | 'file' | 'video' }>
> = {
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/png': { ext: 'png', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
  'image/avif': { ext: 'avif', kind: 'image' },
  'application/pdf': { ext: 'pdf', kind: 'file' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
};

/** Assainit un nom de fichier utilisateur pour affichage seul (jamais utilisé comme clé disque). */
export function sanitizeDisplayFilename(rawName: string): string {
  const base = basename(rawName.replaceAll('\\', '/'));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'upload';
}

/** Résultat du pipeline de sécurité et de traitement binaire d'un média. */
export interface ProcessedMediaResult {
  readonly kind: 'image' | 'file' | 'video';
  readonly mimeType: string;
  readonly extension: string;
  readonly buffer: Buffer;
  readonly sha256Checksum: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly displayFilename: string;
  readonly variants: readonly {
    readonly variantName: string;
    readonly mimeType: string;
    readonly extension: string;
    readonly buffer: Buffer;
    readonly width: number | null;
    readonly height: number | null;
  }[];
}

/**
 * Pipeline de sécurité pur inspectant un buffer uploadé :
 * 1. Rejette les fichiers vides ou > 20 MiB.
 * 2. Détecte et rejette explicitement tout SVG/HTML/XML actif (vecteur XSS majeur).
 * 3. Inspecte les **magic bytes réels** (`file-type`) contre l'allowlist stricte.
 * 4. Pour les images : ré-encode via `sharp` (`limitInputPixels: 25MP`, EXIF supprimés)
 *    et génère les variantes WebP (`thumb_300`, `large_1200`).
 *
 * @security Ne fait jamais confiance à l'extension du fichier ni à l'en-tête HTTP `Content-Type`.
 */
export async function inspectAndProcessMediaBuffer(
  rawBuffer: Buffer,
  originalFilename: string,
): Promise<ProcessedMediaResult> {
  if (rawBuffer.length === 0 || rawBuffer.length > MAX_MEDIA_UPLOAD_BYTES) {
    throw new ValidationError(
      `Taille de fichier invalide (autorisé : 1 octet à ${MAX_MEDIA_UPLOAD_BYTES} octets).`,
    );
  }

  // SECURITY : bloquer explicitement les SVG et payloads HTML/script déguisés
  const headText = rawBuffer.subarray(0, 512).toString('utf8').toLowerCase();
  if (
    headText.includes('<svg') ||
    headText.includes('<script') ||
    headText.includes('<!doctype html')
  ) {
    throw new ValidationError('Format interdit (SVG/HTML bloqué par la politique de sécurité).');
  }

  const detected = await fileTypeFromBuffer(rawBuffer);
  if (!detected || !(detected.mime in ALLOWED_MEDIA_MIME_TYPES)) {
    throw new ValidationError(
      `Type de fichier non autorisé (magic bytes détectés : ${detected?.mime ?? 'inconnu'}).`,
    );
  }

  const spec = ALLOWED_MEDIA_MIME_TYPES[detected.mime]!;
  const displayFilename = sanitizeDisplayFilename(originalFilename);

  if (spec.kind !== 'image') {
    return {
      kind: spec.kind,
      mimeType: detected.mime,
      extension: spec.ext,
      buffer: rawBuffer,
      sha256Checksum: createHash('sha256').update(rawBuffer).digest('hex'),
      width: null,
      height: null,
      displayFilename,
      variants: [],
    };
  }

  // SECURITY : ré-encodage systématique via `sharp` pour purger les métadonnées EXIF/IPTC/XMP
  // et éliminer d'éventuels payloads polyglottes cachés en fin de fichier.
  const baseImage = sharp(rawBuffer, { limitInputPixels: MAX_IMAGE_INPUT_PIXELS }).rotate();
  const reencoded =
    detected.mime === 'image/png'
      ? await baseImage.png().toBuffer({ resolveWithObject: true })
      : detected.mime === 'image/webp'
        ? await baseImage.webp({ quality: 85 }).toBuffer({ resolveWithObject: true })
        : detected.mime === 'image/avif'
          ? await baseImage.avif({ quality: 60 }).toBuffer({ resolveWithObject: true })
          : await baseImage
              .jpeg({ quality: 88, mozjpeg: true })
              .toBuffer({ resolveWithObject: true });

  const thumb = await sharp(reencoded.data, { limitInputPixels: MAX_IMAGE_INPUT_PIXELS })
    .resize({ width: 300, height: 300, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer({ resolveWithObject: true });

  const large = await sharp(reencoded.data, { limitInputPixels: MAX_IMAGE_INPUT_PIXELS })
    .resize({ width: 1200, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer({ resolveWithObject: true });

  return {
    kind: 'image',
    mimeType: detected.mime,
    extension: spec.ext,
    buffer: reencoded.data,
    sha256Checksum: createHash('sha256').update(reencoded.data).digest('hex'),
    width: reencoded.info.width,
    height: reencoded.info.height,
    displayFilename,
    variants: [
      {
        variantName: 'thumb_300',
        mimeType: 'image/webp',
        extension: 'webp',
        buffer: thumb.data,
        width: thumb.info.width,
        height: thumb.info.height,
      },
      {
        variantName: 'large_1200',
        mimeType: 'image/webp',
        extension: 'webp',
        buffer: large.data,
        width: large.info.width,
        height: large.info.height,
      },
    ],
  };
}

/**
 * Service de gestion de la Médiathèque sécurisée intégrée à l'arbre `/1/3/` (`#16`).
 */
export class MediaService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly storage: StorageAdapter,
    private readonly audit: AuditService,
  ) {}

  /**
   * Valide, ré-encode et stocke un fichier uploadé sous clé UUID aléatoire, puis crée
   * son `Content` (`image`, `file` ou `video`) et sa `Location` sous le dossier média cible (`/1/3/...`).
   */
  public async uploadMedia(
    actor: AuthenticatedActor,
    input: {
      readonly parentLocationPublicId?: string;
      readonly title: string;
      readonly alt?: string;
      readonly originalFilename: string;
      readonly buffer: Buffer;
    },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    // Résoudre le dossier cible (par défaut nœud 3 `/1/3/` Médias)
    const [targetParentRow] = input.parentLocationPublicId
      ? await this.db
          .select({ location: locations, parentType: contentTypes })
          .from(locations)
          .innerJoin(contents, eq(locations.contentId, contents.id))
          .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
          .where(eq(locations.publicId, input.parentLocationPublicId))
          .limit(1)
      : await this.db
          .select({ location: locations, parentType: contentTypes })
          .from(locations)
          .innerJoin(contents, eq(locations.contentId, contents.id))
          .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
          .where(eq(locations.pathString, '/1/3/'))
          .limit(1);

    if (!targetParentRow) {
      throw new NotFoundError('Location parente média introuvable.');
    }
    if (!targetParentRow.parentType.isContainer) {
      throw new ValidationError(
        `Le type de contenu "${targetParentRow.parentType.identifier}" n'est pas un conteneur et ne peut pas recevoir de médias enfants.`,
      );
    }
    const targetParent = targetParentRow.location;

    this.pdp.assertCan(actor, {
      module: 'media',
      action: 'upload',
      resource: { locationPath: targetParent.pathString },
    });

    let processed: ProcessedMediaResult;
    try {
      processed = await inspectAndProcessMediaBuffer(input.buffer, input.originalFilename);
    } catch (error) {
      await this.audit.record({
        actorUserId: actor.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'security.media_upload_blocked',
        targetType: 'media',
        targetId: sanitizeDisplayFilename(input.originalFilename),
        status: 'DENIED',
        metadata: { reason: error instanceof Error ? error.message : 'invalid_media' },
      });
      throw error;
    }

    const baseKeyId = randomUUID();
    const originalKey = `${baseKeyId}.${processed.extension}`;
    await this.storage.putObject(originalKey, processed.buffer, processed.mimeType);

    const storedVariants: Array<{
      variantName: string;
      storageKey: string;
      mimeType: string;
      width: number | null;
      height: number | null;
      sizeBytes: bigint;
    }> = [];
    for (const v of processed.variants) {
      const vKey = `${baseKeyId}_${v.variantName}.${v.extension}`;
      await this.storage.putObject(vKey, v.buffer, v.mimeType);
      storedVariants.push({
        variantName: v.variantName,
        storageKey: vKey,
        mimeType: v.mimeType,
        width: v.width,
        height: v.height,
        sizeBytes: BigInt(v.buffer.length),
      });
    }

    const [mediaSection] = await this.db
      .select()
      .from(sections)
      .where(eq(sections.identifier, 'media'))
      .limit(1);
    const [mediaType] = await this.db
      .select()
      .from(contentTypes)
      .where(eq(contentTypes.identifier, processed.kind))
      .limit(1);
    if (!mediaSection || !mediaType) {
      throw new NotFoundError('Section `media` ou ContentType média manquant.');
    }

    const created = await this.db.transaction(async (tx) => {
      const [content] = await tx
        .insert(contents)
        .values({
          contentTypeId: mediaType.id,
          sectionId: mediaSection.id,
          ownerId: actor.userId,
          currentVersionNo: 1,
          status: 'PUBLISHED',
          publishedAt: new Date(),
        })
        .returning();
      if (!content) throw new Error('Échec création Content média.');

      const [asset] = await tx
        .insert(mediaAssets)
        .values({
          contentId: content.id,
          storageProvider: this.storage.provider,
          storageKey: originalKey,
          originalFilename: processed.displayFilename,
          mimeType: processed.mimeType,
          sizeBytes: BigInt(processed.buffer.length),
          sha256Checksum: processed.sha256Checksum,
          width: processed.width,
          height: processed.height,
        })
        .returning();
      if (!asset) throw new Error('Échec création MediaAsset.');

      if (storedVariants.length > 0) {
        await tx.insert(mediaVariants).values(
          storedVariants.map((v) => ({
            mediaAssetId: asset.id,
            ...v,
          })),
        );
      }

      const [version] = await tx
        .insert(contentVersions)
        .values({
          contentId: content.id,
          versionNo: 1,
          status: 'PUBLISHED',
          workflowState: 'published',
          creatorId: actor.userId,
          changeNote: 'Upload média',
        })
        .returning();
      if (!version) throw new Error('Échec création ContentVersion média.');

      const fieldsPayload: Record<string, unknown> =
        processed.kind === 'image'
          ? {
              title: input.title.trim(),
              image: { mediaAssetId: asset.id, alt: (input.alt ?? input.title).trim() },
            }
          : processed.kind === 'video'
            ? {
                title: input.title.trim(),
                video_file: { mediaAssetId: asset.id, label: input.title.trim() },
              }
            : {
                title: input.title.trim(),
                file: { mediaAssetId: asset.id, label: input.title.trim() },
              };

      await tx.insert(contentTranslations).values({
        contentVersionId: version.id,
        languageCode: 'fr-FR',
        name: input.title.trim(),
        fields: fieldsPayload,
      });

      const [loc] = await tx
        .insert(locations)
        .values({
          parentId: targetParent.id,
          contentId: content.id,
          pathString: '/pending/',
          depth: targetParent.depth + 1,
          hidden: false,
          invisible: targetParent.hidden || targetParent.invisible,
        })
        .returning();
      if (!loc) throw new Error('Échec création Location média.');

      const finalPath = `${targetParent.pathString}${loc.id.toString()}/`;
      await tx.update(locations).set({ pathString: finalPath }).where(eq(locations.id, loc.id));
      await tx.update(contents).set({ mainLocationId: loc.id }).where(eq(contents.id, content.id));

      return {
        assetId: asset.id,
        contentId: content.id,
        locationPublicId: loc.publicId,
        pathString: finalPath,
        mimeType: asset.mimeType,
        sizeBytes: Number(asset.sizeBytes),
        width: asset.width,
        height: asset.height,
        variants: storedVariants.map((v) => v.variantName),
      };
    });

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'media.uploaded',
      targetType: 'media_asset',
      targetId: created.assetId,
      status: 'SUCCESS',
      metadata: {
        mimeType: created.mimeType,
        sizeBytes: created.sizeBytes,
        variants: created.variants,
      },
    });

    return created;
  }

  /**
   * Récupère un fichier média (ou l'une de ses variantes) après contrôle RBAC `media:read`.
   */
  public async downloadMedia(
    actor: AuthenticatedActor,
    assetId: string,
    variantName?: string,
  ): Promise<{ readonly buffer: Buffer; readonly mimeType: string; readonly filename: string }> {
    this.pdp.assertCan(actor, { module: 'media', action: 'read' });

    const [asset] = await this.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, assetId))
      .limit(1);
    if (!asset) {
      throw new NotFoundError('Média introuvable.');
    }

    if (variantName) {
      const [variant] = await this.db
        .select()
        .from(mediaVariants)
        .where(
          and(eq(mediaVariants.mediaAssetId, asset.id), eq(mediaVariants.variantName, variantName)),
        )
        .limit(1);
      if (!variant) {
        throw new NotFoundError(`Variante "${variantName}" introuvable.`);
      }
      const buffer = await this.storage.getObject(variant.storageKey);
      return {
        buffer,
        mimeType: variant.mimeType,
        filename: `${variantName}_${asset.originalFilename}`,
      };
    }

    const buffer = await this.storage.getObject(asset.storageKey);
    return { buffer, mimeType: asset.mimeType, filename: asset.originalFilename };
  }
}
