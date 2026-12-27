import type { CmsPlugin } from '@cms/plugin-sdk';

export * from '@cms/plugin-sdk';
export * from '@cms/field-types';
export * from '@cms/validation';
export * from '@cms/richtext-ckeditor';
export { seoMetaPlugin, seoMetaTagsFieldType } from '@cms/plugin-seo-meta';
export {
  dispatchSignedRevalidationWebhook,
  signWebhookPayload,
  verifyWebhookSignature,
  webhookRevalidatorPlugin,
} from '@cms/plugin-webhook-revalidator';

/** Helper typé pour déclarer un plugin TheCmsProject réutilisable. */
export function definePlugin<TConfig = Record<string, unknown>>(
  plugin: CmsPlugin<TConfig>,
): CmsPlugin<TConfig> {
  return plugin;
}
