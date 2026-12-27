const IDENTIFIER_REGEX = /^[a-z][a-z0-9_]*$/;
const MAX_CONTENT_NAME_LENGTH = 255;

function stripHtmlToPlainText(raw: string): string {
  let out = '';
  let depth = 0;
  for (const ch of raw) {
    if (ch === '<') {
      depth += 1;
      out += ' ';
    } else if (ch === '>') {
      if (depth > 0) depth -= 1;
      out += ' ';
    } else if (depth === 0) {
      out += ch;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Extrait une représentation textuelle concise d'une valeur de champ pour la construction d'un nom d'objet.
 */
function extractFieldText(value: unknown): string {
  if (typeof value === 'string') {
    return stripHtmlToPlainText(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of ['label', 'name', 'title', 'alt', 'filename']) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    }
  }
  return '';
}

/**
 * Valide un modèle `nameSchema` (ex. `<name|short_name>`, `<first_name> <last_name>`)
 * contre les identifiants de champs déclarés sur le `ContentType`.
 *
 * @returns Message d'erreur lisible ou `null` si valide (ou vide).
 */
export function validateContentTypeNameSchema(
  nameSchema: string,
  fieldIdentifiers: readonly string[],
): string | null {
  const trimmed = nameSchema.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const allowed = new Set(fieldIdentifiers);
  let i = 0;
  let tokenCount = 0;

  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === '>') {
      return 'Caractère ">" inattendu dans le modèle de nommage.';
    }
    if (ch === '<') {
      const closeIdx = trimmed.indexOf('>', i + 1);
      if (closeIdx === -1) {
        return 'Chevron "<" non fermé dans le modèle de nommage.';
      }
      const inner = trimmed.slice(i + 1, closeIdx).trim();
      if (inner.length === 0 || inner.includes('<')) {
        return 'Expression "<...>" invalide dans le modèle de nommage.';
      }
      const alternatives = inner.split('|').map((part) => part.trim());
      for (const ident of alternatives) {
        if (!IDENTIFIER_REGEX.test(ident)) {
          return `Identifiant de champ invalide dans le modèle de nommage : "${ident}".`;
        }
        if (!allowed.has(ident)) {
          return `Le champ "${ident}" référencé dans le modèle de nommage n'existe pas sur ce ContentType.`;
        }
      }
      tokenCount += 1;
      i = closeIdx + 1;
    } else {
      i += 1;
    }
  }

  if (tokenCount === 0) {
    return 'Le modèle de nommage doit référencer au moins un champ entre chevrons (ex. <title> ou <name|short_name>).';
  }

  return null;
}

/**
 * Construit le nom d'un objet contenu à partir du `nameSchema` du `ContentType` et de ses champs.
 *
 * Supporte :
 * - Champ unique : `<title>`
 * - Combinaisons de champs et texte littéral : `<first_name> <last_name>` ou `[<category>] <title>`
 * - Conditionnels (fallback de gauche à droite) : `<name|short_name>` ou `<short_title|title|slug>`
 *
 * Retourne `fallbackName` (nettoyé) si `nameSchema` est vide ou si tous les champs évalués sont vides.
 */
export function resolveContentName(
  nameSchema: string | null | undefined,
  fields: Readonly<Record<string, unknown>>,
  fallbackName?: string,
): string {
  const trimmedSchema = (nameSchema ?? '').trim();
  if (trimmedSchema.length === 0) {
    return (fallbackName ?? '').trim().slice(0, MAX_CONTENT_NAME_LENGTH);
  }

  let output = '';
  let resolvedAnyToken = false;
  let i = 0;

  while (i < trimmedSchema.length) {
    if (trimmedSchema[i] === '<') {
      const closeIdx = trimmedSchema.indexOf('>', i + 1);
      if (closeIdx === -1) {
        output += trimmedSchema.slice(i);
        break;
      }
      const alternatives = trimmedSchema
        .slice(i + 1, closeIdx)
        .split('|')
        .map((part) => part.trim())
        .filter((part) => part.length > 0);

      let chosen = '';
      for (const ident of alternatives) {
        const text = extractFieldText(fields[ident]);
        if (text.length > 0) {
          chosen = text;
          resolvedAnyToken = true;
          break;
        }
      }
      output += chosen;
      i = closeIdx + 1;
    } else {
      output += trimmedSchema[i] ?? '';
      i += 1;
    }
  }

  const normalized = output.replace(/\s+/g, ' ').trim();
  if (resolvedAnyToken && normalized.length > 0) {
    return normalized.slice(0, MAX_CONTENT_NAME_LENGTH);
  }
  return (fallbackName ?? '').trim().slice(0, MAX_CONTENT_NAME_LENGTH);
}
