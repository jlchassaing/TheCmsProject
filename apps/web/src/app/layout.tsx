import type { Metadata } from 'next';
import type { ReactElement, ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'TheCmsProject — Front Public',
  description: 'Front public Next.js découplé consommant la Delivery API de TheCmsProject.',
};

/**
 * Layout racine du Front public de référence (`@cms/web`).
 *
 * @param props - Propriétés contenant le sous-arbre React de la page courante.
 * @returns Document HTML racine.
 */
export default function RootLayout({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <html lang="fr">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, padding: '2rem' }}>
        {children}
      </body>
    </html>
  );
}
