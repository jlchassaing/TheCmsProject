import { describe, expect, it } from 'vitest';
import {
  createDefaultRichTextExtensionRegistry,
  resolveEffectiveToolbar,
  validateAndSanitizeRichTextHtml,
} from './index.ts';

describe('SECURITY & Extensibility — @cms/richtext-ckeditor', () => {
  const registry = createDefaultRichTextExtensionRegistry();

  it('blocks OWASP XSS injection vectors with injectionDetected = true', () => {
    const payloads = [
      '<p>Hi</p><script>alert(1)</script>',
      '<p><img src="x" onerror="alert(1)"></p>',
      '<p><a href="javascript:alert(document.cookie)">Click</a></p>',
      '<p><a href="  JaVaScRiPt:alert(1)">Click</a></p>',
      '<svg onload="alert(1)"></svg>',
      '<iframe src="https://evil.example"></iframe>',
      '<p onclick="evil()">Text</p>',
      '<a href="data:text/html,<script>alert(1)</script>">Bad</a>',
    ];

    for (const payload of payloads) {
      const result = validateAndSanitizeRichTextHtml(payload, { profile: 'full' }, registry);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.injectionDetected).toBe(true);
      }
    }
  });

  it('enforces per-field toolbar restrictions on the server (e.g. tables stripped when disabled)', () => {
    const htmlWithTable = '<p>Intro</p><table><tbody><tr><td>Cell 1</td></tr></tbody></table>';

    // Profil `standard` avec `insertTable` activé -> <table> conservé
    const allowed = validateAndSanitizeRichTextHtml(
      htmlWithTable,
      { profile: 'standard' },
      registry,
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.html).toContain('<table>');
      expect(allowed.html).toContain('<td>Cell 1</td>');
    }

    // Champ où `insertTable` est désactivé -> balises <table> retirées côté serveur !
    const restricted = validateAndSanitizeRichTextHtml(
      htmlWithTable,
      { profile: 'standard', disableToolbarItems: ['insertTable'] },
      registry,
    );
    expect(restricted.ok).toBe(true);
    if (restricted.ok) {
      expect(restricted.html).not.toContain('<table');
      expect(restricted.html).toContain('Cell 1');
    }
  });

  it('supports custom developer extensions (Callout & Custom Table classes) with strict server schema', () => {
    const toolbar = resolveEffectiveToolbar(
      { profile: 'standard', activeExtensions: ['core.callout', 'core.enhanced-table'] },
      registry,
    );
    expect(toolbar).toContain('insertCallout');
    expect(toolbar).toContain('insertTable');

    const html = `
      <div class="cms-callout cms-callout--info evil-class" data-cms-callout="info" style="color:red">
        <p>Info importante</p>
      </div>
      <table class="cms-table cms-table--striped bad-class">
        <tbody><tr><td colspan="2">Donnée</td></tr></tbody>
      </table>
    `;

    const res = validateAndSanitizeRichTextHtml(
      html,
      { profile: 'standard', activeExtensions: ['core.callout', 'core.enhanced-table'] },
      registry,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.html).toContain('class="cms-callout cms-callout--info"');
      expect(res.html).toContain('data-cms-callout="info"');
      expect(res.html).not.toContain('evil-class');
      expect(res.html).not.toContain('style=');
      expect(res.html).toContain('class="cms-table cms-table--striped"');
      expect(res.html).not.toContain('bad-class');
    }
  });

  it('forces rel="noopener noreferrer" on target="_blank" links', () => {
    const res = validateAndSanitizeRichTextHtml(
      '<p><a href="https://example.com" target="_blank">External</a></p>',
      { profile: 'minimal' },
      registry,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.html).toContain('target="_blank"');
      expect(res.html).toContain('rel="noopener noreferrer"');
    }
  });
});
