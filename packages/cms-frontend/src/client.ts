import type {
  DeliveryNavigationResponseDto,
  DesignConfigDto,
  FieldDefinitionDto,
} from '@cms/shared-types';

/** Réponse publique résolue par la Delivery API (`/resolve`, `/locations/:publicId`, `/preview`). */
export type DeliveryResolveResponse =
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

/** Configuration publique d'un Site retournée par `GET /api/v1/delivery/sites/:identifier/config`. */
export interface DeliverySiteConfigResponse {
  readonly site: {
    readonly identifier: string;
    readonly name: string;
    readonly rootLocationPublicId: string;
    readonly defaultLanguage: string;
    readonly enabledLanguages: readonly string[];
  };
  readonly design: DesignConfigDto;
}

/** Modèle de vue agrégé retourné par `createWebBff` (page + chemin de fer). */
export type WebBffPageViewModel =
  | {
      readonly kind: 'redirect';
      readonly status: 301 | 302;
      readonly targetPath: string;
    }
  | {
      readonly kind: 'page';
      readonly page: Extract<DeliveryResolveResponse, { kind: 'content' }>;
      readonly navigation: DeliveryNavigationResponseDto | null;
    };

export interface DeliveryClientOptions {
  /** URL de base de l'API CMS (ex. `http://127.0.0.1:4000` ou `https://cms.example.com`). */
  readonly baseUrl: string;
  /** Identifiant de site ou hostname par défaut. */
  readonly defaultSite?: string;
  /** Langue BCP 47 par défaut (ex. `fr-FR`). */
  readonly defaultLang?: string;
  /** Implémentation `fetch` personnalisée (ex. `fetch` Next.js ou mock de test). */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Client HTTP léger, typé et sans dépendance serveur pour consommer la Public Delivery API
 * (`/api/v1/delivery/*`) depuis n'importe quel front (Next.js, Astro, Remix, Vite, Node).
 */
export function createDeliveryClient(options: DeliveryClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const fetchFn = options.fetchImpl ?? fetch;

  const getJson = async <T>(url: string, init?: RequestInit): Promise<T | null> => {
    const res = await fetchFn(url, {
      ...init,
      headers: { Accept: 'application/json', ...(init?.headers ?? {}) },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  };

  return {
    getSiteConfig(siteIdentifier = options.defaultSite ?? 'default', init?: RequestInit) {
      return getJson<DeliverySiteConfigResponse>(
        `${baseUrl}/api/v1/delivery/sites/${encodeURIComponent(siteIdentifier)}/config`,
        init,
      );
    },

    resolvePath(
      params: { readonly path: string; readonly site?: string; readonly lang?: string },
      init?: RequestInit,
    ) {
      const qs = new URLSearchParams({ path: params.path });
      const site = params.site ?? options.defaultSite;
      const lang = params.lang ?? options.defaultLang;
      if (site) qs.set('site', site);
      if (lang) qs.set('lang', lang);
      return getJson<DeliveryResolveResponse>(
        `${baseUrl}/api/v1/delivery/resolve?${qs.toString()}`,
        init,
      );
    },

    getNavigation(
      params: { readonly site?: string; readonly lang?: string; readonly maxDepth?: number } = {},
      init?: RequestInit,
    ) {
      const qs = new URLSearchParams();
      const site = params.site ?? options.defaultSite;
      const lang = params.lang ?? options.defaultLang;
      if (site) qs.set('site', site);
      if (lang) qs.set('lang', lang);
      if (params.maxDepth !== undefined) qs.set('maxDepth', String(params.maxDepth));
      const query = qs.toString();
      return getJson<DeliveryNavigationResponseDto>(
        `${baseUrl}/api/v1/delivery/navigation${query ? `?${query}` : ''}`,
        init,
      );
    },

    getLocation(
      publicId: string,
      params: { readonly site?: string; readonly lang?: string } = {},
      init?: RequestInit,
    ) {
      const qs = new URLSearchParams();
      const site = params.site ?? options.defaultSite;
      const lang = params.lang ?? options.defaultLang;
      if (site) qs.set('site', site);
      if (lang) qs.set('lang', lang);
      const query = qs.toString();
      return getJson<DeliveryResolveResponse>(
        `${baseUrl}/api/v1/delivery/locations/${encodeURIComponent(publicId)}${query ? `?${query}` : ''}`,
        init,
      );
    },

    resolvePreview(token: string, init?: RequestInit) {
      return getJson<DeliveryResolveResponse>(
        `${baseUrl}/api/v1/delivery/preview?token=${encodeURIComponent(token)}`,
        {
          ...init,
          headers: { 'Cache-Control': 'no-store', ...(init?.headers ?? {}) },
        },
      );
    },

    getMediaUrl(assetId: string, variant?: string): string {
      const qs = variant ? `?variant=${encodeURIComponent(variant)}` : '';
      return `${baseUrl}/api/v1/delivery/media/${encodeURIComponent(assetId)}${qs}`;
    },
  };
}

/**
 * Orchestrateur **Web BFF** réutilisable côté serveur frontend (Next.js, Remix, Astro, etc.) :
 * agrège la résolution de page (ou preview) et le chemin de fer en parallèle.
 */
export function createWebBff(options: DeliveryClientOptions) {
  const client = createDeliveryClient(options);

  return {
    client,
    async getPageViewModel(params: {
      readonly path: string;
      readonly site?: string;
      readonly lang?: string;
      readonly previewToken?: string;
    }): Promise<WebBffPageViewModel | null> {
      const [resolved, navigation] = await Promise.all([
        params.previewToken
          ? client.resolvePreview(params.previewToken)
          : client.resolvePath({
              path: params.path,
              ...(params.site ? { site: params.site } : {}),
              ...(params.lang ? { lang: params.lang } : {}),
            }),
        client.getNavigation({
          ...(params.site ? { site: params.site } : {}),
          ...(params.lang ? { lang: params.lang } : {}),
        }),
      ]);

      if (!resolved) return null;
      if (resolved.kind === 'redirect') return resolved;
      return { kind: 'page', page: resolved, navigation };
    },
  };
}
