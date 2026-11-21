import { and, eq } from 'drizzle-orm';
import type { AuthenticatedActor } from '@cms/shared-types';
import type { CmsDatabase } from '../../db/client';
import { locations, sites, urlAliases } from '../../db/schema/index';
import { NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import type { PolicyDecisionPoint } from '../../security/pdp';

/**
 * Convertit un titre lisible en segment d'URL propre (slug) en temps linéaire.
 *
 * @security Algorithme O(n) sans backtracking (anti-ReDoS), supprime les diacritiques Unicode.
 * @param text - Titre ou libellé source.
 * @returns Slug normalisé (minuscules, chiffres et tirets simples).
 */
export function slugifyTitle(text: string): string {
  const normalized = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  let out = '';
  let lastWasDash = true;
  for (let i = 0; i < normalized.length && out.length < 96; i += 1) {
    const ch = normalized[i]!;
    const isAlphaNum = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
    if (isAlphaNum) {
      out += ch;
      lastWasDash = false;
    } else if (!lastWasDash) {
      out += '-';
      lastWasDash = true;
    }
  }
  return out.endsWith('-') ? out.slice(0, -1) : out || 'item';
}

/**
 * Normalise et valide un chemin d'URL Alias (ex. `/actualites/mon-article` ou `/`).
 *
 * @security Rejette les traversées `..`, les caractères de contrôle, les espaces et `//`.
 * @param rawPath - Chemin brut proposé.
 * @returns Chemin normalisé commençant par `/` et sans slash final (hors `/`).
 * @throws {ValidationError} Si le chemin est invalide ou suspect.
 */
export function normalizeAliasPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || trimmed.length > 1024) {
    throw new ValidationError('Chemin URL alias vide ou trop long.');
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      throw new ValidationError('Le chemin URL alias contient des caractères interdits.');
    }
  }
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (withSlash.includes('//') || withSlash.includes('..') || withSlash.includes('\\')) {
    throw new ValidationError('Chemin URL alias invalide (séquence interdite).');
  }
  const withoutTrailing =
    withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
  return withoutTrailing.toLowerCase();
}

/** Résultat d'une résolution d'URL Alias pour un `(site, langue, chemin)`. */
export type ResolvedUrlAlias =
  | { readonly type: 'canonical'; readonly locationId: bigint }
  | { readonly type: 'redirect'; readonly status: 301 | 302; readonly targetPath: string }
  | null;

/**
 * Service de gestion des URL Aliases localisés (i18n) et redirections 301 sans boucle (`#15`).
 */
export class UrlAliasService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly pdp: PolicyDecisionPoint,
    private readonly audit: AuditService,
  ) {}

  /**
   * Définit l'URL canonique d'une `(siteId, locationId, languageCode)` :
   * - Rétrograde l'ancienne URL canonique en **redirection 301** historique.
   * - **Prévention des boucles 301** : si le nouveau chemin existait déjà comme ancien
   *   alias 301 de cette même `locationId`, le réactive proprement en canonique.
   */
  public async upsertCanonicalAlias(input: {
    readonly siteId: string;
    readonly locationId: bigint;
    readonly languageCode: string;
    readonly path: string;
  }): Promise<{ readonly path: string; readonly createdRedirectFrom: string | null }> {
    const normalizedPath = normalizeAliasPath(input.path);

    return this.db.transaction(async (tx) => {
      const [currentCanonical] = await tx
        .select()
        .from(urlAliases)
        .where(
          and(
            eq(urlAliases.siteId, input.siteId),
            eq(urlAliases.locationId, input.locationId),
            eq(urlAliases.languageCode, input.languageCode),
            eq(urlAliases.isCanonical, true),
          ),
        )
        .limit(1);

      if (currentCanonical && currentCanonical.path === normalizedPath) {
        return { path: normalizedPath, createdRedirectFrom: null };
      }

      let createdRedirectFrom: string | null = null;
      if (currentCanonical) {
        await tx
          .update(urlAliases)
          .set({ isCanonical: false, redirectStatus: 301 })
          .where(eq(urlAliases.id, currentCanonical.id));
        createdRedirectFrom = currentCanonical.path;
      }

      const [existingTarget] = await tx
        .select()
        .from(urlAliases)
        .where(
          and(
            eq(urlAliases.siteId, input.siteId),
            eq(urlAliases.languageCode, input.languageCode),
            eq(urlAliases.path, normalizedPath),
          ),
        )
        .limit(1);

      if (existingTarget) {
        if (existingTarget.locationId === input.locationId) {
          // INVARIANT anti-boucle 301 : réactive l'ancien alias historique en canonique
          await tx
            .update(urlAliases)
            .set({ isCanonical: true, redirectStatus: null })
            .where(eq(urlAliases.id, existingTarget.id));
        } else {
          // Collision avec une autre location : ajouter un suffixe numérique déterministe
          const disambiguated = `${normalizedPath}-${input.locationId.toString()}`;
          await tx
            .insert(urlAliases)
            .values({
              siteId: input.siteId,
              locationId: input.locationId,
              languageCode: input.languageCode,
              path: disambiguated,
              isCanonical: true,
              redirectStatus: null,
            })
            .onConflictDoNothing();
          return { path: disambiguated, createdRedirectFrom };
        }
      } else {
        await tx.insert(urlAliases).values({
          siteId: input.siteId,
          locationId: input.locationId,
          languageCode: input.languageCode,
          path: normalizedPath,
          isCanonical: true,
          redirectStatus: null,
        });
      }

      return { path: normalizedPath, createdRedirectFrom };
    });
  }

  /**
   * Résout une route entrante sur un site/langue vers sa `Location` canonique ou sa redirection 301.
   */
  public async resolveUrlAlias(
    siteId: string,
    languageCode: string,
    rawPath: string,
  ): Promise<ResolvedUrlAlias> {
    const normalizedPath = normalizeAliasPath(rawPath);
    const [alias] = await this.db
      .select()
      .from(urlAliases)
      .where(
        and(
          eq(urlAliases.siteId, siteId),
          eq(urlAliases.languageCode, languageCode),
          eq(urlAliases.path, normalizedPath),
        ),
      )
      .limit(1);

    if (!alias) {
      return null;
    }

    if (alias.isCanonical) {
      return { type: 'canonical', locationId: alias.locationId };
    }

    const [canonical] = await this.db
      .select()
      .from(urlAliases)
      .where(
        and(
          eq(urlAliases.siteId, siteId),
          eq(urlAliases.locationId, alias.locationId),
          eq(urlAliases.languageCode, languageCode),
          eq(urlAliases.isCanonical, true),
        ),
      )
      .limit(1);

    if (!canonical || canonical.path === normalizedPath) {
      return null;
    }

    return {
      type: 'redirect',
      status: alias.redirectStatus === 302 ? 302 : 301,
      targetPath: canonical.path,
    };
  }

  /**
   * Liste tous les URL Aliases (canoniques et redirections 301) d'une `Location`.
   */
  public async listLocationAliases(actor: AuthenticatedActor, locationPublicId: string) {
    const [loc] = await this.db
      .select()
      .from(locations)
      .where(eq(locations.publicId, locationPublicId))
      .limit(1);
    if (!loc) {
      throw new NotFoundError('Location introuvable.');
    }
    this.pdp.assertCan(actor, {
      module: 'location',
      action: 'read',
      resource: { locationPath: loc.pathString },
    });
    return this.db.select().from(urlAliases).where(eq(urlAliases.locationId, loc.id));
  }

  /**
   * Met à jour manuellement l'URL canonique d'une `Location` sur un `Site` (crée une 301 pour l'ancienne).
   */
  public async setCustomAlias(
    actor: AuthenticatedActor,
    locationPublicId: string,
    input: { readonly siteId?: string; readonly languageCode: string; readonly path: string },
    meta: { readonly ip?: string | null; readonly requestId?: string | null } = {},
  ) {
    const [loc] = await this.db
      .select()
      .from(locations)
      .where(eq(locations.publicId, locationPublicId))
      .limit(1);
    if (!loc) {
      throw new NotFoundError('Location introuvable.');
    }

    this.pdp.assertCan(actor, {
      module: 'content',
      action: 'edit',
      resource: { locationPath: loc.pathString, language: input.languageCode },
    });

    let siteId = input.siteId;
    if (!siteId) {
      const [defaultSite] = await this.db.select().from(sites).limit(1);
      if (!defaultSite) {
        throw new NotFoundError('Aucun site configuré.');
      }
      siteId = defaultSite.id;
    }

    const result = await this.upsertCanonicalAlias({
      siteId,
      locationId: loc.id,
      languageCode: input.languageCode,
      path: input.path,
    });

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'url_alias.updated',
      targetType: 'location',
      targetId: loc.publicId,
      status: 'SUCCESS',
      metadata: {
        siteId,
        languageCode: input.languageCode,
        path: result.path,
        redirectFrom: result.createdRedirectFrom,
      },
    });

    return result;
  }
}
