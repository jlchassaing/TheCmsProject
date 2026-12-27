import { cache } from 'react';
import type { DeliveryNavigationResponseDto } from '@cms/shared-types';
import {
  fetchDeliveryByPath,
  fetchDeliveryNavigation,
  fetchDeliveryPreview,
  type PublicDeliveryResponse,
} from './delivery-client';

/** Modèle de vue agrégé retourné par le Web BFF (`apps/web`) pour une route publique. */
export type WebPageBffResult =
  | {
      readonly kind: 'redirect';
      readonly status: 301 | 302;
      readonly targetPath: string;
    }
  | {
      readonly kind: 'page';
      readonly page: Extract<PublicDeliveryResponse, { kind: 'content' }>;
      readonly navigation: DeliveryNavigationResponseDto | null;
    };

/**
 * Orchestrateur **Web BFF** côté serveur (Next.js App Router).
 *
 * Agrège en parallèle les modules backend Delivery (`resolve` / `preview` + `navigation`) en un
 * contrat unique adapté au front Web. Encapsulé dans React `cache()` afin que `generateMetadata`
 * et la page SSR partagent exactement la même agrégation par requête (zéro double appel backend).
 */
export const getWebPageViewModel = cache(
  async (params: {
    readonly path: string;
    readonly host?: string;
    readonly lang?: string;
    readonly previewToken?: string;
  }): Promise<WebPageBffResult | null> => {
    const [resolved, navigation] = await Promise.all([
      params.previewToken
        ? fetchDeliveryPreview(params.previewToken)
        : fetchDeliveryByPath({
            path: params.path,
            ...(params.host ? { host: params.host } : {}),
            ...(params.lang ? { lang: params.lang } : {}),
          }),
      fetchDeliveryNavigation({
        ...(params.host ? { host: params.host } : {}),
        ...(params.lang ? { lang: params.lang } : {}),
      }),
    ]);

    if (!resolved) {
      return null;
    }

    if (resolved.kind === 'redirect') {
      return resolved;
    }

    return {
      kind: 'page',
      page: resolved,
      navigation,
    };
  },
);

/**
 * Proxy serveur Web BFF vers le module Media de la Delivery API (garde `CMS_API_URL` strictement privé).
 */
export async function fetchPublicMediaStream(assetId: string, variant?: string): Promise<Response> {
  const baseUrl = (process.env.CMS_API_URL ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
  const qs = variant ? `?variant=${encodeURIComponent(variant)}` : '';
  return fetch(`${baseUrl}/api/v1/delivery/media/${encodeURIComponent(assetId)}${qs}`, {
    next: { revalidate: 3600 },
  });
}
