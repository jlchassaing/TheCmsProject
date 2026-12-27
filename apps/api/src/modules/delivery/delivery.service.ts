import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, inArray, like } from 'drizzle-orm';
import type {
  DeliveryNavigationNodeDto,
  DeliveryNavigationResponseDto,
  DeliveryRouteDto,
  DesignConfigDto,
  DesignTarget,
  FieldDefinitionDto,
} from '@cms/shared-types';
import type { CmsDatabase } from '../../db/client';
import {
  contents,
  contentTranslations,
  contentTypes,
  contentVersions,
  designs,
  fieldDefinitions,
  locations,
  mediaAssets,
  mediaVariants,
  sites,
  urlAliases,
} from '../../db/schema/index';
import { NotFoundError, UnauthorizedError } from '../../errors/domain-errors';
import type { PolicyDecisionPoint } from '../../security/pdp';
import type { AuthService } from '../auth/auth.service';
import { normalizeAliasPath } from '../i18n/url-alias.service';
import { parsePathIds } from '../locations/location-tree.service';
import type { StorageAdapter } from '../media/storage.adapter';

/** Charge utile signée d'un jeton de prévisualisation de brouillon à durée de vie courte. */
export interface PreviewTokenPayload {
  readonly contentId: string;
  readonly versionNo: number;
  readonly languageCode: string;
  readonly siteIdentifier: string;
  readonly exp: number;
}

/**
 * Vérifie strictement qu'un `targetPath` matérialisé appartient au sous-arbre `siteRootPath`.
 *
 * @security Empêche toute fuite inter-sites (IDOR multi-tenant) en exigeant le slash final.
 */
export function isWithinSiteSubtree(targetPath: string, siteRootPath: string): boolean {
  const normTarget = targetPath.endsWith('/') ? targetPath : `${targetPath}/`;
  const normRoot = siteRootPath.endsWith('/') ? siteRootPath : `${siteRootPath}/`;
  return normTarget.startsWith(normRoot);
}

/**
 * Génère un jeton de prévisualisation signé HMAC-SHA256 à durée de vie courte (défaut 15 min).
 */
export function signPreviewToken(
  payload: Omit<PreviewTokenPayload, 'exp'>,
  signingSecret: string,
  ttlSeconds = 900,
): string {
  const full: PreviewTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = createHmac('sha256', signingSecret).update(encoded, 'utf8').digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Vérifie en temps constant (`timingSafeEqual`) un jeton de prévisualisation et son expiration.
 *
 * @throws {UnauthorizedError} Si la signature est invalide ou le jeton expiré.
 */
export function verifyPreviewToken(
  token: string,
  signingSecret: string,
  nowSec = Math.floor(Date.now() / 1000),
): PreviewTokenPayload {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new UnauthorizedError('Jeton de prévisualisation mal formé.');
  }
  const [encoded, sig] = parts;
  const expected = createHmac('sha256', signingSecret).update(encoded, 'utf8').digest('base64url');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new UnauthorizedError('Signature de prévisualisation invalide.');
  }
  const parsed = JSON.parse(
    Buffer.from(encoded, 'base64url').toString('utf8'),
  ) as PreviewTokenPayload;
  if (typeof parsed.exp !== 'number' || parsed.exp < nowSec) {
    throw new UnauthorizedError('Jeton de prévisualisation expiré.');
  }
  return parsed;
}

/** Réponse publique résolue pour un contenu ou une redirection 301. */
export type DeliveryResolveResult =
  | {
      readonly kind: 'redirect';
      readonly status: 301 | 302;
      readonly targetPath: string;
    }
  | {
      readonly kind: 'content';
      readonly isPreview: boolean;
      readonly etag: string;
      readonly site: {
        readonly identifier: string;
        readonly name: string;
        readonly defaultLanguage: string;
        readonly enabledLanguages: readonly string[];
      };
      readonly design: DesignConfigDto;
      readonly location: {
        readonly publicId: string;
        readonly pathString: string;
        readonly depth: number;
        readonly canonicalUrl: string;
      };
      readonly content: {
        readonly id: string;
        readonly contentTypeIdentifier: string;
        readonly versionNo: number;
        readonly publishedAt: string | null;
        readonly modifiedAt: string;
      };
      readonly translation: {
        readonly languageCode: string;
        readonly name: string;
        readonly fields: Readonly<Record<string, unknown>>;
      };
      readonly fieldDefinitions: readonly FieldDefinitionDto[];
      readonly breadcrumbs: readonly {
        readonly publicId: string;
        readonly name: string;
        readonly url: string;
      }[];
      readonly children: readonly {
        readonly publicId: string;
        readonly name: string;
        readonly contentTypeIdentifier: string;
        readonly url: string;
      }[];
      readonly alternateUrls: Readonly<Record<string, string>>;
    };

/** Nœud plat pré-filtré servant à assembler le chemin de fer hiérarchique et la liste des routes. */
export interface FlatNavigationNodeInput {
  readonly id: bigint;
  readonly parentId: bigint | null;
  readonly publicId: string;
  readonly name: string;
  readonly contentTypeIdentifier: string;
  readonly isContainer: boolean;
  readonly depth: number;
  readonly priority: number;
  readonly url: string;
  readonly alternateUrls: Readonly<Record<string, string>>;
}

/**
 * Construit le chemin de fer hiérarchique (`tree`) et la liste plate ordonnée des routes (`routes`)
 * à partir des nœuds publiés, visibles et autorisés d'un Site.
 *
 * @security Écarte automatiquement tout nœud orphelin dont un ancêtre a été exclu (brouillon,
 *           masqué ou refusé par le PDP), empêchant toute fuite d'arborescence.
 */
export function buildNavigationTree(
  nodes: readonly FlatNavigationNodeInput[],
  rootId: bigint,
  maxRelativeDepth?: number,
): {
  readonly tree: DeliveryNavigationNodeDto | null;
  readonly routes: readonly DeliveryRouteDto[];
} {
  const byId = new Map<bigint, FlatNavigationNodeInput>();
  for (const n of nodes) {
    byId.set(n.id, n);
  }
  const root = byId.get(rootId);
  if (!root) {
    return { tree: null, routes: [] };
  }

  const childrenByParent = new Map<bigint, FlatNavigationNodeInput[]>();
  for (const n of nodes) {
    if (n.id === rootId || n.parentId === null || !byId.has(n.parentId)) continue;
    const list = childrenByParent.get(n.parentId);
    if (list) {
      list.push(n);
    } else {
      childrenByParent.set(n.parentId, [n]);
    }
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const routes: DeliveryRouteDto[] = [];
  const visited = new Set<bigint>();

  const buildNode = (
    item: FlatNavigationNodeInput,
    parentPublicId: string | null,
    relativeDepth: number,
  ): DeliveryNavigationNodeDto => {
    visited.add(item.id);
    routes.push({
      publicId: item.publicId,
      name: item.name,
      contentTypeIdentifier: item.contentTypeIdentifier,
      depth: relativeDepth,
      url: item.url,
      alternateUrls: item.alternateUrls,
    });

    const childRows =
      maxRelativeDepth !== undefined && relativeDepth >= maxRelativeDepth
        ? []
        : (childrenByParent.get(item.id) ?? []);

    const children: DeliveryNavigationNodeDto[] = [];
    for (const child of childRows) {
      if (visited.has(child.id)) continue;
      children.push(buildNode(child, item.publicId, relativeDepth + 1));
    }

    return {
      publicId: item.publicId,
      parentPublicId,
      name: item.name,
      contentTypeIdentifier: item.contentTypeIdentifier,
      isContainer: item.isContainer,
      depth: relativeDepth,
      priority: item.priority,
      url: item.url,
      alternateUrls: item.alternateUrls,
      children,
    };
  };

  return {
    tree: buildNode(root, null, 0),
    routes,
  };
}

/**
 * Service de la **Public Delivery API** (`/api/v1/delivery/*`, `#18`).
 *
 * @security
 * - Résout l'acteur système **Anonyme sans session** (`authService.resolveAnonymousActor()`)
 *   et exige **`site:login`** + **`content:read`** + **`location:read`** via le `PolicyDecisionPoint`
 *   (par défaut limité à la section `content` via le rôle `anonymous` du groupe `Anonyme`).
 * - N'expose JAMAIS de contenu non publié, de `Location` masquée (`hidden`/`invisible`) ni
 *   aucun nœud situé hors du sous-arbre `rootLocationId` du `Site` interrogé.
 */
export class DeliveryService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly authService: AuthService,
    private readonly pdp: PolicyDecisionPoint,
    private readonly storage: StorageAdapter,
    private readonly jwtSecret: string,
  ) {}

  /**
   * Résout le `Site` actif par identifiant ou par en-tête `Host` (sans port).
   */
  private async resolveSite(siteIdentifierOrHost: string | undefined) {
    const allActive = await this.db
      .select({
        site: sites,
        rootLocation: locations,
        rootContent: contents,
        design: designs,
      })
      .from(sites)
      .innerJoin(locations, eq(sites.rootLocationId, locations.id))
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(designs, eq(sites.designId, designs.id))
      .where(eq(sites.isActive, true));

    if (allActive.length === 0) {
      throw new NotFoundError('Aucun site actif configuré.');
    }

    if (siteIdentifierOrHost) {
      const normalized = siteIdentifierOrHost.trim().toLowerCase().split(':')[0] ?? '';
      const exactIdent = allActive.find((s) => s.site.identifier.toLowerCase() === normalized);
      if (exactIdent) return exactIdent;

      const byHost = allActive.find((s) =>
        s.site.hostnames.some((h) => h.toLowerCase() === normalized),
      );
      if (byHost) return byHost;
    }

    const defaultSite = allActive.find((s) => s.site.identifier === 'default') ?? allActive[0];
    if (!defaultSite) {
      throw new NotFoundError('Site introuvable.');
    }
    return defaultSite;
  }

  /** Retourne la configuration publique d'un `Site` et son `Design` hiérarchique. */
  public async getSiteConfig(siteIdentifierOrHost?: string) {
    const resolved = await this.resolveSite(siteIdentifierOrHost);
    const anonActor = await this.authService.resolveAnonymousActor();
    this.pdp.assertCan(anonActor, {
      module: 'site',
      action: 'login',
      resource: {
        sectionId: resolved.rootContent.sectionId,
        locationPath: resolved.rootLocation.pathString,
        language: resolved.site.defaultLanguage,
      },
    });

    return {
      site: {
        identifier: resolved.site.identifier,
        name: resolved.site.name,
        rootLocationPublicId: resolved.rootLocation.publicId,
        defaultLanguage: resolved.site.defaultLanguage,
        enabledLanguages: resolved.site.enabledLanguages,
      },
      design: {
        identifier: resolved.design.identifier,
        target: resolved.design.target as DesignTarget,
        themes: resolved.design.themes,
        tokenOverrides: resolved.design.tokenOverrides,
      } satisfies DesignConfigDto,
    };
  }

  /**
   * Charge le **chemin de fer** (arborescence hiérarchique complète) et **toutes les routes**
   * canoniques publiées et autorisées d'un `Site` en 3 requêtes batch (aucun N+1).
   *
   * @security Filtre strictement par sous-arbre du site, statut `PUBLISHED`, visibilité
   *           (`!hidden && !invisible`) et politiques PDP de l'acteur Anonyme (`site:login`,
   *           `content:read`, `location:read`).
   */
  public async getSiteNavigation(params: {
    readonly siteOrHost?: string;
    readonly language?: string;
    readonly maxDepth?: number;
  }): Promise<DeliveryNavigationResponseDto> {
    const resolvedSite = await this.resolveSite(params.siteOrHost);
    const language =
      params.language && resolvedSite.site.enabledLanguages.includes(params.language)
        ? params.language
        : resolvedSite.site.defaultLanguage;

    const anonActor = await this.authService.resolveAnonymousActor();
    this.pdp.assertCan(anonActor, {
      module: 'site',
      action: 'login',
      resource: {
        sectionId: resolvedSite.rootContent.sectionId,
        locationPath: resolvedSite.rootLocation.pathString,
        language,
      },
    });

    const rootPath = resolvedSite.rootLocation.pathString;
    // shortcut: capped at 500 nodes per site navigation tree, add cursor/section pagination when a site exceeds 500 published pages
    const rawRows = await this.db
      .select({
        location: locations,
        content: contents,
        contentType: contentTypes,
      })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(
        and(
          like(locations.pathString, `${rootPath}%`),
          eq(locations.hidden, false),
          eq(locations.invisible, false),
          eq(contents.status, 'PUBLISHED'),
        ),
      )
      .orderBy(asc(locations.depth), asc(locations.priority), asc(locations.id))
      .limit(500);

    const authorizedRows = rawRows.filter((r) => {
      if (!isWithinSiteSubtree(r.location.pathString, rootPath)) return false;
      const resource = {
        locationPath: r.location.pathString,
        contentType: r.contentType.identifier,
        sectionId: r.content.sectionId,
        language,
      };
      return (
        this.pdp.can(anonActor, { module: 'content', action: 'read', resource }) &&
        this.pdp.can(anonActor, { module: 'location', action: 'read', resource })
      );
    });

    const contentIds = [...new Set(authorizedRows.map((r) => r.content.id))];
    const locationIds = authorizedRows.map((r) => r.location.id);

    const [translationRows, aliasRows] = await Promise.all([
      contentIds.length > 0
        ? this.db
            .select({
              contentId: contentVersions.contentId,
              languageCode: contentTranslations.languageCode,
              name: contentTranslations.name,
            })
            .from(contentVersions)
            .innerJoin(
              contentTranslations,
              eq(contentTranslations.contentVersionId, contentVersions.id),
            )
            .where(
              and(
                inArray(contentVersions.contentId, contentIds),
                eq(contentVersions.status, 'PUBLISHED'),
              ),
            )
        : Promise.resolve([]),
      locationIds.length > 0
        ? this.db
            .select({
              locationId: urlAliases.locationId,
              languageCode: urlAliases.languageCode,
              path: urlAliases.path,
            })
            .from(urlAliases)
            .where(
              and(
                eq(urlAliases.siteId, resolvedSite.site.id),
                eq(urlAliases.isCanonical, true),
                inArray(urlAliases.locationId, locationIds),
              ),
            )
        : Promise.resolve([]),
    ]);

    const namesByContentId = new Map<string, Map<string, string>>();
    for (const tr of translationRows) {
      let langMap = namesByContentId.get(tr.contentId);
      if (!langMap) {
        langMap = new Map();
        namesByContentId.set(tr.contentId, langMap);
      }
      langMap.set(tr.languageCode, tr.name);
    }

    const aliasesByLocationId = new Map<bigint, Record<string, string>>();
    for (const al of aliasRows) {
      let map = aliasesByLocationId.get(al.locationId);
      if (!map) {
        map = {};
        aliasesByLocationId.set(al.locationId, map);
      }
      map[al.languageCode] = al.path;
    }

    const flatNodes: FlatNavigationNodeInput[] = authorizedRows.map((r) => {
      const langMap = namesByContentId.get(r.content.id);
      const name =
        langMap?.get(language) ??
        langMap?.get(resolvedSite.site.defaultLanguage) ??
        langMap?.values().next().value ??
        r.content.id;
      const isRoot = r.location.id === resolvedSite.rootLocation.id;
      const alternateUrls: Record<string, string> = isRoot
        ? Object.fromEntries(resolvedSite.site.enabledLanguages.map((l) => [l, '/']))
        : { ...(aliasesByLocationId.get(r.location.id) ?? {}) };
      const url = isRoot
        ? '/'
        : (alternateUrls[language] ??
          alternateUrls[resolvedSite.site.defaultLanguage] ??
          `/id/${r.location.publicId}`);

      return {
        id: r.location.id,
        parentId: r.location.parentId,
        publicId: r.location.publicId,
        name,
        contentTypeIdentifier: r.contentType.identifier,
        isContainer: r.contentType.isContainer,
        depth: r.location.depth,
        priority: r.location.priority,
        url,
        alternateUrls,
      };
    });

    const { tree, routes } = buildNavigationTree(
      flatNodes,
      resolvedSite.rootLocation.id,
      params.maxDepth,
    );

    const etagSource = [
      resolvedSite.site.identifier,
      language,
      String(params.maxDepth ?? 'all'),
      ...authorizedRows.map(
        (r) =>
          `${r.location.publicId}:${r.location.priority}:${r.content.modifiedAt.toISOString()}`,
      ),
      ...routes.map((r) => `${r.publicId}=${r.url}`),
    ].join('|');
    const etag = `"nav-${createHash('sha256').update(etagSource).digest('hex').slice(0, 24)}"`;

    return {
      etag,
      site: {
        identifier: resolvedSite.site.identifier,
        name: resolvedSite.site.name,
        defaultLanguage: resolvedSite.site.defaultLanguage,
        enabledLanguages: resolvedSite.site.enabledLanguages,
      },
      language,
      tree,
      routes,
    };
  }

  /**
   * Résout une route publique par chemin URL (`/`, `/actualites/mon-article`, etc.).
   * Retourne une redirection `301` si un alias historique correspond, ou le contenu publié complet.
   */
  public async resolveByPath(params: {
    readonly siteOrHost?: string;
    readonly path: string;
    readonly language?: string;
  }): Promise<DeliveryResolveResult> {
    const resolvedSite = await this.resolveSite(params.siteOrHost);
    const language =
      params.language && resolvedSite.site.enabledLanguages.includes(params.language)
        ? params.language
        : resolvedSite.site.defaultLanguage;

    // SECURITY : vérifier l'accès public via l'utilisateur Anonyme sans session (`site:login`)
    const anonActor = await this.authService.resolveAnonymousActor();
    this.pdp.assertCan(anonActor, {
      module: 'site',
      action: 'login',
      resource: {
        sectionId: resolvedSite.rootContent.sectionId,
        locationPath: resolvedSite.rootLocation.pathString,
        language,
      },
    });

    const normalizedPath = params.path === '/' ? '/' : normalizeAliasPath(params.path);

    let targetLocationId = resolvedSite.rootLocation.id;
    const idRouteMatch =
      /^\/id\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        normalizedPath,
      );
    if (idRouteMatch?.[1]) {
      const [loc] = await this.db
        .select({ id: locations.id })
        .from(locations)
        .where(eq(locations.publicId, idRouteMatch[1]))
        .limit(1);
      if (!loc) {
        throw new NotFoundError(`Aucune page publiée pour le chemin "${normalizedPath}".`);
      }
      targetLocationId = loc.id;
    } else if (normalizedPath !== '/') {
      const [alias] = await this.db
        .select()
        .from(urlAliases)
        .where(
          and(
            eq(urlAliases.siteId, resolvedSite.site.id),
            eq(urlAliases.languageCode, language),
            eq(urlAliases.path, normalizedPath),
          ),
        )
        .limit(1);

      if (!alias) {
        throw new NotFoundError(`Aucune page publiée pour le chemin "${normalizedPath}".`);
      }

      if (!alias.isCanonical && alias.redirectStatus) {
        const [canonical] = await this.db
          .select({ path: urlAliases.path })
          .from(urlAliases)
          .where(
            and(
              eq(urlAliases.siteId, resolvedSite.site.id),
              eq(urlAliases.locationId, alias.locationId),
              eq(urlAliases.languageCode, language),
              eq(urlAliases.isCanonical, true),
            ),
          )
          .limit(1);
        if (canonical) {
          return {
            kind: 'redirect',
            status: alias.redirectStatus === 302 ? 302 : 301,
            targetPath: canonical.path,
          };
        }
      }

      targetLocationId = alias.locationId;
    }

    return this.buildPublishedLocationPayload({
      anonActor,
      resolvedSite,
      targetLocationId,
      language,
      isPreview: false,
    });
  }

  /**
   * Résout une `Location` publiée par son `publicId` UUID dans le périmètre du `Site`.
   */
  public async getLocationByPublicId(params: {
    readonly siteOrHost?: string;
    readonly publicId: string;
    readonly language?: string;
  }): Promise<DeliveryResolveResult> {
    const resolvedSite = await this.resolveSite(params.siteOrHost);
    const language =
      params.language && resolvedSite.site.enabledLanguages.includes(params.language)
        ? params.language
        : resolvedSite.site.defaultLanguage;

    const anonActor = await this.authService.resolveAnonymousActor();
    this.pdp.assertCan(anonActor, {
      module: 'site',
      action: 'login',
      resource: {
        sectionId: resolvedSite.rootContent.sectionId,
        locationPath: resolvedSite.rootLocation.pathString,
        language,
      },
    });

    const [loc] = await this.db
      .select({ id: locations.id })
      .from(locations)
      .where(eq(locations.publicId, params.publicId))
      .limit(1);
    if (!loc) {
      throw new NotFoundError('Location publique introuvable.');
    }

    return this.buildPublishedLocationPayload({
      anonActor,
      resolvedSite,
      targetLocationId: loc.id,
      language,
      isPreview: false,
    });
  }

  /**
   * Résout un brouillon sécurisé à partir d'un jeton HMAC-SHA256 à durée de vie courte.
   *
   * @security Ne retourne que la version exacte signée dans le jeton ; la route force `no-store`.
   */
  public async resolvePreview(token: string): Promise<DeliveryResolveResult> {
    const payload = verifyPreviewToken(token, this.jwtSecret);
    const resolvedSite = await this.resolveSite(payload.siteIdentifier);

    const [contentRow] = await this.db
      .select({
        content: contents,
        contentType: contentTypes,
        location: locations,
      })
      .from(contents)
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .innerJoin(locations, eq(contents.mainLocationId, locations.id))
      .where(eq(contents.id, payload.contentId))
      .limit(1);

    if (!contentRow) {
      throw new NotFoundError('Contenu de prévisualisation introuvable.');
    }

    const [version] = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(
          eq(contentVersions.contentId, payload.contentId),
          eq(contentVersions.versionNo, payload.versionNo),
        ),
      )
      .limit(1);
    if (!version) {
      throw new NotFoundError('Version de prévisualisation introuvable.');
    }

    const translations = await this.db
      .select()
      .from(contentTranslations)
      .where(eq(contentTranslations.contentVersionId, version.id));
    const tr = translations.find((t) => t.languageCode === payload.languageCode) ?? translations[0];
    if (!tr) {
      throw new NotFoundError('Traduction de prévisualisation introuvable.');
    }

    const defs = await this.db
      .select()
      .from(fieldDefinitions)
      .where(eq(fieldDefinitions.contentTypeId, contentRow.contentType.id))
      .orderBy(asc(fieldDefinitions.position));

    return {
      kind: 'content',
      isPreview: true,
      etag: `"preview-${payload.contentId}-v${payload.versionNo}"`,
      site: {
        identifier: resolvedSite.site.identifier,
        name: resolvedSite.site.name,
        defaultLanguage: resolvedSite.site.defaultLanguage,
        enabledLanguages: resolvedSite.site.enabledLanguages,
      },
      design: {
        identifier: resolvedSite.design.identifier,
        target: resolvedSite.design.target as DesignTarget,
        themes: resolvedSite.design.themes,
        tokenOverrides: resolvedSite.design.tokenOverrides,
      },
      location: {
        publicId: contentRow.location.publicId,
        pathString: contentRow.location.pathString,
        depth: contentRow.location.depth,
        canonicalUrl: '/',
      },
      content: {
        id: contentRow.content.id,
        contentTypeIdentifier: contentRow.contentType.identifier,
        versionNo: version.versionNo,
        publishedAt: contentRow.content.publishedAt?.toISOString() ?? null,
        modifiedAt: contentRow.content.modifiedAt.toISOString(),
      },
      translation: {
        languageCode: tr.languageCode,
        name: tr.name,
        fields: tr.fields,
      },
      fieldDefinitions: defs as unknown as readonly FieldDefinitionDto[],
      breadcrumbs: [],
      children: [],
      alternateUrls: {},
    };
  }

  /**
   * Sert un média publié sur la Delivery API (exige un contenu associé `PUBLISHED`).
   */
  public async getPublicMedia(assetId: string, variantName?: string) {
    const [row] = await this.db
      .select({ asset: mediaAssets, content: contents })
      .from(mediaAssets)
      .innerJoin(contents, eq(mediaAssets.contentId, contents.id))
      .where(and(eq(mediaAssets.id, assetId), eq(contents.status, 'PUBLISHED')))
      .limit(1);

    if (!row) {
      throw new NotFoundError('Média public introuvable.');
    }

    if (variantName) {
      const [variant] = await this.db
        .select()
        .from(mediaVariants)
        .where(
          and(
            eq(mediaVariants.mediaAssetId, row.asset.id),
            eq(mediaVariants.variantName, variantName),
          ),
        )
        .limit(1);
      if (!variant) {
        throw new NotFoundError(`Variante "${variantName}" introuvable.`);
      }
      const buffer = await this.storage.getObject(variant.storageKey);
      return { buffer, mimeType: variant.mimeType, filename: `${variantName}.webp` };
    }

    const buffer = await this.storage.getObject(row.asset.storageKey);
    return { buffer, mimeType: row.asset.mimeType, filename: row.asset.originalFilename };
  }

  private async buildPublishedLocationPayload(params: {
    readonly anonActor: Awaited<ReturnType<AuthService['resolveAnonymousActor']>>;
    readonly resolvedSite: Awaited<ReturnType<DeliveryService['resolveSite']>>;
    readonly targetLocationId: bigint;
    readonly language: string;
    readonly isPreview: boolean;
  }): Promise<DeliveryResolveResult> {
    const [row] = await this.db
      .select({
        location: locations,
        content: contents,
        contentType: contentTypes,
      })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(eq(locations.id, params.targetLocationId))
      .limit(1);

    if (!row) {
      throw new NotFoundError('Location introuvable.');
    }

    // SECURITY : cloisonnement strict par sous-arbre de Site
    if (
      !isWithinSiteSubtree(row.location.pathString, params.resolvedSite.rootLocation.pathString)
    ) {
      throw new NotFoundError('Location hors du périmètre du site demandé.');
    }

    // SECURITY : ne jamais exposer de brouillon ni de nœud masqué/invisible en Delivery publique
    if (row.content.status !== 'PUBLISHED' || row.location.hidden || row.location.invisible) {
      throw new NotFoundError('Contenu non publié ou masqué.');
    }

    // SECURITY : contrôle PDP via l'acteur anonyme (section `content` par défaut)
    const resource = {
      locationPath: row.location.pathString,
      contentType: row.contentType.identifier,
      sectionId: row.content.sectionId,
      language: params.language,
    };
    this.pdp.assertCan(params.anonActor, { module: 'content', action: 'read', resource });
    this.pdp.assertCan(params.anonActor, { module: 'location', action: 'read', resource });

    const [publishedVersion] = await this.db
      .select()
      .from(contentVersions)
      .where(
        and(eq(contentVersions.contentId, row.content.id), eq(contentVersions.status, 'PUBLISHED')),
      )
      .limit(1);
    if (!publishedVersion) {
      throw new NotFoundError('Aucune version publiée disponible.');
    }

    const translations = await this.db
      .select()
      .from(contentTranslations)
      .where(eq(contentTranslations.contentVersionId, publishedVersion.id));
    const tr =
      translations.find((t) => t.languageCode === params.language) ??
      translations.find((t) => t.languageCode === params.resolvedSite.site.defaultLanguage) ??
      translations[0];
    if (!tr) {
      throw new NotFoundError('Aucune traduction publiée disponible.');
    }

    const defs = await this.db
      .select()
      .from(fieldDefinitions)
      .where(eq(fieldDefinitions.contentTypeId, row.contentType.id))
      .orderBy(asc(fieldDefinitions.position));

    // URL canoniques par langue (`hreflang`)
    const aliases = await this.db
      .select()
      .from(urlAliases)
      .where(
        and(
          eq(urlAliases.siteId, params.resolvedSite.site.id),
          eq(urlAliases.locationId, row.location.id),
          eq(urlAliases.isCanonical, true),
        ),
      );
    const alternateUrls: Record<string, string> = {};
    for (const a of aliases) {
      alternateUrls[a.languageCode] = a.path;
    }
    const canonicalUrl =
      row.location.id === params.resolvedSite.rootLocation.id
        ? '/'
        : (alternateUrls[tr.languageCode] ?? '/');

    // Fil d'Ariane borné à la racine du Site
    const ancestorIds = parsePathIds(row.location.pathString);
    const rootIndex = ancestorIds.findIndex((id) => id === params.resolvedSite.rootLocation.id);
    const siteAncestorIds = rootIndex >= 0 ? ancestorIds.slice(rootIndex) : [row.location.id];

    const ancestorLocs = await this.db
      .select({ location: locations, content: contents })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .where(inArray(locations.id, siteAncestorIds))
      .orderBy(asc(locations.depth));

    const ancestorAliases = await this.db
      .select()
      .from(urlAliases)
      .where(
        and(
          eq(urlAliases.siteId, params.resolvedSite.site.id),
          eq(urlAliases.languageCode, tr.languageCode),
          eq(urlAliases.isCanonical, true),
          inArray(urlAliases.locationId, siteAncestorIds),
        ),
      );
    const aliasByLocId = new Map(ancestorAliases.map((a) => [a.locationId, a.path]));

    const breadcrumbs = await Promise.all(
      ancestorLocs.map(async (anc) => {
        const name = await this.loadPublishedName(anc.content.id, tr.languageCode);
        return {
          publicId: anc.location.publicId,
          name,
          url:
            anc.location.id === params.resolvedSite.rootLocation.id
              ? '/'
              : (aliasByLocId.get(anc.location.id) ?? '/'),
        };
      }),
    );

    // Enfants directs publiés, visibles et autorisés pour l'acteur anonyme
    const rawChildren = await this.db
      .select({ location: locations, content: contents, contentType: contentTypes })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .innerJoin(contentTypes, eq(contents.contentTypeId, contentTypes.id))
      .where(
        and(
          eq(locations.parentId, row.location.id),
          eq(locations.hidden, false),
          eq(locations.invisible, false),
          eq(contents.status, 'PUBLISHED'),
        ),
      )
      .orderBy(asc(locations.priority), asc(locations.id))
      .limit(50);

    const visibleChildren = rawChildren.filter((c) =>
      this.pdp.can(params.anonActor, {
        module: 'content',
        action: 'read',
        resource: {
          locationPath: c.location.pathString,
          contentType: c.contentType.identifier,
          sectionId: c.content.sectionId,
          language: tr.languageCode,
        },
      }),
    );

    const childIds = visibleChildren.map((c) => c.location.id);
    const childAliases =
      childIds.length > 0
        ? await this.db
            .select()
            .from(urlAliases)
            .where(
              and(
                eq(urlAliases.siteId, params.resolvedSite.site.id),
                eq(urlAliases.languageCode, tr.languageCode),
                eq(urlAliases.isCanonical, true),
                inArray(urlAliases.locationId, childIds),
              ),
            )
        : [];
    const childAliasByLocId = new Map(childAliases.map((a) => [a.locationId, a.path]));

    const children = await Promise.all(
      visibleChildren.map(async (c) => ({
        publicId: c.location.publicId,
        name: await this.loadPublishedName(c.content.id, tr.languageCode),
        contentTypeIdentifier: c.contentType.identifier,
        url: childAliasByLocId.get(c.location.id) ?? `/id/${c.location.publicId}`,
      })),
    );

    const etagSource = `${row.content.id}:${publishedVersion.versionNo}:${row.content.modifiedAt.toISOString()}:${tr.languageCode}:${params.resolvedSite.design.updatedAt.toISOString()}`;
    const etag = `"${createHash('sha256').update(etagSource).digest('hex').slice(0, 24)}"`;

    return {
      kind: 'content',
      isPreview: params.isPreview,
      etag,
      site: {
        identifier: params.resolvedSite.site.identifier,
        name: params.resolvedSite.site.name,
        defaultLanguage: params.resolvedSite.site.defaultLanguage,
        enabledLanguages: params.resolvedSite.site.enabledLanguages,
      },
      design: {
        identifier: params.resolvedSite.design.identifier,
        target: params.resolvedSite.design.target as DesignTarget,
        themes: params.resolvedSite.design.themes,
        tokenOverrides: params.resolvedSite.design.tokenOverrides,
      },
      location: {
        publicId: row.location.publicId,
        pathString: row.location.pathString,
        depth: row.location.depth,
        canonicalUrl,
      },
      content: {
        id: row.content.id,
        contentTypeIdentifier: row.contentType.identifier,
        versionNo: publishedVersion.versionNo,
        publishedAt: row.content.publishedAt?.toISOString() ?? null,
        modifiedAt: row.content.modifiedAt.toISOString(),
      },
      translation: {
        languageCode: tr.languageCode,
        name: tr.name,
        fields: tr.fields,
      },
      fieldDefinitions: defs as unknown as readonly FieldDefinitionDto[],
      breadcrumbs,
      children,
      alternateUrls,
    };
  }

  private async loadPublishedName(contentId: string, preferredLanguage: string): Promise<string> {
    const rows = await this.db
      .select({
        languageCode: contentTranslations.languageCode,
        name: contentTranslations.name,
      })
      .from(contentVersions)
      .innerJoin(contentTranslations, eq(contentTranslations.contentVersionId, contentVersions.id))
      .where(
        and(eq(contentVersions.contentId, contentId), eq(contentVersions.status, 'PUBLISHED')),
      );

    return (
      rows.find((r) => r.languageCode === preferredLanguage)?.name ?? rows[0]?.name ?? contentId
    );
  }
}
