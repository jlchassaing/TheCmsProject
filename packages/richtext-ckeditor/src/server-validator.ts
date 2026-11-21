import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { isSafePublicUrl } from '@cms/validation';
import {
  collectActiveServerSchemas,
  createDefaultRichTextExtensionRegistry,
  resolveEffectiveToolbar,
  type RichTextExtensionRegistry,
  type RichTextFieldSettings,
} from './profiles.ts';

type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type Element = DefaultTreeAdapterTypes.Element;

/**
 * Balises considérées comme vecteurs d'injection actifs (rejet immédiat `422` + audit log).
 */
const ACTIVE_XSS_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'form',
  'input',
  'button',
  'meta',
  'link',
  'base',
  'applet',
]);

/** Balises HTML auto-fermantes (void elements). */
const VOID_TAGS = new Set(['br', 'hr']);

/** Résultat structuré du validateur HTML5 serveur `validateAndSanitizeRichTextHtml`. */
export type RichTextValidationResult =
  | {
      readonly ok: true;
      /** HTML purifié, normalisé et strictement conforme à la liste blanche du champ. */
      readonly html: string;
    }
  | {
      readonly ok: false;
      /** `true` si un vecteur d'injection actif (`<script>`, `on*`, `javascript:`) a été détecté. */
      readonly injectionDetected: boolean;
      /** Liste lisible des motifs de sécurité bloqués. */
      readonly reasons: readonly string[];
    };

/** Échappe les caractères HTML spéciaux dans un nœud texte. */
function escapeHtmlText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Échappe les caractères spéciaux dans une valeur d'attribut HTML. */
function escapeHtmlAttr(value: string): string {
  return escapeHtmlText(value).replaceAll('"', '&quot;');
}

/**
 * Construit la liste blanche effective (balises, attributs, classes, validateurs)
 * en fonction exacte des boutons activés sur la `FieldDefinition` et des extensions.
 */
function buildEffectiveAllowlist(
  settings: RichTextFieldSettings,
  registry: RichTextExtensionRegistry,
): {
  allowedTags: Set<string>;
  allowedAttrs: Map<string, Set<string>>;
  allowedClasses: Map<string, Set<string>>;
  attrValidators: Map<string, (value: string) => boolean>;
} {
  const effectiveToolbar = resolveEffectiveToolbar(settings, registry);
  const buttons = new Set(effectiveToolbar);

  // Socle minimal toujours autorisé pour du texte structuré
  const allowedTags = new Set<string>(['p', 'br']);
  const allowedAttrs = new Map<string, Set<string>>();
  const allowedClasses = new Map<string, Set<string>>();
  const attrValidators = new Map<string, (value: string) => boolean>();

  const addAttrs = (tag: string, attrs: readonly string[]): void => {
    const set = allowedAttrs.get(tag) ?? new Set<string>();
    for (const a of attrs) set.add(a.toLowerCase());
    allowedAttrs.set(tag, set);
  };

  const addClasses = (tag: string, classes: readonly string[]): void => {
    const set = allowedClasses.get(tag) ?? new Set<string>();
    for (const c of classes) set.add(c);
    allowedClasses.set(tag, set);
  };

  // Correspondance stricte : bouton activé <-> balises HTML autorisées côté serveur
  if (buttons.has('bold')) {
    allowedTags.add('strong');
    allowedTags.add('b');
  }
  if (buttons.has('italic')) {
    allowedTags.add('em');
    allowedTags.add('i');
  }
  if (buttons.has('underline')) {
    allowedTags.add('u');
  }
  if (buttons.has('heading')) {
    allowedTags.add('h2');
    allowedTags.add('h3');
    allowedTags.add('h4');
  }
  if (buttons.has('bulletedList')) {
    allowedTags.add('ul');
    allowedTags.add('li');
  }
  if (buttons.has('numberedList')) {
    allowedTags.add('ol');
    allowedTags.add('li');
  }
  if (buttons.has('blockQuote')) {
    allowedTags.add('blockquote');
  }
  if (buttons.has('link')) {
    allowedTags.add('a');
    addAttrs('a', ['href', 'title', 'target', 'rel']);
  }
  if (buttons.has('insertTable')) {
    for (const t of ['figure', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption']) {
      allowedTags.add(t);
    }
    addAttrs('td', ['colspan', 'rowspan']);
    addAttrs('th', ['colspan', 'rowspan', 'scope']);
    addClasses('figure', ['table']);
  }

  // Fusionner les `serverHtmlSchema` des extensions actives
  const extSchemas = collectActiveServerSchemas(settings, effectiveToolbar, registry);
  for (const schema of extSchemas) {
    for (const tag of schema.allowedTags ?? []) {
      const lower = tag.toLowerCase();
      // SECURITY : une extension ne peut jamais autoriser une balise XSS active
      if (!ACTIVE_XSS_TAGS.has(lower)) {
        allowedTags.add(lower);
      }
    }
    for (const [tag, attrs] of Object.entries(schema.allowedAttributes ?? {})) {
      const safeAttrs = attrs.filter(
        (a) => !a.toLowerCase().startsWith('on') && a.toLowerCase() !== 'style',
      );
      addAttrs(tag.toLowerCase(), safeAttrs);
    }
    for (const [tag, classes] of Object.entries(schema.allowedClasses ?? {})) {
      addClasses(tag.toLowerCase(), classes);
    }
    for (const [attr, validator] of Object.entries(schema.attributeValidators ?? {})) {
      attrValidators.set(attr.toLowerCase(), validator);
    }
  }

  return { allowedTags, allowedAttrs, allowedClasses, attrValidators };
}

/**
 * Valide et purifie un fragment HTML issu de CKEditor 5 côté serveur à l'aide
 * d'un parseur HTML5 conforme (`parse5`) et d'une liste blanche générée dynamiquement
 * depuis la configuration du champ et les extensions actives.
 *
 * @security
 * - Rejette immédiatement (`ok: false, injectionDetected: true`) tout vecteur XSS actif
 *   (`<script>`, `<svg>`, `<iframe>`, `on*`, `javascript:`, `vbscript:`, `data:`).
 * - Supprime proprement toute balise/attribut/classe hors allowlist (ex. `<table>` lorsque
 *   `insertTable` est désactivé, ou balises Word `mso-*`).
 * - Force `rel="noopener noreferrer"` sur tout lien `target="_blank"`.
 * - Interdit les attributs `style` inline arbitraires.
 *
 * @param rawHtml - HTML brut soumis par le client.
 * @param settings - Configuration `FieldDefinition.settings` du champ `core.rich_text`.
 * @param registry - Registre des extensions CKEditor (par défaut : extensions officielles).
 * @returns Résultat validé avec HTML sûr, ou motifs de rejet sécurité.
 */
export function validateAndSanitizeRichTextHtml(
  rawHtml: string,
  settings: RichTextFieldSettings = {},
  registry: RichTextExtensionRegistry = createDefaultRichTextExtensionRegistry(),
): RichTextValidationResult {
  const maxLength = settings.maxLength ?? 100_000;
  if (rawHtml.length > maxLength) {
    return {
      ok: false,
      injectionDetected: false,
      reasons: [`Le contenu dépasse la longueur maximale autorisée (${maxLength} caractères).`],
    };
  }

  const allowlist = buildEffectiveAllowlist(settings, registry);
  const fragment = parseFragment(rawHtml);
  const injectionReasons: string[] = [];

  const serializeNode = (node: ChildNode): string => {
    if (node.nodeName === '#text' && 'value' in node) {
      return escapeHtmlText(node.value);
    }
    if (node.nodeName === '#comment') {
      // Supprimer silencieusement les commentaires HTML
      return '';
    }
    if (!('tagName' in node)) {
      return '';
    }

    const element = node as Element;
    const tag = element.tagName.toLowerCase();

    // SECURITY : détection immédiate des balises XSS actives
    if (ACTIVE_XSS_TAGS.has(tag)) {
      injectionReasons.push(`Balise dangereuse interdite : <${tag}>.`);
      return '';
    }

    // Inspecter les attributs même sur une balise non autorisée afin de détecter toute tentative XSS
    const serializedAttrs: string[] = [];
    const allowedTagAttrs = allowlist.allowedAttrs.get(tag) ?? new Set<string>();
    const allowedTagClasses = allowlist.allowedClasses.get(tag) ?? new Set<string>();
    let hasBlankTarget = false;

    for (const attr of element.attrs) {
      const name = attr.name.toLowerCase();
      const value = attr.value;

      // SECURITY : rejet immédiat de tout gestionnaire d'événement (`onclick`, `onerror`, ...)
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
        injectionReasons.push(`Attribut d'événement ou d'injection interdit : "${name}".`);
        continue;
      }

      // SECURITY : vérification stricte des protocoles URL sur `href` / `src`
      if (name === 'href' || name === 'src') {
        if (!isSafePublicUrl(value)) {
          injectionReasons.push(
            `Protocole ou URL interdit dans "${name}" : "${value.slice(0, 40)}".`,
          );
          continue;
        }
      }

      if (!allowlist.allowedTags.has(tag)) {
        continue;
      }

      if (name === 'class') {
        const safeClasses = value
          .split(/\s+/)
          .map((c) => c.trim())
          .filter((c) => c.length > 0 && allowedTagClasses.has(c));
        if (safeClasses.length > 0) {
          serializedAttrs.push(`class="${escapeHtmlAttr(safeClasses.join(' '))}"`);
        }
        continue;
      }

      if (!allowedTagAttrs.has(name)) {
        continue;
      }

      if (name === 'target') {
        if (value === '_blank') {
          hasBlankTarget = true;
          serializedAttrs.push('target="_blank"');
        }
        continue;
      }

      if (name === 'rel') {
        // Géré explicitement ci-dessous pour garantir `noopener noreferrer`
        continue;
      }

      const customValidator = allowlist.attrValidators.get(name);
      if (customValidator && !customValidator(value)) {
        continue;
      }

      serializedAttrs.push(`${name}="${escapeHtmlAttr(value)}"`);
    }

    if (hasBlankTarget) {
      serializedAttrs.push('rel="noopener noreferrer"');
    }

    const childrenHtml = element.childNodes.map(serializeNode).join('');

    // Si la balise n'est pas autorisée pour ce profil/champ, on conserve le texte interne proprement
    if (!allowlist.allowedTags.has(tag)) {
      return childrenHtml;
    }

    const attrStr = serializedAttrs.length > 0 ? ` ${serializedAttrs.join(' ')}` : '';
    if (VOID_TAGS.has(tag)) {
      return `<${tag}${attrStr}>`;
    }
    return `<${tag}${attrStr}>${childrenHtml}</${tag}>`;
  };

  const cleanHtml = fragment.childNodes.map(serializeNode).join('').trim();

  if (injectionReasons.length > 0) {
    return {
      ok: false,
      injectionDetected: true,
      reasons: injectionReasons,
    };
  }

  return { ok: true, html: cleanHtml };
}
