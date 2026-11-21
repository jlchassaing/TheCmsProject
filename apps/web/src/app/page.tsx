import type { ReactElement } from 'react';

/**
 * Page d'accueil initiale du Front public de référence (`@cms/web`).
 *
 * Sera remplacée par la résolution dynamique `[[...slug]]` + `@cms/theme-engine`
 * lors du jalon M4.
 *
 * @returns Vue d'accueil initiale.
 */
export default function HomePage(): ReactElement {
  return (
    <main style={{ maxWidth: '48rem' }}>
      <h1>TheCmsProject — Front Public (Next.js)</h1>
      <p>
        Application Front découplée prête à consommer la Delivery API (
        <code>/api/v1/delivery/*</code>) et le moteur de Designs &amp; Thèmes hiérarchiques.
      </p>
    </main>
  );
}
