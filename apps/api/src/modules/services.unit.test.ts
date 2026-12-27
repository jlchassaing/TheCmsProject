import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '@cms/shared-types';
import {
  buildMergedCkEditorExtensionConfig,
  collectActiveServerSchemas,
  createDefaultRichTextExtensionRegistry,
  resolveEffectiveToolbar,
} from '@cms/richtext-ckeditor';
import type { CmsDatabase } from '../db/client';
import {
  DomainConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../errors/domain-errors';
import type { AuditService } from '../security/audit';
import { PolicyDecisionPoint } from '../security/pdp';
import { slugifyTitle } from './i18n/url-alias.service';
import {
  computeMovedPathAndDepth,
  parsePathIds,
  wouldCreateCycle,
} from './locations/location-tree.service';
import { RbacService } from './rbac/rbac.service';
import { normalizeThemeChain, SiteDesignService } from './sites/site-design.service';
import { computeFieldDiff } from './versioning/versioning.service';
import { resolveWorkflowTransition } from './workflow/workflow.service';

describe('Core Pure Business Logic — Tree, Versioning, Workflow, i18n, RichText & Admin Preview', () => {
  it('computes materialized path helpers accurately (parsePathIds, wouldCreateCycle, computeMovedPathAndDepth)', () => {
    expect(parsePathIds('/1/4/23/')).toEqual([1n, 4n, 23n]);
    expect(wouldCreateCycle('/1/4/', '/1/4/23/')).toBe(true);
    expect(wouldCreateCycle('/1/4', '/1/4')).toBe(true);
    expect(wouldCreateCycle('/1/4/', '/1/40/')).toBe(false);
    expect(computeMovedPathAndDepth('/1/4/23/99/', '/1/4/23/', '/1/5/23/', 0, 3)).toEqual({
      pathString: '/1/5/23/99/',
      depth: 3,
    });
    expect(computeMovedPathAndDepth('/1/4/23/', '/1/4/23/', '/1/5/6/23/', 1, 2)).toEqual({
      pathString: '/1/5/6/23/',
      depth: 3,
    });
  });

  it('computes deterministic field diffs across added, removed, changed, and unchanged entries', () => {
    const diff = computeFieldDiff(
      { a: 'old', b: 'same', c: 'removed' },
      { a: 'new', b: 'same', d: 'added' },
    );
    expect(diff).toEqual([
      { fieldIdentifier: 'a', changeType: 'changed', before: 'old', after: 'new' },
      { fieldIdentifier: 'b', changeType: 'unchanged', before: 'same', after: 'same' },
      { fieldIdentifier: 'c', changeType: 'removed', before: 'removed', after: null },
      { fieldIdentifier: 'd', changeType: 'added', before: null, after: 'added' },
    ]);
  });

  it('slugifies accented titles cleanly and strips punctuation', () => {
    expect(slugifyTitle('L’été à Paris — Édition 2026 !')).toBe('l-ete-a-paris-edition-2026');
    expect(slugifyTitle('   ---   ')).toBe('item');
  });

  it('validates editorial workflow state transitions strictly', () => {
    expect(resolveWorkflowTransition('draft', 'submit').nextWorkflowState).toBe('in_review');
    expect(resolveWorkflowTransition('in_review', 'approve').nextWorkflowState).toBe('approved');
    expect(
      resolveWorkflowTransition('in_review', 'reject', 'Corriger le titre').nextWorkflowState,
    ).toBe('draft');
    expect(resolveWorkflowTransition('approved', 'publish').nextWorkflowState).toBe('published');
    expect(resolveWorkflowTransition('draft', 'publish').nextWorkflowState).toBe('published');
    expect(() => resolveWorkflowTransition('in_review', 'reject', '')).toThrow(ValidationError);
    expect(() => resolveWorkflowTransition('published', 'submit')).toThrow(DomainConflictError);
    expect(() => resolveWorkflowTransition('draft', 'approve')).toThrow(DomainConflictError);
    expect(() => resolveWorkflowTransition('draft', 'reject', 'note')).toThrow(DomainConflictError);
    expect(() => resolveWorkflowTransition('archived', 'publish')).toThrow(DomainConflictError);
  });

  it('resolves RichText toolbar profiles, merged CKEditor extension config, and table allowlist schemas', () => {
    const registry = createDefaultRichTextExtensionRegistry();
    const toolbar = resolveEffectiveToolbar(
      {
        profile: 'minimal',
        activeExtensions: ['core.callout', 'core.custom-table'],
        enableToolbarItems: ['insertTable'],
        disableToolbarItems: ['italic'],
      },
      registry,
    );
    expect(toolbar).toContain('insertTable');
    expect(toolbar).not.toContain('italic');

    const ckConfig = buildMergedCkEditorExtensionConfig(
      {
        profile: 'standard',
        activeExtensions: ['core.custom-table'],
        tableConfig: {
          contentToolbar: ['tableColumn', 'tableRow'],
          allowedClasses: ['cms-table-striped'],
        },
      },
      registry,
    );
    expect((ckConfig.table as { contentToolbar: string[] }).contentToolbar).toEqual([
      'tableColumn',
      'tableRow',
    ]);

    const schemas = collectActiveServerSchemas(
      {
        profile: 'standard',
        activeExtensions: ['core.callout'],
        tableConfig: { allowedClasses: ['cms-table-striped'] },
      },
      toolbar,
      registry,
    );
    expect(schemas.some((s) => s.allowedClasses?.table?.includes('cms-table-striped'))).toBe(true);
  });

  it('enforces RbacService createRole module validation, anti-escalation, and conflict detection', async () => {
    const adminActor: AuthenticatedActor = {
      userId: 'u-admin',
      email: 'admin@cms.local',
      mfaVerified: true,
      policies: [{ module: '*', action: '*' }],
    };
    const scopedActor: AuthenticatedActor = {
      userId: 'u-scoped',
      email: 'mgr@cms.local',
      mfaVerified: true,
      policies: [{ module: 'role', action: 'manage' }],
    };

    const insertPolicies = vi.fn().mockResolvedValue(undefined);
    const tx = {
      select: vi.fn().mockReturnValueOnce({
        from: () => ({ where: () => ({ limit: vi.fn().mockResolvedValue([]) }) }),
      }),
      insert: vi
        .fn()
        .mockReturnValueOnce({
          values: () => ({
            returning: vi.fn().mockResolvedValue([{ id: 'r-1', identifier: 'reviewer' }]),
          }),
        })
        .mockReturnValueOnce({ values: insertPolicies }),
    };
    const db = {
      transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as CmsDatabase;
    const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const rbac = new RbacService(db, new PolicyDecisionPoint(), audit);

    // Module inconnu -> ValidationError
    await expect(
      rbac.createRole(adminActor, {
        identifier: 'bad',
        name: 'Bad',
        policies: [{ module: 'nonexistent', action: 'read' }],
      }),
    ).rejects.toThrow(ValidationError);

    // Élévation de privilèges -> ForbiddenError
    await expect(
      rbac.createRole(scopedActor, {
        identifier: 'super',
        name: 'Super',
        policies: [{ module: 'content', action: 'publish' }],
      }),
    ).rejects.toThrow(ForbiddenError);

    // Création nominale
    const created = await rbac.createRole(adminActor, {
      identifier: 'reviewer',
      name: 'Reviewer',
      policies: [{ module: 'content', action: 'read' }],
    });
    expect(created.identifier).toBe('reviewer');
    expect(insertPolicies).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'role.created' }));
  });

  it('normalizes Design theme chains, blocks CSS injection tokens, and handles Design updates', async () => {
    expect(normalizeThemeChain(['acme.corporate', 'core.default', 'acme.corporate'])).toEqual([
      'acme.corporate',
      'core.default',
    ]);

    const adminActor: AuthenticatedActor = {
      userId: 'u-admin',
      email: 'admin@cms.local',
      mfaVerified: true,
      policies: [{ module: '*', action: '*' }],
    };

    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: () => ({ where: () => ({ limit: vi.fn().mockResolvedValue([]) }) }),
        })
        .mockReturnValueOnce({
          from: () => ({ where: () => ({ limit: vi.fn().mockResolvedValue([]) }) }),
        }),
      insert: vi.fn(() => ({
        values: () => ({
          returning: vi.fn().mockResolvedValue([{ id: 'd-1', identifier: 'brand' }]),
        }),
      })),
    } as unknown as CmsDatabase;
    const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const siteDesign = new SiteDesignService(db, new PolicyDecisionPoint(), audit);

    // Injection CSS -> ValidationError
    await expect(
      siteDesign.createDesign(adminActor, {
        identifier: 'evil',
        name: { 'fr-FR': 'Evil' },
        target: 'site',
        themes: ['core.default'],
        tokenOverrides: { 'color-primary': 'red; background:url(https://evil.test)' },
      }),
    ).rejects.toThrow(ValidationError);

    // Création valide
    const created = await siteDesign.createDesign(adminActor, {
      identifier: 'brand',
      name: { 'fr-FR': 'Brand' },
      target: 'site',
      themes: ['acme.corporate'],
      tokenOverrides: { 'color-primary': '#0f766e' },
    });
    expect(created?.identifier).toBe('brand');

    // Mise à jour sur Design inexistant -> NotFoundError
    await expect(
      siteDesign.updateDesign(adminActor, 'missing', { themes: ['core.default'] }),
    ).rejects.toThrow(NotFoundError);
  });
});
