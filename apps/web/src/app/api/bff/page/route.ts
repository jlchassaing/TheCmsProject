import { NextResponse, type NextRequest } from 'next/server';
import { getWebPageViewModel } from '../../../../lib/web-bff';

/**
 * Endpoint HTTP **Web BFF** same-origin (`GET /api/bff/page?path=/...&lang=...`).
 *
 * Agrège côté serveur la résolution de page et le chemin de fer depuis la Delivery API
 * sans jamais exposer l'URL interne du backend (`CMS_API_URL`) au navigateur.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = request.nextUrl;
  const path = searchParams.get('path') || '/';
  const lang = searchParams.get('lang') ?? undefined;
  const previewToken = searchParams.get('preview') ?? undefined;
  const host = request.headers.get('host') ?? undefined;

  if (!path.startsWith('/') || path.length > 1024) {
    return NextResponse.json({ error: 'Paramètre path invalide.' }, { status: 400 });
  }

  const viewModel = await getWebPageViewModel({
    path,
    ...(host ? { host } : {}),
    ...(lang ? { lang } : {}),
    ...(previewToken ? { previewToken } : {}),
  });

  if (!viewModel) {
    return NextResponse.json({ error: 'Page introuvable.' }, { status: 404 });
  }

  return NextResponse.json(viewModel, {
    status: 200,
    headers: {
      'Cache-Control': previewToken ? 'no-store' : 'public, max-age=60, stale-while-revalidate=300',
    },
  });
}
