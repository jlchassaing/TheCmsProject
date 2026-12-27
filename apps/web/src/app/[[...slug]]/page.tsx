import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import type { ReactElement } from 'react';
import { SitePageRenderer } from '../../components/SitePageRenderer';
import { getWebPageViewModel } from '../../lib/web-bff';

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
 * Génère les métadonnées SEO (`title`, `alternates.languages` hreflang, `robots: noindex` en preview)
 * en partageant la même agrégation Web BFF (`cache()`) que le rendu de page.
 */
export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ slug }, query, hdrs] = await Promise.all([params, searchParams, headers()]);
  const host = hdrs.get('host') ?? undefined;

  const bff = await getWebPageViewModel({
    path: buildRequestedPath(slug),
    ...(host ? { host } : {}),
    ...(query.lang ? { lang: query.lang } : {}),
    ...(query.preview ? { previewToken: query.preview } : {}),
  });

  if (!bff || bff.kind !== 'page') {
    return { title: 'TheCmsProject' };
  }

  const { page } = bff;
  return {
    title: `${page.translation.name} — ${page.site.name}`,
    alternates: {
      canonical: page.location.canonicalUrl,
      languages: page.alternateUrls,
    },
    ...(page.isPreview ? { robots: { index: false, follow: false } } : {}),
  };
}

/**
 * Route universelle Next.js App Router (`[[...slug]]`) consommant exclusivement le **Web BFF**
 * (`getWebPageViewModel`), qui agrège les modules backend Delivery côté serveur (`#20`).
 */
export default async function UniversalCmsPage({
  params,
  searchParams,
}: PageProps): Promise<ReactElement> {
  const [{ slug }, query, hdrs] = await Promise.all([params, searchParams, headers()]);
  const requestedPath = buildRequestedPath(slug);
  const host = hdrs.get('host') ?? undefined;

  const bff = await getWebPageViewModel({
    path: requestedPath,
    ...(host ? { host } : {}),
    ...(query.lang ? { lang: query.lang } : {}),
    ...(query.preview ? { previewToken: query.preview } : {}),
  });

  if (!bff) {
    // Page d'accueil de repli si l'API n'est pas démarrée (ex. rendu initial hors-ligne)
    if (requestedPath === '/') {
      return (
        <main style={{ maxWidth: '48rem', margin: '2rem auto', fontFamily: 'system-ui' }}>
          <h1>TheCmsProject — Front Public (Next.js)</h1>
          <p>
            Démarrez l&apos;API Core (<code>pnpm dev:api</code>) pour résoudre dynamiquement le site
            principal via le Web BFF.
          </p>
        </main>
      );
    }
    notFound();
  }

  if (bff.kind === 'redirect') {
    if (bff.status === 301) {
      permanentRedirect(bff.targetPath);
    }
    redirect(bff.targetPath);
  }

  return <SitePageRenderer data={bff.page} navigation={bff.navigation} />;
}
