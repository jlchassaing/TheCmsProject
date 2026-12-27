import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '@cms/shared-types';
import { ForbiddenError, UnauthorizedError } from '../errors/domain-errors';
import { AuthService } from '../modules/auth/auth.service';
import type { CmsDatabase } from '../db/client';
import type { ApiEnv } from '../config/env';
import type { AuditService } from './audit';
import {
  computeMovedPathAndDepth,
  parsePathIds,
  wouldCreateCycle,
} from '../modules/locations/location-tree.service';
import { sanitizeAuditMetadata } from './audit';
import {
  computeTotpAtCounter,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashPassword,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
  verifyTotpCode,
} from './crypto';
import { isValidModuleFunction } from './modules-registry';
import { PolicyDecisionPoint } from './pdp';

const TEST_AES_KEY = '0123456789abcdef'.repeat(4);
const TEST_JWT_SECRET = 'super_secure_jwt_signing_secret_for_tests_32chars';

describe('SECURITY — M1 Crypto, 2FA TOTP, JWT, RBAC/ABAC PDP, Audit & Tree Invariants', () => {
  describe('Argon2id passwords & AES-256-GCM encryption', () => {
    it('hashes and verifies passwords with Argon2id', async () => {
      const hash = await hashPassword('Correct-Horse-Battery-Staple-2026!');
      expect(hash).toContain('$argon2id$');
      expect(await verifyPassword(hash, 'Correct-Horse-Battery-Staple-2026!')).toBe(true);
      expect(await verifyPassword(hash, 'Wrong-Password-123!')).toBe(false);
    });

    it('encrypts secrets with AES-256-GCM and rejects tampered ciphertext', () => {
      const cipher = encryptSecret('JBSWY3DPEHPK3PXP', TEST_AES_KEY);
      expect(cipher.startsWith('v1:')).toBe(true);
      expect(decryptSecret(cipher, TEST_AES_KEY)).toBe('JBSWY3DPEHPK3PXP');

      const tampered = `${cipher.slice(0, -2)}${cipher.endsWith('ff') ? 'aa' : 'ff'}`;
      expect(() => decryptSecret(tampered, TEST_AES_KEY)).toThrow();
    });
  });

  describe('RFC 6238 TOTP 2FA & Recovery Codes', () => {
    it('verifies valid TOTP codes within ±1 step window and rejects invalid codes', () => {
      const secret = generateTotpSecret();
      const fixedNowMs = 1_760_000_000_000;
      const counter = Math.floor(fixedNowMs / 1000 / 30);

      const currentCode = computeTotpAtCounter(secret, counter);
      const previousCode = computeTotpAtCounter(secret, counter - 1);
      const staleCode = computeTotpAtCounter(secret, counter - 3);

      expect(verifyTotpCode(secret, currentCode, fixedNowMs)).toBe(true);
      expect(verifyTotpCode(secret, previousCode, fixedNowMs)).toBe(true);
      expect(verifyTotpCode(secret, staleCode, fixedNowMs)).toBe(false);
      expect(verifyTotpCode(secret, 'not-a-code', fixedNowMs)).toBe(false);

      const recovery = generateRecoveryCodes();
      expect(recovery.plainCodes).toHaveLength(10);
      expect(recovery.hashedCodes).toHaveLength(10);
      expect(new Set(recovery.plainCodes).size).toBe(10);
    });
  });

  describe('Access Token JWT', () => {
    it('signs and verifies valid JWTs and rejects altered tokens', async () => {
      const token = await signAccessToken(
        { userId: 'user-1', email: 'admin@cms.local', mfaVerified: true },
        TEST_JWT_SECRET,
        300,
      );
      const verified = await verifyAccessToken(token, TEST_JWT_SECRET);
      expect(verified.userId).toBe('user-1');
      expect(verified.mfaVerified).toBe(true);

      await expect(
        verifyAccessToken(token, 'wrong_secret_with_at_least_32_characters'),
      ).rejects.toThrow();
    });
  });

  describe('PolicyDecisionPoint (RBAC + ABAC par sous-arbre & anti-escalation)', () => {
    const pdp = new PolicyDecisionPoint();

    const scopedEditor: AuthenticatedActor = {
      userId: 'editor-1',
      email: 'editor@cms.local',
      mfaVerified: true,
      policies: [
        {
          module: 'content',
          action: 'edit',
          limitations: {
            subtreePaths: ['/1/2/'],
            contentTypes: ['article'],
            languages: ['fr-FR'],
          },
        },
        {
          module: 'location',
          action: 'move',
          limitations: { subtreePaths: ['/1/2/'] },
        },
      ],
    };

    it('denies by default when no policy matches', () => {
      expect(
        pdp.can(scopedEditor, {
          module: 'audit',
          action: 'read',
        }),
      ).toBe(false);
      expect(() => pdp.assertCan(scopedEditor, { module: 'role', action: 'manage' })).toThrow(
        ForbiddenError,
      );
    });

    it('enforces strict subtree prefix boundary (/1/2/ must NOT match /1/20/)', () => {
      expect(
        pdp.can(scopedEditor, {
          module: 'content',
          action: 'edit',
          resource: {
            locationPath: '/1/2/15/',
            contentType: 'article',
            language: 'fr-FR',
          },
        }),
      ).toBe(true);

      // SECURITY : /1/20/ commence par "/1/2" sans le slash final — DOIT être refusé !
      expect(
        pdp.can(scopedEditor, {
          module: 'content',
          action: 'edit',
          resource: {
            locationPath: '/1/20/99/',
            contentType: 'article',
            language: 'fr-FR',
          },
        }),
      ).toBe(false);

      // ContentType non autorisé -> refusé
      expect(
        pdp.can(scopedEditor, {
          module: 'content',
          action: 'edit',
          resource: {
            locationPath: '/1/2/15/',
            contentType: 'site_root',
            language: 'fr-FR',
          },
        }),
      ).toBe(false);
    });

    it('blocks privilege escalation via assertCanGrantPolicies', () => {
      // Peut déléguer un sous-périmètre plus restreint
      expect(() =>
        pdp.assertCanGrantPolicies(scopedEditor, [
          {
            module: 'content',
            action: 'edit',
            limitations: {
              subtreePaths: ['/1/2/15/'],
              contentTypes: ['article'],
              languages: ['fr-FR'],
            },
          },
        ]),
      ).not.toThrow();

      // NE PEUT PAS déléguer un sous-arbre parent (/1/) ou une action * non détenue
      expect(() =>
        pdp.assertCanGrantPolicies(scopedEditor, [
          { module: 'content', action: 'edit', limitations: { subtreePaths: ['/1/'] } },
        ]),
      ).toThrow(ForbiddenError);

      expect(() =>
        pdp.assertCanGrantPolicies(scopedEditor, [{ module: '*', action: '*' }]),
      ).toThrow(ForbiddenError);
    });
  });

  describe('Audit metadata sanitization', () => {
    it('recursively redacts sensitive keys before persisting audit_logs', () => {
      const cleaned = sanitizeAuditMetadata({
        action: 'user.updated',
        password: 'plain-password',
        nested: {
          refreshToken: 'secret-token',
          mfaSecret: 'BASE32SECRET',
          safeInfo: 'ok',
        },
      });
      expect(cleaned.password).toBe('[REDACTED]');
      expect((cleaned.nested as Record<string, unknown>).refreshToken).toBe('[REDACTED]');
      expect((cleaned.nested as Record<string, unknown>).mfaSecret).toBe('[REDACTED]');
      expect((cleaned.nested as Record<string, unknown>).safeInfo).toBe('ok');
    });
  });

  describe('Location Tree pure invariants', () => {
    it('parses materialized paths and detects hierarchy cycles accurately', () => {
      expect(parsePathIds('/1/2/15/42/')).toEqual([1n, 2n, 15n, 42n]);

      // Déplacer /1/2/ sous lui-même ou sous son descendant /1/2/15/ -> cycle !
      expect(wouldCreateCycle('/1/2/', '/1/2/')).toBe(true);
      expect(wouldCreateCycle('/1/2/', '/1/2/15/')).toBe(true);
      // Déplacer /1/2/ sous /1/20/ -> PAS un cycle !
      expect(wouldCreateCycle('/1/2/', '/1/20/')).toBe(false);

      const moved = computeMovedPathAndDepth('/1/2/15/42/', '/1/2/15/', '/1/9/15/', 0, 3);
      expect(moved).toEqual({ pathString: '/1/9/15/42/', depth: 3 });
    });
  });

  describe('Module / Function Permission Registry', () => {
    it('accepts valid module:function pairs including site:login and rejects unknown ones', () => {
      expect(isValidModuleFunction('*', '*')).toBe(true);
      expect(isValidModuleFunction('site', 'login')).toBe(true);
      expect(isValidModuleFunction('content', 'publish')).toBe(true);
      expect(isValidModuleFunction('media', 'upload')).toBe(true);
      expect(isValidModuleFunction('content', '*')).toBe(true);
      expect(isValidModuleFunction('*', 'read')).toBe(false);
      expect(isValidModuleFunction('unknown_module', 'read')).toBe(false);
      expect(isValidModuleFunction('content', 'nonexistent_fn')).toBe(false);
    });
  });

  describe('Anonymous user role (site:login scoped to content section, no session)', () => {
    const pdp = new PolicyDecisionPoint();
    const CONTENT_SECTION_ID = '00000000-0000-4000-8000-000000000001';
    const USERS_SECTION_ID = '00000000-0000-4000-8000-000000000002';

    const anonymousActor: AuthenticatedActor = {
      userId: 'anon-1',
      email: 'anonymous@cms.local',
      mfaVerified: false,
      isAnonymous: true,
      policies: [
        {
          module: 'site',
          action: 'login',
          limitations: { sectionIds: [CONTENT_SECTION_ID] },
        },
        {
          module: 'content',
          action: 'read',
          limitations: { sectionIds: [CONTENT_SECTION_ID] },
        },
      ],
    };

    it('allows site:login and content:read strictly within the content section', () => {
      expect(
        pdp.can(anonymousActor, {
          module: 'site',
          action: 'login',
          resource: { sectionId: CONTENT_SECTION_ID },
        }),
      ).toBe(true);

      expect(
        pdp.can(anonymousActor, {
          module: 'content',
          action: 'read',
          resource: { sectionId: CONTENT_SECTION_ID },
        }),
      ).toBe(true);

      // SECURITY : toute autre section (`users`) ou action d'écriture est strictement refusée
      expect(
        pdp.can(anonymousActor, {
          module: 'site',
          action: 'login',
          resource: { sectionId: USERS_SECTION_ID },
        }),
      ).toBe(false);

      expect(
        pdp.can(anonymousActor, {
          module: 'content',
          action: 'edit',
          resource: { sectionId: CONTENT_SECTION_ID },
        }),
      ).toBe(false);
    });

    it('strictly blocks AuthService.login() for the anonymous user so zero session is ever generated', async () => {
      const insertSpy = vi.fn();
      const recordSpy = vi.fn().mockResolvedValue(undefined);
      const fakeDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => [
                {
                  id: 'anon-user-id',
                  email: 'anonymous@cms.local',
                  displayName: 'Anonyme',
                  isActive: true,
                  isAnonymous: true,
                  passwordHash: 'unusable',
                  mfaEnabled: false,
                  failedLoginAttempts: 0,
                  lockedUntil: null,
                },
              ],
            }),
          }),
        }),
        insert: insertSpy,
      } as unknown as CmsDatabase;

      const fakeEnv = {
        JWT_SIGNING_SECRET: TEST_JWT_SECRET,
        DATA_ENCRYPTION_KEY_HEX: TEST_AES_KEY,
      } as unknown as ApiEnv;

      const authService = new AuthService(fakeDb, fakeEnv, {
        record: recordSpy,
      } as unknown as AuditService);

      await expect(
        authService.login(
          { email: 'anonymous@cms.local', password: 'any-password-123!' },
          { ip: '127.0.0.1', requestId: 'req-1' },
        ),
      ).rejects.toThrow(UnauthorizedError);

      expect(insertSpy).not.toHaveBeenCalled();
      expect(recordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'auth.anonymous_session_blocked',
          status: 'DENIED',
        }),
      );
    });
  });
});
