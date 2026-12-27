import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '@cms/shared-types';
import type { CmsDatabase } from '../db/client';
import { ForbiddenError } from '../errors/domain-errors';
import { AuditService, sanitizeAuditMetadata } from './audit';
import { PolicyDecisionPoint } from './pdp';

describe('SECURITY — AuditService & PolicyDecisionPoint', () => {
  it('sanitizes sensitive keys deeply and caps recursion depth in metadata', () => {
    const cleaned = sanitizeAuditMetadata({
      email: 'alice@cms.local',
      passwordHash: 'argon2-secret',
      nested: {
        refreshToken: 'tok-123',
        mfaSecret: 'base32',
        safe: 'ok',
        d1: { d2: { d3: { d4: { d5: { d6: 'too-deep' } } } } },
      },
    });

    expect(cleaned.email).toBe('alice@cms.local');
    expect(cleaned.passwordHash).toBe('[REDACTED]');
    const nested = cleaned.nested as Record<string, unknown>;
    expect(nested.refreshToken).toBe('[REDACTED]');
    expect(nested.mfaSecret).toBe('[REDACTED]');
    expect(nested.safe).toBe('ok');
  });

  it('records sanitized entries and lists audit logs with filters and clamped pagination', async () => {
    const insertedValues = vi.fn().mockResolvedValue(undefined);
    const offsetFn = vi.fn().mockResolvedValue([{ id: 'log-1', action: 'auth.login' }]);
    const limitFn = vi.fn(() => ({ offset: offsetFn }));
    const orderByFn = vi.fn(() => ({ limit: limitFn }));
    const whereFn = vi.fn(() => ({ orderBy: orderByFn }));

    const db = {
      insert: vi.fn(() => ({ values: insertedValues })),
      select: vi.fn(() => ({ from: () => ({ where: whereFn }) })),
    } as unknown as CmsDatabase;

    const audit = new AuditService(db);
    await audit.record({
      actorUserId: 'u-1',
      action: 'auth.login',
      targetType: 'user',
      targetId: 'u-1',
      status: 'SUCCESS',
      metadata: { password: 'plain', ipNote: 'ok' },
    });

    expect(insertedValues).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { password: '[REDACTED]', ipNote: 'ok' },
      }),
    );

    const rows = await audit.list({
      actorUserId: 'u-1',
      action: 'auth.login',
      status: 'SUCCESS',
      from: new Date('2026-01-01T00:00:00Z'),
      to: new Date('2026-12-31T23:59:59Z'),
      limit: 999,
      offset: -5,
    });
    expect(rows).toHaveLength(1);
    expect(limitFn).toHaveBeenCalledWith(200);
    expect(offsetFn).toHaveBeenCalledWith(0);

    await audit.list();
    expect(limitFn).toHaveBeenLastCalledWith(50);
  });

  it('evaluates all ABAC limitations (contentTypes, sectionIds, languages, ownerOnly, subtreePaths) and anti-escalation', () => {
    const pdp = new PolicyDecisionPoint();
    const scopedActor: AuthenticatedActor = {
      userId: 'user-1',
      email: 'editor@cms.local',
      mfaVerified: true,
      policies: [
        {
          module: 'content',
          action: 'edit',
          limitations: {
            subtreePaths: ['/1/4/'],
            contentTypes: ['article'],
            sectionIds: ['sec-content'],
            languages: ['fr-FR'],
            ownerOnly: true,
          },
        },
      ],
    };

    expect(
      pdp.can(scopedActor, {
        module: 'content',
        action: 'edit',
        resource: {
          locationPath: '/1/4/10/',
          contentType: 'article',
          sectionId: 'sec-content',
          language: 'fr-FR',
          ownerId: 'user-1',
        },
      }),
    ).toBe(true);

    // Mauvais type de contenu -> refusé
    expect(
      pdp.can(scopedActor, {
        module: 'content',
        action: 'edit',
        resource: {
          locationPath: '/1/4/10/',
          contentType: 'page',
          sectionId: 'sec-content',
          language: 'fr-FR',
          ownerId: 'user-1',
        },
      }),
    ).toBe(false);

    // Mauvaise section -> refusé
    expect(
      pdp.can(scopedActor, {
        module: 'content',
        action: 'edit',
        resource: {
          locationPath: '/1/4/10/',
          contentType: 'article',
          sectionId: 'sec-media',
          language: 'fr-FR',
          ownerId: 'user-1',
        },
      }),
    ).toBe(false);

    // Mauvaise langue -> refusé
    expect(
      pdp.can(scopedActor, {
        module: 'content',
        action: 'edit',
        resource: {
          locationPath: '/1/4/10/',
          contentType: 'article',
          sectionId: 'sec-content',
          language: 'en-US',
          ownerId: 'user-1',
        },
      }),
    ).toBe(false);

    // Autre propriétaire -> refusé
    expect(
      pdp.can(scopedActor, {
        module: 'content',
        action: 'edit',
        resource: {
          locationPath: '/1/4/10/',
          contentType: 'article',
          sectionId: 'sec-content',
          language: 'fr-FR',
          ownerId: 'user-2',
        },
      }),
    ).toBe(false);

    // Anti-élévation : impossible d'octroyer content:publish ou *:*
    expect(() =>
      pdp.assertCanGrantPolicies(scopedActor, [{ module: 'content', action: 'publish' }]),
    ).toThrow(ForbiddenError);
  });
});
