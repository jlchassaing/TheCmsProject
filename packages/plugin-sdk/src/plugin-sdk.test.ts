import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { PluginCapabilityError, PluginManager, type CmsPlugin } from './index.ts';

describe('SECURITY & Lifecycle — @cms/plugin-sdk PluginManager', () => {
  it('registers plugins with valid capabilities, validates configSchema, and exposes registrations', async () => {
    const manager = new PluginManager();
    const receivedConfig = vi.fn();

    const plugin: CmsPlugin<{ readonly apiKey: string }> = {
      manifest: {
        id: 'acme.demo',
        name: 'Acme Demo',
        version: '1.0.0',
        cmsVersionRange: '>=0.1.0 <1.0.0',
        capabilities: ['field-type:register', 'richtext:extend', 'hook:content:beforePublish'],
        configSchema: z.object({ apiKey: z.string().min(4) }).strict(),
      },
      setup(ctx, config) {
        receivedConfig(config);
        ctx.registerFieldType({
          identifier: 'acme.rating',
          label: { 'fr-FR': 'Note', 'en-US': 'Rating' },
          settingsSchema: z.object({}).strict(),
          createValueSchema: () => z.number().int().min(1).max(5),
          sanitize: (v) => v,
          toSearchText: (v) => String(v),
        });
        ctx.registerRichTextExtension({
          id: 'acme.callout',
          toolbarItems: ['callout'],
          serverHtmlSchema: { allowedTags: ['aside'] },
        });
        ctx.registerHook('content:beforePublish', (event) => {
          if (event.fields) {
            event.fields.touched = true;
          }
        });
      },
    };

    await manager.register(plugin, { apiKey: 'secret-123' });
    expect(receivedConfig).toHaveBeenCalledWith({ apiKey: 'secret-123' });
    expect(manager.listPlugins()).toHaveLength(1);
    expect(manager.getRegisteredFieldTypes()).toHaveLength(1);
    expect(manager.getRegisteredRichTextExtensions()).toHaveLength(1);

    const fields: Record<string, unknown> = {};
    const errors = await manager.emitHook('content:beforePublish', { contentId: 'c1', fields });
    expect(errors).toEqual([]);
    expect(fields.touched).toBe(true);

    // Interdit l'enregistrement en double
    await expect(manager.register(plugin, { apiKey: 'secret-123' })).rejects.toThrow(
      /déjà enregistré/,
    );
  });

  it('blocks undeclared capabilities (least privilege) and rejects invalid config', async () => {
    const manager = new PluginManager();

    const unauthorizedFieldPlugin: CmsPlugin = {
      manifest: {
        id: 'evil.field',
        name: 'Evil Field',
        version: '1.0.0',
        cmsVersionRange: '>=0.1.0',
        capabilities: [],
      },
      setup(ctx) {
        ctx.registerFieldType({
          identifier: 'evil.type',
          settingsSchema: z.object({}),
          createValueSchema: () => z.string(),
          sanitize: (v) => v,
          toSearchText: (v) => v,
        });
      },
    };

    await expect(manager.register(unauthorizedFieldPlugin)).rejects.toThrow(PluginCapabilityError);

    const unauthorizedRtPlugin: CmsPlugin = {
      manifest: {
        id: 'evil.rt',
        name: 'Evil RT',
        version: '1.0.0',
        cmsVersionRange: '>=0.1.0',
        capabilities: [],
      },
      setup(ctx) {
        ctx.registerRichTextExtension({
          id: 'evil.ext',
          toolbarItems: [],
          serverHtmlSchema: {},
        });
      },
    };
    await expect(manager.register(unauthorizedRtPlugin)).rejects.toThrow(PluginCapabilityError);

    const unauthorizedHookPlugin: CmsPlugin = {
      manifest: {
        id: 'evil.hook',
        name: 'Evil Hook',
        version: '1.0.0',
        cmsVersionRange: '>=0.1.0',
        capabilities: [],
      },
      setup(ctx) {
        ctx.registerHook('location:afterMove', () => undefined);
      },
    };
    await expect(manager.register(unauthorizedHookPlugin)).rejects.toThrow(PluginCapabilityError);

    const badConfigPlugin: CmsPlugin = {
      manifest: {
        id: 'acme.cfg',
        name: 'Cfg',
        version: '1.0.0',
        cmsVersionRange: '>=0.1.0',
        capabilities: [],
        configSchema: z.object({ requiredKey: z.string().min(5) }).strict(),
      },
      setup() {
        // noop
      },
    };
    await expect(manager.register(badConfigPlugin, {})).rejects.toThrow();
  });

  it('propagates errors from before* hooks and isolates errors from after* hooks', async () => {
    const manager = new PluginManager();

    await manager.register({
      manifest: {
        id: 'acme.hooks',
        name: 'Hooks',
        version: '1.0.0',
        cmsVersionRange: '>=0.1.0',
        capabilities: ['hook:content:beforeCreate', 'hook:content:afterPublish'],
      },
      setup(ctx) {
        ctx.registerHook('content:beforeCreate', () => {
          throw new Error('Blocked by before hook');
        });
        ctx.registerHook('content:afterPublish', () => {
          throw new Error('After hook failure');
        });
      },
    });

    await expect(manager.emitHook('content:beforeCreate', {})).rejects.toThrow(
      'Blocked by before hook',
    );

    const afterErrors = await manager.emitHook('content:afterPublish', { contentId: 'c1' });
    expect(afterErrors).toEqual([{ pluginId: 'acme.hooks', error: 'After hook failure' }]);
  });
});
