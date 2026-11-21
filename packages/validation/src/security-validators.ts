import { z } from 'zod';

/**
 * Regex stricte pour un identifiant technique namespacé (ex. `core.default`, `acme.corporate`).
 */
const NAMESPACED_IDENTIFIER_REGEX = /^[a-z][a-z0-9-]{1,30}\.[a-z][a-z0-9_-]{1,50}$/;

/**
 * Regex stricte pour un identifiant simple en `snake_case` (ex. `article`, `site_root`).
 */
const SIMPLE_IDENTIFIER_REGEX = /^[a-z][a-z0-9_]{1,63}$/;

/**
 * Caractères autorisés dans un slug URL (vérifié en temps linéaire anti-ReDoS).
 */
const SLUG_CHARS_REGEX = /^[a-z0-9-]+$/;

/**
 * Vérifie en temps strictement linéaire qu'une chaîne contient uniquement des segments numériques
 * représentant un chemin matérialisé de `Location` (ex. `/1/`, `/1/4/23/`).
 *
 * @security Algorithme O(n) sans backtracking (immunisé contre ReDoS).
 * @param value - Chaîne à vérifier.
 * @returns `true` si le format de chemin matérialisé est valide.
 */
function isValidLocationPathString(value: string): boolean {
  if (value.length < 3 || value.length > 1024 || !value.startsWith('/') || !value.endsWith('/')) {
    return false;
  }
  const segments = value.slice(1, -1).split('/');
  return segments.length > 0 && segments.every((segment) => /^\d{1,19}$/.test(segment));
}

/**
 * Vérifie en temps strictement linéaire qu'une chaîne est un slug URL valide.
 *
 * @security Algorithme O(n) sans backtracking (immunisé contre ReDoS).
 * @param value - Slug à vérifier.
 * @returns `true` si le slug est valide.
 */
function isValidSlug(value: string): boolean {
  return (
    SLUG_CHARS_REGEX.test(value) &&
    !value.startsWith('-') &&
    !value.endsWith('-') &&
    !value.includes('--')
  );
}

/**
 * Détecte la présence de caractères de contrôle ASCII (0x00–0x1F ou 0x7F).
 *
 * @security Empêche les contournements de parseurs d'URL ou d'en-têtes.
 * @param value - Chaîne à inspecter.
 * @returns `true` si au moins un caractère de contrôle est présent.
 */
function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Liste blanche des clés de Design Tokens CSS configurables sur un `Design`.
 *
 * @security Empêche l'injection de propriétés ou variables CSS arbitraires.
 */
export const ALLOWED_DESIGN_TOKEN_KEYS = [
  'color-primary',
  'color-secondary',
  'color-surface',
  'color-background',
  'color-text',
  'color-muted',
  'color-border',
  'color-danger',
  'color-success',
  'font-sans',
  'font-heading',
  'font-mono',
  'radius-sm',
  'radius-md',
  'radius-lg',
  'spacing-unit',
] as const;

/** Type union des clés de Design Tokens autorisées. */
export type AllowedDesignTokenKey = (typeof ALLOWED_DESIGN_TOKEN_KEYS)[number];

/** Motifs CSS explicitement interdits pour contrer l'injection / exfiltration CSS. */
const FORBIDDEN_CSS_PATTERNS = [/url\s*\(/i, /@import/i, /expression\s*\(/i, /[;{}<>]/, /\/\*/];

/** Formats de couleurs CSS stricts autorisés (`#RGB`, `#RRGGBB`, `#RRGGBBAA`, `rgb(...)`, `hsl(...)`, `oklch(...)`). */
const SAFE_COLOR_REGEX =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgb|hsl|oklch)\([0-9.,%\s/+-]{3,64}\))$/;

/** Familles de polices sûres (lettres, chiffres, espaces, virgules, tirets, guillemets simples/doubles). */
const SAFE_FONT_FAMILY_REGEX = /^[a-zA-Z0-9\s,"'-]{2,120}$/;

/**
 * Valide en temps linéaire une longueur CSS sûre (`0`, `12px`, `0.5rem`, `1.25em`).
 *
 * @param value - Valeur CSS à vérifier.
 * @returns `true` si la longueur est sûre.
 */
function isSafeCssLength(value: string): boolean {
  if (value === '0') {
    return true;
  }
  const units = ['px', 'rem', 'em'] as const;
  const matchedUnit = units.find((unit) => value.endsWith(unit));
  if (!matchedUnit) {
    return false;
  }
  const numericPart = value.slice(0, -matchedUnit.length);
  return /^\d{1,4}$/.test(numericPart) || /^\d{1,4}\.\d{1,3}$/.test(numericPart);
}

/**
 * Schéma Zod pour un UUID v4/v7 strict.
 */
export const uuidSchema = z.string().uuid();

/**
 * Schéma Zod pour un identifiant simple `snake_case` (ex. `ContentType`, `FieldDefinition`).
 */
export const simpleIdentifierSchema = z
  .string()
  .regex(SIMPLE_IDENTIFIER_REGEX, 'Identifiant invalide (snake_case attendu, 2-64 caractères).');

/**
 * Schéma Zod pour un identifiant namespacé (ex. `core.default`, `acme.callout`).
 */
export const namespacedIdentifierSchema = z
  .string()
  .regex(
    NAMESPACED_IDENTIFIER_REGEX,
    'Identifiant namespacé invalide (format attendu : namespace.name).',
  );

/**
 * Schéma Zod pour un chemin matérialisé de `Location` (ex. `/1/2/15/`).
 */
export const locationPathStringSchema = z
  .string()
  .max(1024)
  .refine(isValidLocationPathString, 'Chemin matérialisé de Location invalide.');

/**
 * Schéma Zod pour un slug URL propre.
 */
export const slugSchema = z
  .string()
  .min(1)
  .max(128)
  .refine(isValidSlug, 'Slug invalide (minuscules, chiffres et tirets uniquement).');

/**
 * Valide qu'une URL utilise uniquement un protocole sûr (`https:`, `http:`, `mailto:`, `tel:`)
 * ou un chemin relatif commençant par `/` (sans double slash `//` de redirection ouverte).
 *
 * @security Bloque `javascript:`, `vbscript:`, `data:`, `file:` et les URLs protocol-relative `//evil.com`.
 * @param rawUrl - Chaîne URL à vérifier.
 * @returns `true` si l'URL est sûre, `false` sinon.
 */
export function isSafePublicUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    return false;
  }

  // SECURITY : rejeter les caractères de contrôle ASCII pouvant tromper certains parseurs
  if (hasAsciiControlChar(trimmed)) {
    return false;
  }

  // Chemin relatif interne autorisé (sauf `//...` qui est protocol-relative)
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }

  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:' ||
      parsed.protocol === 'tel:'
    );
  } catch {
    return false;
  }
}

/**
 * Schéma Zod validant une URL publique sûre (champ `core.url`, liens RichText).
 */
export const safePublicUrlSchema = z
  .string()
  .trim()
  .refine(isSafePublicUrl, 'URL invalide ou protocole non autorisé.');

/**
 * Vérifie si une adresse IPv4 littérale appartient à une plage privée, loopback ou link-local.
 *
 * @security Protège contre le SSRF vers les réseaux internes (`127.0.0.0/8`, `10.0.0.0/8`,
 *           `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` metadata cloud, `0.0.0.0/8`).
 */
function isPrivateOrReservedIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) {
    return false;
  }
  const nums = parts.map((p) => Number(p));
  const [a, b] = nums;
  if (a === undefined || b === undefined || nums.some((n) => n < 0 || n > 255)) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  return false;
}

/**
 * Valide qu'une URL sortante de Webhook est sûre contre les attaques **SSRF** (OWASP A10).
 *
 * @security
 * - Autorise uniquement `https:` (ou `http:` exclusivement si `allowInsecureHttp = true` en dev).
 * - Bloque `localhost`, `*.local`, `*.internal`, IPv6 loopback/ULA (`::1`, `fc00::/7`, `fe80::/10`),
 *   et toutes les plages IPv4 privées/loopback/metadata (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`,
 *   `192.168.0.0/16`, `169.254.169.254`).
 * - Refuse les identifiants intégrés dans l'URL (`user:pass@host`).
 */
export function isSafeWebhookUrl(rawUrl: string, allowInsecureHttp = false): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 2048 || hasAsciiControlChar(trimmed)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const allowedProtocol =
    parsed.protocol === 'https:' || (allowInsecureHttp && parsed.protocol === 'http:');
  if (!allowedProtocol) {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:') ||
    host.startsWith('::ffff:127.') ||
    host.startsWith('::ffff:10.') ||
    host.startsWith('::ffff:192.168.') ||
    host.startsWith('::ffff:169.254.')
  ) {
    return false;
  }

  if (isPrivateOrReservedIpv4(host)) {
    return false;
  }

  return true;
}

/** Schéma Zod validant une URL de Webhook HTTPS protégée contre le SSRF. */
export const safeWebhookUrlSchema = z
  .string()
  .trim()
  .refine((u) => isSafeWebhookUrl(u, false), 'URL Webhook invalide ou bloquée (protection SSRF).');

/**
 * Vérifie qu'une valeur de Design Token CSS est strictement conforme à sa catégorie
 * et ne contient aucun vecteur d'injection CSS.
 *
 * @security Rejette `url(...)`, `@import`, `expression(...)`, `;`, `{`, `}`, `</style>`.
 * @param key - Clé de token issue de `ALLOWED_DESIGN_TOKEN_KEYS`.
 * @param value - Valeur CSS proposée.
 * @returns `true` si la valeur est sûre et conforme.
 */
export function isSafeDesignTokenValue(key: AllowedDesignTokenKey, value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 128) {
    return false;
  }

  for (const pattern of FORBIDDEN_CSS_PATTERNS) {
    if (pattern.test(trimmed)) {
      return false;
    }
  }

  if (key.startsWith('color-')) {
    return SAFE_COLOR_REGEX.test(trimmed);
  }
  if (key.startsWith('radius-') || key.startsWith('spacing-')) {
    return isSafeCssLength(trimmed);
  }
  if (key.startsWith('font-')) {
    return SAFE_FONT_FAMILY_REGEX.test(trimmed);
  }

  return false;
}

/**
 * Schéma Zod validant une map `token_overrides` d'un `Design`.
 *
 * @security Rejette toute clé hors allowlist et toute valeur suspecte (anti-CSS Injection).
 */
export const designTokenOverridesSchema = z
  .record(z.string(), z.string())
  .superRefine((record, ctx) => {
    const allowedSet = new Set<string>(ALLOWED_DESIGN_TOKEN_KEYS);

    for (const [key, value] of Object.entries(record)) {
      if (!allowedSet.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `Clé de Design Token non autorisée : "${key}".`,
        });
        continue;
      }

      if (!isSafeDesignTokenValue(key as AllowedDesignTokenKey, value)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `Valeur CSS invalide ou dangereuse pour le token "${key}".`,
        });
      }
    }
  });

/**
 * Schéma Zod strict pour la création ou mise à jour d'un `Design` hiérarchique.
 */
export const designPayloadSchema = z
  .object({
    identifier: simpleIdentifierSchema,
    target: z.enum(['site', 'admin']),
    themes: z.array(namespacedIdentifierSchema).min(1).max(16),
    tokenOverrides: designTokenOverridesSchema.default({}),
  })
  .strict();
