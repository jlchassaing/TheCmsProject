import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '@cms/shared-types';
import { createDefaultFieldTypeRegistry } from '@cms/field-types';
import type { CmsDatabase } from '../../db/client';
import { DomainConflictError, NotFoundError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import { PolicyDecisionPoint } from '../../security/pdp';
import { ContentTypeService, validateFieldDefinitions } from './content-type.service';
import { resolveContentName, validateContentTypeNameSchema } from './name-schema';

const adminActor: AuthenticatedActor = {
  userId: '00000000-0000-0000-0000-000000000001',
  email: 'admin@cms.local',
  mfaVerified: true,
  policies: [{ module: '*', action: '*' }],
};

describe('validateFieldDefinitions', () => {
  const registry = createDefaultFieldTypeRegistry();

  it('valide une liste de champs conformes', () => {
    const result = validateFieldDefinitions(registry, [
      {
        identifier: 'title',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Titre' },
        isRequired: true,
      },
      { identifier: 'body', fieldType: 'core.rich_text', label: { 'fr-FR': 'Corps' } },
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]?.identifier).toBe('title');
  });

  it('rejette les identifiants de champs dupliqués, les types inconnus et les settings invalides', () => {
    expect(() =>
      validateFieldDefinitions(registry, [
        { identifier: 'title', fieldType: 'core.text', label: { 'fr-FR': 'Titre' } },
        { identifier: 'title', fieldType: 'core.text', label: { 'fr-FR': 'Titre 2' } },
      ]),
    ).toThrow(ValidationError);

    expect(() =>
      validateFieldDefinitions(registry, [
        { identifier: 'custom', fieldType: 'unknown.type', label: { 'fr-FR': 'Inconnu' } },
      ]),
    ).toThrow(ValidationError);

    expect(() =>
      validateFieldDefinitions(registry, [
        {
          identifier: 'title',
          fieldType: 'core.text',
          label: { 'fr-FR': 'Titre' },
          settings: { maxLength: -10 },
        },
      ]),
    ).toThrow(ValidationError);
  });

  it('expose des libellés traduits FR/EN pour les 20 FieldTypes cœur', () => {
    const labels = registry.listLabels();
    for (const id of registry.listIdentifiers()) {
      expect(labels[id]?.['fr-FR']).toBeTruthy();
      expect(labels[id]?.['en-US']).toBeTruthy();
    }
  });
});

describe('nameSchema (validateContentTypeNameSchema & resolveContentName)', () => {
  it('résout un champ simple, une combinaison, un conditionnel <name|short_name> et types non-string', () => {
    expect(resolveContentName('<title>', { title: 'Bonjour' })).toBe('Bonjour');
    expect(
      resolveContentName('<first_name> <last_name>', { first_name: 'Ada', last_name: 'Lovelace' }),
    ).toBe('Ada Lovelace');
    expect(
      resolveContentName('<name|short_name>', { name: 'Nom complet', short_name: 'Court' }),
    ).toBe('Nom complet');
    expect(resolveContentName('<name|short_name>', { name: '   ', short_name: 'Court' })).toBe(
      'Court',
    );
    expect(
      resolveContentName('[<category>] <name|short_name>', {
        category: 'Actu',
        short_name: 'Lancement',
      }),
    ).toBe('[Actu] Lancement');
    expect(resolveContentName('<count> <active>', { count: 42, active: true })).toBe('42 true');
    expect(resolveContentName('<cover>', { cover: { alt: 'Photo une' } })).toBe('Photo une');
    expect(resolveContentName('<doc>', { doc: { label: 'Guide PDF' } })).toBe('Guide PDF');
    expect(resolveContentName('<empty_obj>', { empty_obj: { foo: 1 } }, 'Fallback')).toBe(
      'Fallback',
    );
  });

  it('retire les balises HTML et utilise le fallback si le schéma est vide ou non résolu', () => {
    expect(
      resolveContentName('<summary>', { summary: '<p>Titre <strong>riche</strong></p>' }),
    ).toBe('Titre riche');
    expect(resolveContentName('<name|short_name>', {}, 'Nom manuel')).toBe('Nom manuel');
    expect(resolveContentName('', { title: 'X' }, 'Manuel')).toBe('Manuel');
    expect(resolveContentName('<unclosed', { unclosed: 'X' }, 'Fallback')).toBe('Fallback');
  });

  it('valide la syntaxe et les champs référencés dans nameSchema', () => {
    expect(validateContentTypeNameSchema('', [])).toBeNull();
    expect(validateContentTypeNameSchema('<name|short_name>', ['name', 'short_name'])).toBeNull();
    expect(
      validateContentTypeNameSchema('<first_name> <last_name>', ['first_name', 'last_name']),
    ).toBeNull();
    expect(validateContentTypeNameSchema('<missing_field>', ['title'])).toContain('missing_field');
    expect(validateContentTypeNameSchema('<name|short_name', ['name', 'short_name'])).toContain(
      'non fermé',
    );
    expect(validateContentTypeNameSchema('bad>token', ['title'])).toContain('inattendu');
    expect(validateContentTypeNameSchema('<>', ['title'])).toContain('invalide');
    expect(validateContentTypeNameSchema('<a<b>>', ['a', 'b'])).toContain('invalide');
    expect(validateContentTypeNameSchema('<123bad>', ['123bad'])).toContain('invalide');
    expect(validateContentTypeNameSchema('texte sans champ', ['title'])).toContain('chevrons');
  });
});

describe('ContentTypeService (list, create, update, getByIdentifier, delete)', () => {
  it('liste les ContentTypes avec fields triés et contentCount agrégé', async () => {
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: vi.fn().mockResolvedValue([
            { id: 'ct-1', identifier: 'article', name: { 'fr-FR': 'Article' } },
            { id: 'ct-2', identifier: 'unused', name: { 'fr-FR': 'Inutilisé' } },
          ]),
        })
        .mockReturnValueOnce({
          from: vi.fn().mockResolvedValue([
            { id: 'f2', contentTypeId: 'ct-1', identifier: 'body', position: 2 },
            { id: 'f1', contentTypeId: 'ct-1', identifier: 'title', position: 0 },
          ]),
        })
        .mockReturnValueOnce({
          from: () => ({
            groupBy: vi.fn().mockResolvedValue([{ contentTypeId: 'ct-1', count: 5 }]),
          }),
        }),
    } as unknown as CmsDatabase;
    const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new ContentTypeService(
      db,
      new PolicyDecisionPoint(),
      createDefaultFieldTypeRegistry(),
      audit,
    );

    const list = await service.list(adminActor);
    expect(list).toHaveLength(2);
    expect(list[0]?.contentCount).toBe(5);
    expect(list[0]?.fields.map((f) => f.identifier)).toEqual(['title', 'body']);
    expect(list[1]?.contentCount).toBe(0);
  });

  it('crée un ContentType valide, rejette un nameSchema invalide ou un doublon', async () => {
    const insertFields = vi.fn().mockResolvedValue(undefined);
    const tx = {
      select: vi.fn().mockReturnValueOnce({
        from: () => ({
          where: () => ({ limit: vi.fn().mockResolvedValue([]) }),
        }),
      }),
      insert: vi
        .fn()
        .mockReturnValueOnce({
          values: () => ({
            returning: vi.fn().mockResolvedValue([{ id: 'ct-new', identifier: 'news' }]),
          }),
        })
        .mockReturnValueOnce({ values: insertFields }),
    };
    const db = {
      transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as CmsDatabase;
    const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new ContentTypeService(
      db,
      new PolicyDecisionPoint(),
      createDefaultFieldTypeRegistry(),
      audit,
    );

    const created = await service.create(adminActor, {
      identifier: 'news',
      name: { 'fr-FR': 'Actualité' },
      nameSchema: '<title>',
      fields: [{ identifier: 'title', fieldType: 'core.text', label: { 'fr-FR': 'Titre' } }],
    });
    expect(created.identifier).toBe('news');
    expect(insertFields).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'content_type.created' }),
    );

    // Rejet nameSchema référençant un champ inexistant
    await expect(
      service.create(adminActor, {
        identifier: 'bad_schema',
        name: { 'fr-FR': 'Bad' },
        nameSchema: '<unknown_field>',
        fields: [{ identifier: 'title', fieldType: 'core.text', label: { 'fr-FR': 'Titre' } }],
      }),
    ).rejects.toThrow(ValidationError);

    // Conflit doublon
    const txConflict = {
      select: vi.fn().mockReturnValueOnce({
        from: () => ({
          where: () => ({ limit: vi.fn().mockResolvedValue([{ id: 'existing' }]) }),
        }),
      }),
    };
    const dbConflict = {
      transaction: vi.fn(async (cb: (t: typeof txConflict) => Promise<unknown>) => cb(txConflict)),
    } as unknown as CmsDatabase;
    const conflictService = new ContentTypeService(
      dbConflict,
      new PolicyDecisionPoint(),
      createDefaultFieldTypeRegistry(),
      audit,
    );
    await expect(
      conflictService.create(adminActor, {
        identifier: 'news',
        name: { 'fr-FR': 'News' },
        fields: [],
      }),
    ).rejects.toThrow(DomainConflictError);
  });

  it('met à jour un ContentType (champs, nameSchema, conteneur) et récupère par identifiant', async () => {
    const deleteFieldsWhere = vi.fn().mockResolvedValue(undefined);
    const insertFieldsValues = vi.fn().mockResolvedValue(undefined);
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: () => ({
            where: () => ({
              limit: vi.fn().mockResolvedValue([
                {
                  id: 'ct-1',
                  identifier: 'article',
                  name: { 'fr-FR': 'Article' },
                  nameSchema: '',
                  isContainer: true,
                  allowedChildTypes: ['article'],
                },
              ]),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: () => ({
            where: vi
              .fn()
              .mockResolvedValue([
                { id: 'f1', contentTypeId: 'ct-1', identifier: 'short_name', position: 0 },
              ]),
          }),
        }),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: vi.fn().mockResolvedValue([
              {
                id: 'ct-1',
                identifier: 'article',
                name: { 'fr-FR': 'Article édité' },
                nameSchema: '<short_name>',
                isContainer: false,
                allowedChildTypes: null,
              },
            ]),
          }),
        }),
      })),
      delete: vi.fn(() => ({ where: deleteFieldsWhere })),
      insert: vi.fn(() => ({ values: insertFieldsValues })),
    };

    const db = {
      transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: () => ({
            where: () => ({
              limit: vi.fn().mockResolvedValue([{ id: 'ct-1', identifier: 'article' }]),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: () => ({
            where: vi.fn().mockResolvedValue([{ id: 'f1', identifier: 'title', position: 0 }]),
          }),
        })
        .mockReturnValueOnce({
          from: () => ({
            where: () => ({ limit: vi.fn().mockResolvedValue([]) }),
          }),
        }),
    } as unknown as CmsDatabase;

    const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new ContentTypeService(
      db,
      new PolicyDecisionPoint(),
      createDefaultFieldTypeRegistry(),
      audit,
    );

    const updated = await service.update(adminActor, 'article', {
      name: { 'fr-FR': 'Article édité' },
      nameSchema: '<short_name>',
      isContainer: false,
      fields: [
        { identifier: 'short_name', fieldType: 'core.text', label: { 'fr-FR': 'Nom court' } },
      ],
    });
    expect(updated.isContainer).toBe(false);
    expect(updated.allowedChildTypes).toBeNull();
    expect(deleteFieldsWhere).toHaveBeenCalledOnce();
    expect(insertFieldsValues).toHaveBeenCalledOnce();

    const found = await service.getByIdentifier(adminActor, 'article');
    expect(found.fields).toHaveLength(1);

    await expect(service.getByIdentifier(adminActor, 'missing')).rejects.toThrow(NotFoundError);
  });

  function makeDeleteService(
    existingRow: { id: string; identifier: string } | null,
    dependentCount: number,
    deleteError?: unknown,
  ) {
    const deleteWhere = deleteError
      ? vi.fn().mockRejectedValue(deleteError)
      : vi.fn().mockResolvedValue(undefined);
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce({
          from: () => ({
            where: () => ({
              limit: vi.fn().mockResolvedValue(existingRow ? [existingRow] : []),
            }),
          }),
        })
        .mockReturnValueOnce({
          from: () => ({
            where: vi.fn().mockResolvedValue([{ count: dependentCount }]),
          }),
        }),
      delete: vi.fn(() => ({ where: deleteWhere })),
    };
    const db = {
      transaction: vi.fn(async (cb: (t: typeof tx) => Promise<void>) => cb(tx)),
    } as unknown as CmsDatabase;
    const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new ContentTypeService(
      db,
      new PolicyDecisionPoint(),
      createDefaultFieldTypeRegistry(),
      audit,
    );
    return { service, tx, deleteWhere, audit };
  }

  it('refuse la suppression (DomainConflictError) si des contenus dépendent du ContentType ou sur contrainte FK 23503', async () => {
    const { service, tx } = makeDeleteService({ id: 'ct-1', identifier: 'article' }, 3);
    await expect(service.delete(adminActor, 'article')).rejects.toThrow(DomainConflictError);
    expect(tx.delete).not.toHaveBeenCalled();

    const fkRace = makeDeleteService({ id: 'ct-1', identifier: 'article' }, 0, { code: '23503' });
    await expect(fkRace.service.delete(adminActor, 'article')).rejects.toThrow(DomainConflictError);
  });

  it('supprime le ContentType et journalise l’audit quand aucun contenu n’en dépend', async () => {
    const { service, deleteWhere, audit } = makeDeleteService(
      { id: 'ct-2', identifier: 'unused_type' },
      0,
    );
    await expect(service.delete(adminActor, 'unused_type')).resolves.toBeUndefined();
    expect(deleteWhere).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'content_type.deleted', targetId: 'ct-2' }),
    );
  });

  it('lève NotFoundError si le ContentType à supprimer est introuvable', async () => {
    const { service } = makeDeleteService(null, 0);
    await expect(service.delete(adminActor, 'missing')).rejects.toThrow(NotFoundError);
  });
});
