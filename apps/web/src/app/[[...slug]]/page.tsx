import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import type { ReactElement } from 'react';
import { SitePageRenderer } from '../../components/SitePageRenderer';
import { fetchDeliveryByPath, fetchDeliveryPreview } from '../../lib/delivery-client';

interface PageProps {
  readonly params: Promise<{ readonly slug?: readonly string[] }>;
  readonly searchParams: Promise<{ readonly lang?: string; readonly preview?: string }>;
}

function buildRequestedPath(slug: readonly string[] | undefined): string {
  if (!slug || slug.length === 0) {
    return '/';
  }
  return `/${slug.join('/')}`;
}

/**
 * Génère les métadonnées SEO (`title`, `alternates.languages` hreflang, `robots: noindex` en preview).
 */
export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ slug }, query, hdrs] = await Promise.all([params, searchParams, headers()]);
  const host = hdrs.get('host') ?? undefined;

  const data = query.preview
    ? await fetchDeliveryPreview(query.preview)
    : await fetchDeliveryByPath({
        path: buildRequestedPath(slug),
        ...(host ? { host } : {}),
        ...(query.lang ? { lang: query.lang } : {}),
      });

  if (!data || data.kind !== 'content') {
    return { title: 'TheCmsProject' };
  }

  return {
    title: `${data.translation.name} — ${data.site.name}`,
    alternates: {
      canonical: data.location.canonicalUrl,
      languages: data.alternateUrls,
    },
    ...(data.isPreview ? { robots: { index: false, follow: false } } : {}),
  };
}

/**
 * Route universelle Next.js App Router (`[[...slug]]`) consommant uniquement la Public Delivery API
 * (`/api/v1/delivery/*`) : SSR/ISR, multi-sites par `Host`, i18n, redirections 301 automatiques
 * et prévisualisation sécurisée de brouillon (`#20`).
 */
export default async function UniversalCmsPage({
  params,
  searchParams,
}: PageProps): Promise<ReactElement> {
  const [{ slug }, query, hdrs] = await Promise.all([params, searchParams, headers()]);
  const requestedPath = buildRequestedPath(slug);
  const host = hdrs.get('host') ?? undefined;

  const data = query.preview
    ? await fetchDeliveryPreview(query.preview)
    : await fetchDeliveryByPath({
        path: requestedPath,
        ...(host ? { host } : {}),
        ...(query.lang ? { lang: query.lang } : {}),
      });

  if (!data) {
    // Page d'accueil de repli si l'API n'est pas démarrée (ex. rendu initial hors-ligne)
    if (requestedPath === '/') {
      return (
        <main style={{ maxWidth: '48rem', margin: '2rem auto', fontFamily: 'system-ui' }}>
          <h1>TheCmsProject — Front Public (Next.js)</h1>
          <p>
            Démarrez l&apos;API Core (<code>pnpm dev:api</code>) pour résoudre dynamiquement le site
            principal depuis la Delivery API (<code>/api/v1/delivery/resolve</code>).
          </p>
        </main>
      );
    }
    notFound();
  }

  if (data.kind === 'redirect') {
    if (data.status === 301) {
      permanentRedirect(data.targetPath);
    }
    redirect(data.targetPath);
  }

  return <SitePageRenderer data={data} />;
}
