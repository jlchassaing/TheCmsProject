import type { ReactElement } from 'react';

/**
 * Composant racine initial du Back-office Admin (`@cms/admin`).
 *
 * Sera enrichi lors du jalon M2 avec `@cms/theme-engine` (`core.admin` étendant `core.default`),
 * l'authentification sécurisée (cookies HttpOnly + 2FA TOTP) et l'explorateur d'arbre `Locations`.
 *
 * @returns Interface d'accueil du Back-office Admin.
 */
export function App(): ReactElement {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', maxWidth: '48rem' }}>
      <h1>TheCmsProject — Back-office Admin</h1>
      <p>
        Socle React + Vite initialisé (jalon M0). L&apos;arbre de <code>Locations</code>, le moteur
        de thèmes <code>core.admin</code> et CKEditor 5 seront branchés dès les jalons M1/M2.
      </p>
    </main>
  );
}
