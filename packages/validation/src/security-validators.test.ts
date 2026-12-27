import { describe, expect, it } from 'vitest';
import {
  designPayloadSchema,
  designTokenOverridesSchema,
  isSafeDesignTokenValue,
  isSafePublicUrl,
  isSafeWebhookUrl,
  locationPathStringSchema,
} from './security-validators.ts';

describe('SECURITY — @cms/validation security validators', () => {
  describe('isSafePublicUrl (anti-XSS & anti-open-redirect)', () => {
    it('accepts safe protocols and internal relative paths', () => {
      expect(isSafePublicUrl('https://example.com/articles/1')).toBe(true);
      expect(isSafePublicUrl('http://localhost:3000/test')).toBe(true);
      expect(isSafePublicUrl('mailto:contact@example.com')).toBe(true);
      expect(isSafePublicUrl('tel:+33123456789')).toBe(true);
      expect(isSafePublicUrl('/fr/actualites/mon-article')).toBe(true);
    });

    it('rejects javascript:, vbscript:, data:, control chars, and protocol-relative URLs', () => {
      expect(isSafePublicUrl('javascript:alert(1)')).toBe(false);
      expect(isSafePublicUrl('  JaVaScRiPt:alert(1)  ')).toBe(false);
      expect(isSafePublicUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafePublicUrl('vbscript:msgbox(1)')).toBe(false);
      expect(isSafePublicUrl('file:///etc/passwd')).toBe(false);
      expect(isSafePublicUrl('//evil.example.com/phish')).toBe(false);
      expect(isSafePublicUrl('https://example.com/\u0000evil')).toBe(false);
    });
  });

  describe('designTokenOverridesSchema (anti-CSS Injection)', () => {
    it('accepts valid allowlisted Design Tokens', () => {
      const result = designTokenOverridesSchema.safeParse({
        'color-primary': '#0f4c81',
        'color-surface': 'oklch(0.98 0.01 240)',
        'radius-md': '0.5rem',
        'font-heading': '"Inter", sans-serif',
      });
      expect(result.success).toBe(true);
    });

    it('rejects unknown token keys', () => {
      const result = designTokenOverridesSchema.safeParse({
        'background-image': '#ffffff',
      });
      expect(result.success).toBe(false);
    });

    it('rejects CSS injection payloads (url, @import, braces, </style>)', () => {
      const payloads = [
        { 'color-primary': 'red; background: url(https://evil.test/leak)' },
        { 'color-primary': '#fff} body { display: none' },
        { 'font-sans': '"Inter"; @import url(https://evil.test/x.css)' },
        { 'radius-md': '4px</style><script>alert(1)</script>' },
        { 'color-primary': 'expression(alert(1))' },
      ];

      for (const payload of payloads) {
        expect(designTokenOverridesSchema.safeParse(payload).success).toBe(false);
      }
    });
  });

  describe('designPayloadSchema (strict mode anti-mass-assignment)', () => {
    it('rejects unknown properties to prevent mass assignment', () => {
      const result = designPayloadSchema.safeParse({
        identifier: 'corporate_design',
        target: 'site',
        themes: ['acme.corporate', 'core.default'],
        tokenOverrides: {},
        isSystem: true, // Champ privilégié injecté par le client
      });
      expect(result.success).toBe(false);
    });
  });

  describe('locationPathStringSchema', () => {
    it('validates materialized paths strictly', () => {
      expect(locationPathStringSchema.safeParse('/1/').success).toBe(true);
      expect(locationPathStringSchema.safeParse('/1/4/23/').success).toBe(true);
      expect(locationPathStringSchema.safeParse('/1/../etc/').success).toBe(false);
      expect(locationPathStringSchema.safeParse("'/1/' OR 1=1--").success).toBe(false);
    });
  });

  describe('isSafeWebhookUrl & isSafeDesignTokenValue (anti-SSRF & CSS)', () => {
    it('blocks IPv4/IPv6 loopback, RFC1918, CGNAT, and metadata addresses in webhook URLs', () => {
      const blockedUrls = [
        'https://127.0.0.1/hook',
        'https://10.0.0.1/hook',
        'https://172.16.5.1/hook',
        'https://192.168.1.10/hook',
        'https://169.254.169.254/latest/meta-data',
        'https://100.64.0.1/hook',
        'https://0.0.0.0/hook',
        'https://[::1]/hook',
        'https://[fc00::1]/hook',
        'https://[fe80::1]/hook',
      ];
      for (const u of blockedUrls) {
        expect(isSafeWebhookUrl(u)).toBe(false);
      }
      expect(isSafeWebhookUrl('https://8.8.8.8/hook')).toBe(true);
    });

    it('accepts public HTTPS URLs and blocks HTTP (by default), credentials, localhost, and private hosts', () => {
      expect(isSafeWebhookUrl('https://front.example.com/api/revalidate')).toBe(true);
      expect(isSafeWebhookUrl('http://front.example.com/api/revalidate', false)).toBe(false);
      expect(isSafeWebhookUrl('http://front.example.com/api/revalidate', true)).toBe(true);
      expect(isSafeWebhookUrl('https://user:pass@front.example.com/hook')).toBe(false);
      expect(isSafeWebhookUrl('https://localhost/hook')).toBe(false);
      expect(isSafeWebhookUrl('https://service.local/hook')).toBe(false);
      expect(isSafeWebhookUrl('https://metadata.google.internal/hook')).toBe(false);
      expect(isSafeWebhookUrl('not-a-url')).toBe(false);
    });

    it('validates font and spacing Design Token values and rejects overly long values', () => {
      expect(isSafeDesignTokenValue('font-mono', 'ui-monospace, monospace')).toBe(true);
      expect(isSafeDesignTokenValue('spacing-unit', '1.25rem')).toBe(true);
      expect(isSafeDesignTokenValue('radius-lg', '12px')).toBe(true);
      expect(isSafeDesignTokenValue('color-primary', 'x'.repeat(250))).toBe(false);
    });
  });
});
