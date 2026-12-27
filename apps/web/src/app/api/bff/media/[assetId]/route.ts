import { NextResponse, type NextRequest } from 'next/server';
import { uuidSchema } from '@cms/validation';
import { fetchPublicMediaStream } from '../../../../../lib/web-bff';

/**
 * Proxy média **Web BFF** same-origin (`GET /api/bff/media/:assetId?variant=...`).
 *
 * @security Valide strictement `assetId` (UUID) et `variant` (alphanumérique) avant d'interroger
 *           le module Media backend, puis propage les en-têtes défensifs (`nosniff`, `CSP: sandbox`).
 */
export async function GET(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly assetId: string }> },
): Promise<NextResponse> {
  const { assetId } = await context.params;
  if (!uuidSchema.safeParse(assetId).success) {
    return NextResponse.json({ error: 'Identifiant média invalide.' }, { status: 400 });
  }

  const rawVariant = request.nextUrl.searchParams.get('variant') ?? undefined;
  if (rawVariant && !/^[a-zA-Z0-9_-]{1,64}$/.test(rawVariant)) {
    return NextResponse.json({ error: 'Variante média invalide.' }, { status: 400 });
  }

  const upstream = await fetchPublicMediaStream(assetId, rawVariant);
  if (!upstream.ok) {
    return NextResponse.json({ error: 'Média introuvable.' }, { status: upstream.status });
  }

  const body = await upstream.arrayBuffer();
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
      'Cache-Control': 'public, max-age=86400, immutable',
    },
  });
}
