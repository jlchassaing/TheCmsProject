import type {
  DeliveryNavigationResponseDto,
  DesignConfigDto,
  FieldDefinitionDto,
} from '@cms/shared-types';

/** Réponse typée de la Public Delivery API (`/api/v1/delivery/resolve` ou `/preview`). */
export type PublicDeliveryResponse =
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

function getDeliveryApiBaseUrl(): string {
  return (process.env.CMS_API_URL ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
}

/**
 * Interroge la Public Delivery API en lecture seule (SSR / ISR 60 s) pour résoudre un chemin URL.
 *
 * @returns Le contenu résolu, une redirection 301, ou `null` si introuvable / API indisponible.
 */
export async function fetchDeliveryByPath(params: {
  readonly path: string;
  readonly host?: string;
  readonly lang?: string;
}): Promise<PublicDeliveryResponse | null> {
  const qs = new URLSearchParams({ path: params.path });
  if (params.lang) qs.set('lang', params.lang);
  if (params.host) qs.set('site', params.host);

  try {
    const res = await fetch(`${getDeliveryApiBaseUrl()}/api/v1/delivery/resolve?${qs.toString()}`, {
      next: { revalidate: 60 },
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as PublicDeliveryResponse;
  } catch {
    return null;
  }
}

/**
 * Charge le chemin de fer complet et toutes les routes publiées du site (`GET /api/v1/delivery/navigation`).
 */
export async function fetchDeliveryNavigation(params: {
  readonly host?: string;
  readonly lang?: string;
}): Promise<DeliveryNavigationResponseDto | null> {
  const qs = new URLSearchParams();
  if (params.lang) qs.set('lang', params.lang);
  if (params.host) qs.set('site', params.host);
  const query = qs.toString();

  try {
    const res = await fetch(
      `${getDeliveryApiBaseUrl()}/api/v1/delivery/navigation${query ? `?${query}` : ''}`,
      {
        next: { revalidate: 60 },
        headers: { Accept: 'application/json' },
      },
    );
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as DeliveryNavigationResponseDto;
  } catch {
    return null;
  }
}

/**
 * Résout un brouillon en mode prévisualisation sécurisée (`Cache-Control: no-store`).
 */
export async function fetchDeliveryPreview(token: string): Promise<PublicDeliveryResponse | null> {
  try {
    const res = await fetch(
      `${getDeliveryApiBaseUrl()}/api/v1/delivery/preview?token=${encodeURIComponent(token)}`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      },
    );
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as PublicDeliveryResponse;
  } catch {
    return null;
  }
}
