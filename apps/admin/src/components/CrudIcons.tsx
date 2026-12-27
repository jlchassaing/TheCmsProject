import type { ReactElement } from 'react';

/** Identifiants de pictogrammes SVG CRUD et d'action (compatibles Light & Dark Mode via `currentColor`). */
export type CrudIconName =
  | 'create'
  | 'read'
  | 'hide'
  | 'edit'
  | 'delete'
  | 'save'
  | 'close'
  | 'check'
  | 'back'
  | 'up'
  | 'down'
  | 'upload'
  | 'move'
  | 'swap'
  | 'restore'
  | 'send'
  | 'warning';

/**
 * Pictogramme SVG vectoriel léger héritant de `currentColor` :
 * garantit un contraste identique au texte du bouton en mode clair, mode sombre et thème de secours.
 */
export function CrudIcon({
  name,
  size = 16,
}: {
  readonly name: CrudIconName;
  readonly size?: number;
}): ReactElement {
  return (
    <svg
      className="cms-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {renderIconPaths(name)}
    </svg>
  );
}

function renderIconPaths(name: CrudIconName): ReactElement {
  switch (name) {
    case 'create':
      return (
        <>
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </>
      );
    case 'read':
      return (
        <>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      );
    case 'hide':
      return (
        <>
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
          <path d="M6.61 6.61A13.52 13.52 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
          <path d="m2 2 20 20" />
        </>
      );
    case 'edit':
      return (
        <>
          <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
          <path d="m15 5 4 4" />
        </>
      );
    case 'delete':
      return (
        <>
          <path d="M3 6h18" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <path d="M10 11v6" />
          <path d="M14 11v6" />
        </>
      );
    case 'save':
      return (
        <>
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
          <path d="M17 21v-8H7v8" />
          <path d="M7 3v5h8" />
        </>
      );
    case 'close':
      return (
        <>
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </>
      );
    case 'check':
      return <path d="M20 6 9 17l-5-5" />;
    case 'back':
      return (
        <>
          <path d="m12 19-7-7 7-7" />
          <path d="M19 12H5" />
        </>
      );
    case 'up':
      return (
        <>
          <path d="m18 15-6-6-6 6" />
        </>
      );
    case 'down':
      return (
        <>
          <path d="m6 9 6 6 6-6" />
        </>
      );
    case 'upload':
      return (
        <>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <path d="m17 8-5-5-5 5" />
          <path d="M12 3v12" />
        </>
      );
    case 'move':
      return (
        <>
          <path d="m5 9-3 3 3 3" />
          <path d="m9 5 3-3 3 3" />
          <path d="m15 19-3 3-3-3" />
          <path d="m19 9 3 3-3 3" />
          <path d="M2 12h20" />
          <path d="M12 2v20" />
        </>
      );
    case 'swap':
      return (
        <>
          <path d="m16 3 4 4-4 4" />
          <path d="M20 7H4" />
          <path d="m8 21-4-4 4-4" />
          <path d="M4 17h16" />
        </>
      );
    case 'restore':
      return (
        <>
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </>
      );
    case 'send':
      return (
        <>
          <path d="m22 2-7 20-4-9-9-4Z" />
          <path d="M22 2 11 13" />
        </>
      );
    case 'warning':
      return (
        <>
          <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
        </>
      );
  }
}
