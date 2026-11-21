import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { verifyWebhookSignature } from '@cms/plugin-webhook-revalidator';

/**
 * Endpoint sécurisé de revalidation ISR à la demande (`POST /api/revalidate`, `#20`).
 *
 * @security Exige une signature HMAC-SHA256 valide (`X-Cms-Signature` + `X-Cms-Timestamp`)
 *           vérifiée en temps constant (`timingSafeEqual`) contre `REVALIDATION_SECRET`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const secret = process.env.REVALIDATION_SECRET;
  if (!secret || secret.length < 32) {
    return NextResponse.json(
      { error: 'Revalidation webhook non configuré côté serveur.' },
      { status: 503 },
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get('x-cms-signature') ?? '';
  const timestamp = request.headers.get('x-cms-timestamp') ?? '';

  const valid = verifyWebhookSignature({
    rawBody,
    timestamp,
    signature,
    signingSecret: secret,
  });

  if (!valid) {
    return NextResponse.json({ error: 'Signature HMAC invalide ou expirée.' }, { status: 401 });
  }

  const parsed = JSON.parse(rawBody) as { readonly paths?: readonly string[] };
  const paths = Array.isArray(parsed.paths) ? parsed.paths : ['/'];
  for (const path of paths) {
    if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) {
      revalidatePath(path);
    }
  }

  return NextResponse.json({ revalidated: true, paths });
}
