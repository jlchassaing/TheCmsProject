import { describe, expect, it, vi } from 'vitest';
import { PluginCapabilityError, PluginManager, type CmsPlugin } from '@cms/plugin-sdk';
import { seoMetaPlugin, seoMetaTagsFieldType } from '@cms/plugin-seo-meta';
import {
  dispatchSignedRevalidationWebhook,
  signWebhookPayload,
  verifyWebhookSignature,
  webhookRevalidatorPlugin,
} from '@cms/plugin-webhook-revalidator';
import { designTokenOverridesSchema, isSafeWebhookUrl } from '@cms/validation';
import { ForbiddenError, UnauthorizedError } from '../errors/domain-errors';
import { orFallbackOnForbidden } from '../routes/admin.routes';
import {
  buildNavigationTree,
  isWithinSiteSubtree,
  signPreviewToken,
  verifyPreviewToken,
  type FlatNavigationNodeInput,
} from './delivery/delivery.service';
import { normalizeThemeChain } from './sites/site-design.service';

const SECRET = 'super_secure_test_signing_secret_minimum_32_bytes';

describe('SECURITY & UNIT — M4 Multi-sites Delivery, Designs, Plugins & Anti-SSRF', () => {
  describe('Delivery API subtree isolation & signed Preview Tokens (#18)', () => {
    it('strictly enforces site subtree boundaries (prevents cross-site IDOR /1/4/ vs /1/40/)', () => {
      expect(isWithinSiteSubtree('/1/4/', '/1/4/')).toBe(true);
      expect(isWithinSiteSubtree('/1/4/15/22/', '/1/4/')).toBe(true);
      expect(isWithinSiteSubtree('/1/40/1/', '/1/4/')).toBe(false);
      expect(isWithinSiteSubtree('/1/2/5/', '/1/4/')).toBe(false);
    });

    it('signs and verifies short-lived HMAC preview tokens and rejects tampering or expiry', () => {
      const token = signPreviewToken(
        {
          contentId: '11111111-1111-4111-8111-111111111111',
          versionNo: 3,
          languageCode: 'fr-FR',
          siteIdentifier: 'default',
        },
        SECRET,
        300,
      );

      const verified = verifyPreviewToken(token, SECRET);
      expect(verified.versionNo).toBe(3);
      expect(verified.languageCode).toBe('fr-FR');

      // Signature falsifiée
      const tampered = `${token.slice(0, -2)}AA`;
      expect(() => verifyPreviewToken(tampered, SECRET)).toThrow(UnauthorizedError);

      // Jeton expiré
      expect(() => verifyPreviewToken(token, SECRET, verified.exp + 10)).toThrow(UnauthorizedError);
    });

    it('builds hierarchical navigation tree and ordered routes while pruning orphan descendants', () => {
      const nodes: FlatNavigationNodeInput[] = [
        {
          id: 4n,
          parentId: 1n,
          publicId: 'root-uuid',
          name: 'Accueil',
          contentTypeIdentifier: 'site_root',
          isContainer: true,
          depth: 1,
          priority: 0,
          url: '/',
          alternateUrls: { 'fr-FR': '/', 'en-US': '/' },
        },
        {
          id: 10n,
          parentId: 4n,
          publicId: 'guide-uuid',
          name: 'Guides',
          contentTypeIdentifier: 'folder',
          isContainer: true,
          depth: 2,
          priority: 20,
          url: '/guides',
          alternateUrls: { 'fr-FR': '/guides' },
        },
        {
          id: 11n,
          parentId: 4n,
          publicId: 'arch-uuid',
          name: 'Architecture',
          contentTypeIdentifier: 'article',
          isContainer: false,
          depth: 2,
          priority: 10,
          url: '/architecture',
          alternateUrls: { 'fr-FR': '/architecture' },
        },
        {
          id: 12n,
          parentId: 10n,
          publicId: 'child-uuid',
          name: 'Démarrage',
          contentTypeIdentifier: 'article',
          isContainer: false,
          depth: 3,
          priority: 5,
          url: '/guides/demarrage',
          alternateUrls: { 'fr-FR': '/guides/demarrage' },
        },
        // Orphelin dont le parent (99n) a été filtré (brouillon, masqué ou interdit par le PDP)
        {
          id: 100n,
          parentId: 99n,
          publicId: 'orphan-uuid',
          name: 'Secret',
          contentTypeIdentifier: 'article',
          isContainer: false,
          depth: 3,
          priority: 1,
          url: '/secret',
          alternateUrls: { 'fr-FR': '/secret' },
        },
      ];

      const full = buildNavigationTree(nodes, 4n);
      expect(full.tree?.publicId).toBe('root-uuid');
      // Respecte l'ordre de priorité (Architecture priority 10 avant Guides priority 20)
      expect(full.tree?.children.map((c) => c.url)).toEqual(['/architecture', '/guides']);
      expect(full.tree?.children[1]?.children.map((c) => c.url)).toEqual(['/guides/demarrage']);
      // Liste plate en pré-ordre, sans jamais exposer le nœud orphelin
      expect(full.routes.map((r) => r.url)).toEqual([
        '/',
        '/architecture',
        '/guides',
        '/guides/demarrage',
      ]);

      // Limite de profondeur maxDepth = 1
      const shallow = buildNavigationTree(nodes, 4n, 1);
      expect(shallow.routes.map((r) => r.url)).toEqual(['/', '/architecture', '/guides']);
      expect(shallow.tree?.children[1]?.children).toEqual([]);

      // Racine absente -> arbre null et 0 route
      expect(buildNavigationTree(nodes, 999n)).toEqual({ tree: null, routes: [] });
    });

    it('Admin BFF degrades only on ForbiddenError and rethrows auth/system errors', async () => {
      await expect(
        orFallbackOnForbidden(async () => {
          throw new ForbiddenError('Accès refusé.');
        }, []),
      ).resolves.toEqual([]);

      await expect(
        orFallbackOnForbidden(async () => {
          throw new UnauthorizedError('Jeton expiré.');
        }, []),
      ).rejects.toThrow(UnauthorizedError);
    });
  });

  describe('Hierarchical Designs & CSS Injection Guard (#24)', () => {
    it('always places core.default as guaranteed final fallback in theme chains', () => {
      expect(normalizeThemeChain(['acme.corporate'])).toEqual(['acme.corporate', 'core.default']);
      expect(normalizeThemeChain(['core.default', 'acme.corporate', 'acme.corporate'])).toEqual([
        'acme.corporate',
        'core.default',
      ]);
    });

    it('rejects CSS injection payloads in Design tokenOverrides', () => {
      expect(designTokenOverridesSchema.safeParse({ 'color-primary': '#0f766e' }).success).toBe(
        true,
      );
      expect(
        designTokenOverridesSchema.safeParse({
          'color-primary': 'red; background: url(https://evil.example/exfil)',
        }).success,
      ).toBe(false);
      expect(
        designTokenOverridesSchema.safeParse({
          'unknown-token': '#ffffff',
        }).success,
      ).toBe(false);
    });
  });

  describe('Plugin SDK Capability Gating & Reference Plugins (#19)', () => {
    it('blocks a plugin attempting to register capabilities not declared in its manifest', async () => {
      const manager = new PluginManager();
      const roguePlugin: CmsPlugin = {
        manifest: {
          id: 'acme.rogue',
          name: 'Rogue Plugin',
          version: '0.1.0',
          cmsVersionRange: '>=0.1.0',
          capabilities: [],
        },
        setup(ctx) {
          ctx.registerFieldType(seoMetaTagsFieldType);
        },
      };

      await expect(manager.register(roguePlugin)).rejects.toThrow(PluginCapabilityError);
    });

    it('registers seo-meta plugin and sanitizes HTML/XSS in seo.meta_tags values', async () => {
      const manager = new PluginManager();
      await manager.register(seoMetaPlugin);

      expect(manager.getRegisteredFieldTypes().map((f) => f.identifier)).toContain('seo.meta_tags');
      const cleaned = seoMetaTagsFieldType.sanitize(
        {
          metaTitle: '<script>alert(1)</script>Mon Titre SEO',
          metaDescription: '<b>Description</b> propre',
          noIndex: false,
        },
        {},
      );
      expect(cleaned.metaTitle).toBe('alert(1)Mon Titre SEO');
      expect(cleaned.metaTitle).not.toContain('<script>');
      expect(cleaned.metaDescription).toBe('Description propre');
    });

    it('blocks SSRF webhook URLs (metadata cloud, loopback, private RFC1918) and verifies HMAC signatures', async () => {
      expect(isSafeWebhookUrl('https://front.example.com/api/revalidate')).toBe(true);
      expect(isSafeWebhookUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
      expect(isSafeWebhookUrl('https://127.0.0.1/admin')).toBe(false);
      expect(isSafeWebhookUrl('https://localhost:3000/api/revalidate')).toBe(false);
      expect(isSafeWebhookUrl('https://10.0.0.5/internal')).toBe(false);
      expect(isSafeWebhookUrl('https://192.168.1.10/hook')).toBe(false);
      expect(isSafeWebhookUrl('https://[::1]/hook')).toBe(false);
      expect(isSafeWebhookUrl('http://front.example.com/api/revalidate')).toBe(false);

      const manager = new PluginManager();
      await expect(
        manager.register(webhookRevalidatorPlugin, {
          endpointUrl: 'http://169.254.169.254/latest/meta-data/',
          signingSecret: SECRET,
        }),
      ).rejects.toThrow(/SSRF/i);

      // Envoi signé vérifiable en temps constant
      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      const res = await dispatchSignedRevalidationWebhook(
        {
          endpointUrl: 'https://front.example.com/api/revalidate',
          signingSecret: SECRET,
          fetchImpl: fetchSpy as unknown as typeof fetch,
        },
        { event: 'content:afterPublish', paths: ['/actualites'] },
      );
      expect(res.ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      const callInit = fetchSpy.mock.calls[0]?.[1] as {
        body: string;
        headers: Record<string, string>;
      };
      const ts = callInit.headers['X-Cms-Timestamp'] ?? '';
      const sig = callInit.headers['X-Cms-Signature'] ?? '';
      expect(sig).toBe(signWebhookPayload(callInit.body, ts, SECRET));
      expect(
        verifyWebhookSignature({
          rawBody: callInit.body,
          timestamp: ts,
          signature: sig,
          signingSecret: SECRET,
        }),
      ).toBe(true);
      expect(
        verifyWebhookSignature({
          rawBody: callInit.body,
          timestamp: ts,
          signature: `${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`,
          signingSecret: SECRET,
        }),
      ).toBe(false);
    });
  });
});
