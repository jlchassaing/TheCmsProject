import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { DomainConflictError, ValidationError } from '../errors/domain-errors';
import { normalizeAliasPath, slugifyTitle } from './i18n/url-alias.service';
import { inspectAndProcessMediaBuffer, sanitizeDisplayFilename } from './media/media.service';
import { isSafeStorageKey } from './media/storage.adapter';
import { computeFieldDiff } from './versioning/versioning.service';
import { resolveWorkflowTransition } from './workflow/workflow.service';

describe('SECURITY & Core — M3 Versioning, i18n/301, Secure Media & Workflow', () => {
  describe('i18n URL Aliases (slugify & anti-traversal)', () => {
    it('normalizes Unicode titles into safe slugs and validates alias paths', () => {
      expect(slugifyTitle('Été à Paris : L’article #1 !')).toBe('ete-a-paris-l-article-1');
      expect(normalizeAliasPath('/Actualites/Mon-Article/')).toBe('/actualites/mon-article');
      expect(normalizeAliasPath('/')).toBe('/');
      expect(() => normalizeAliasPath('/../../etc/passwd')).toThrow(ValidationError);
      expect(() => normalizeAliasPath('/foo//bar')).toThrow(ValidationError);
      expect(() => normalizeAliasPath('/bad\u0000path')).toThrow(ValidationError);
    });
  });

  describe('Content Versioning Diff', () => {
    it('accurately detects added, removed, changed and unchanged fields', () => {
      const diff = computeFieldDiff(
        { title: 'Ancien titre', summary: 'Identique', obsolete: 'x' },
        { title: 'Nouveau titre', summary: 'Identique', body: '<p>Ajouté</p>' },
      );
      expect(diff).toEqual([
        { fieldIdentifier: 'body', changeType: 'added', before: null, after: '<p>Ajouté</p>' },
        { fieldIdentifier: 'obsolete', changeType: 'removed', before: 'x', after: null },
        {
          fieldIdentifier: 'summary',
          changeType: 'unchanged',
          before: 'Identique',
          after: 'Identique',
        },
        {
          fieldIdentifier: 'title',
          changeType: 'changed',
          before: 'Ancien titre',
          after: 'Nouveau titre',
        },
      ]);
    });
  });

  describe('Editorial Workflow State Machine', () => {
    it('enforces valid state transitions and mandatory comment on rejection', () => {
      expect(resolveWorkflowTransition('draft', 'submit').nextWorkflowState).toBe('in_review');
      expect(resolveWorkflowTransition('in_review', 'approve').nextWorkflowState).toBe('approved');
      expect(
        resolveWorkflowTransition('in_review', 'reject', 'Corriger les sources').nextWorkflowState,
      ).toBe('draft');
      expect(resolveWorkflowTransition('approved', 'publish').nextWorkflowState).toBe('published');

      // Rejet sans commentaire -> 422 ValidationError
      expect(() => resolveWorkflowTransition('in_review', 'reject', '')).toThrow(ValidationError);
      // Approuver un brouillon non soumis -> 409 DomainConflictError
      expect(() => resolveWorkflowTransition('draft', 'approve')).toThrow(DomainConflictError);
      // Publier une version archivée -> 409 DomainConflictError
      expect(() => resolveWorkflowTransition('archived', 'publish')).toThrow(DomainConflictError);
    });
  });

  describe('SECURITY — Media Upload Pipeline (Magic Bytes, SVG block, Sharp EXIF strip, Path Traversal)', () => {
    it('blocks path traversal keys and sanitizes display filenames', () => {
      expect(isSafeStorageKey('550e8400-e29b-41d4-a716-446655440000.png')).toBe(true);
      expect(isSafeStorageKey('550e8400-e29b-41d4-a716-446655440000_thumb_300.webp')).toBe(true);
      expect(isSafeStorageKey('../../etc/passwd')).toBe(false);
      expect(isSafeStorageKey('evil/nested.png')).toBe(false);
      expect(sanitizeDisplayFilename('../../etc/passwd.png')).toBe('passwd.png');
    });

    it('rejects SVG XSS payloads and spoofed .jpg files containing scripts', async () => {
      const svgXss = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
      await expect(inspectAndProcessMediaBuffer(svgXss, 'icon.svg')).rejects.toThrow(
        ValidationError,
      );

      const spoofedJpg = Buffer.from('<script>alert("xss")</script>');
      await expect(inspectAndProcessMediaBuffer(spoofedJpg, 'photo.jpg')).rejects.toThrow(
        ValidationError,
      );

      const plainTextSpoof = Buffer.from('just some plain text disguised as jpeg');
      await expect(inspectAndProcessMediaBuffer(plainTextSpoof, 'fake.jpg')).rejects.toThrow(
        ValidationError,
      );
    });

    it('re-encodes valid PNG images via sharp and generates WebP variants', async () => {
      const validPng = await sharp({
        create: { width: 640, height: 480, channels: 3, background: { r: 29, g: 78, b: 216 } },
      })
        .png()
        .toBuffer();

      const processed = await inspectAndProcessMediaBuffer(validPng, 'hero banner!!.png');
      expect(processed.kind).toBe('image');
      expect(processed.mimeType).toBe('image/png');
      expect(processed.width).toBe(640);
      expect(processed.height).toBe(480);
      expect(processed.displayFilename).toBe('hero_banner__.png');
      expect(processed.sha256Checksum).toHaveLength(64);
      expect(processed.variants.map((v) => v.variantName)).toEqual(['thumb_300', 'large_1200']);
      expect(processed.variants[0]?.width).toBe(300);
      expect(processed.variants[0]?.mimeType).toBe('image/webp');
    });
  });
});
