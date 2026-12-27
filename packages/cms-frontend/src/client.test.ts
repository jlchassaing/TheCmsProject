import { describe, expect, it, vi } from 'vitest';
import { createDeliveryClient, createWebBff } from './client.ts';
import { coreDefaultTheme, ThemeRegistry } from './themes.ts';

function mockJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('@cms/frontend — createDeliveryClient & createWebBff', () => {
  it('calls every Delivery API endpoint with proper query params and returns null on non-OK', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(mockJsonResponse({ site: { identifier: 'main' }, design: {} }))
      .mockResolvedValueOnce(
        mockJsonResponse({ kind: 'redirect', status: 301, targetPath: '/new' }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({ siteIdentifier: 'main', languageCode: 'fr-FR', root: null }),
      )
      .mockResolvedValueOnce(mockJsonResponse({ kind: 'content' }))
      .mockResolvedValueOnce(mockJsonResponse({ kind: 'content', isPreview: true }))
      .mockResolvedValueOnce(mockJsonResponse({}, false, 404));

    const client = createDeliveryClient({
      baseUrl: 'http://127.0.0.1:4000/',
      defaultSite: 'main',
      defaultLang: 'fr-FR',
      fetchImpl: fetchMock,
    });

    const cfg = await client.getSiteConfig();
    expect(cfg?.site.identifier).toBe('main');
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'http://127.0.0.1:4000/api/v1/delivery/sites/main/config',
    );

    const resolved = await client.resolvePath({ path: '/old' });
    expect(resolved).toEqual({ kind: 'redirect', status: 301, targetPath: '/new' });
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'http://127.0.0.1:4000/api/v1/delivery/resolve?path=%2Fold&site=main&lang=fr-FR',
    );

    await client.getNavigation({ maxDepth: 3 });
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      'http://127.0.0.1:4000/api/v1/delivery/navigation?site=main&lang=fr-FR&maxDepth=3',
    );

    await client.getLocation('loc-1');
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      'http://127.0.0.1:4000/api/v1/delivery/locations/loc-1?site=main&lang=fr-FR',
    );

    await client.resolvePreview('tok-123');
    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      'http://127.0.0.1:4000/api/v1/delivery/preview?token=tok-123',
    );

    expect(await client.resolvePath({ path: '/missing' })).toBeNull();
    expect(client.getMediaUrl('asset-1')).toBe(
      'http://127.0.0.1:4000/api/v1/delivery/media/asset-1',
    );
    expect(client.getMediaUrl('asset-1', 'thumb_300')).toBe(
      'http://127.0.0.1:4000/api/v1/delivery/media/asset-1?variant=thumb_300',
    );
  });

  it('aggregates page and navigation in createWebBff (content, preview, redirect, 404)', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      // 1. content + nav
      .mockResolvedValueOnce(mockJsonResponse({ kind: 'content', isPreview: false }))
      .mockResolvedValueOnce(
        mockJsonResponse({ site: { identifier: 'main' }, tree: { name: 'Accueil' } }),
      )
      // 2. preview + nav
      .mockResolvedValueOnce(mockJsonResponse({ kind: 'content', isPreview: true }))
      .mockResolvedValueOnce(mockJsonResponse({}, false, 404))
      // 3. redirect + nav
      .mockResolvedValueOnce(
        mockJsonResponse({ kind: 'redirect', status: 301, targetPath: '/dest' }),
      )
      .mockResolvedValueOnce(mockJsonResponse({}, false, 404))
      // 4. 404
      .mockResolvedValueOnce(mockJsonResponse({}, false, 404))
      .mockResolvedValueOnce(mockJsonResponse({}, false, 404));

    const bff = createWebBff({
      baseUrl: 'http://127.0.0.1:4000',
      fetchImpl: fetchMock,
    });

    const pageVm = await bff.getPageViewModel({ path: '/', site: 'main', lang: 'fr-FR' });
    expect(pageVm?.kind).toBe('page');
    if (pageVm?.kind === 'page') {
      expect(pageVm.navigation?.tree?.name).toBe('Accueil');
    }

    const previewVm = await bff.getPageViewModel({ path: '/', previewToken: 'signed-token' });
    expect(previewVm?.kind).toBe('page');
    if (previewVm?.kind === 'page') {
      expect(previewVm.page.isPreview).toBe(true);
      expect(previewVm.navigation).toBeNull();
    }

    const redirectVm = await bff.getPageViewModel({ path: '/old' });
    expect(redirectVm).toEqual({ kind: 'redirect', status: 301, targetPath: '/dest' });

    const missingVm = await bff.getPageViewModel({ path: '/404' });
    expect(missingVm).toBeNull();
  });

  it('re-exports coreDefaultTheme and ThemeRegistry cleanly', () => {
    const reg = new ThemeRegistry();
    reg.register(coreDefaultTheme);
    expect(reg.get('core.default')?.id).toBe('core.default');
  });
});
