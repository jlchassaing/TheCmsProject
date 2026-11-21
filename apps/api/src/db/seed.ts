import { fileURLToPath } from 'node:url';
import { hash } from '@node-rs/argon2';
import { eq, isNull } from 'drizzle-orm';
import { createDatabase, type CmsDatabase } from './client';
import {
  contents,
  contentTranslations,
  contentTypes,
  contentVersions,
  designs,
  fieldDefinitions,
  locations,
  policies,
  roles,
  sections,
  userRoles,
  users,
} from './schema/index';

/** Paramètres OWASP Argon2id utilisés pour le seed initial du Super Administrateur. */
const ARGON2_OPTIONS = {
  algorithm: 2, // Argon2id
  memoryCost: 65_536, // 64 MiB
  timeCost: 3,
  parallelism: 1,
} as const;

/** Options du script de seed initial. */
export interface SeedOptions {
  /** E-mail du Super Administrateur initial (obligatoire). */
  readonly adminEmail: string;
  /** Mot de passe initial du Super Administrateur (>= 12 caractères). */
  readonly adminPassword: string;
}

/**
 * Initialise de façon strictement idempotente les données systèmes indispensables :
 * - Sections (`standard`, `media`)
 * - Designs systèmes (`default_site`, `admin_design`)
 * - Rôles systèmes (`super_admin`, `editor`) et Super Administrateur initial
 * - ContentTypes de base (`folder`, `site_root`, `article`, `page`, `image`, `file`)
 * - Arbre initial des `Locations` : `/1/` (Racine), `/1/2/` (Sites), `/1/3/` (Médias)
 *
 * @security Exige un mot de passe Super Admin explicite d'au moins 12 caractères
 *           (aucun mot de passe faible par défaut en dur).
 * @param db - Instance Drizzle connectée à PostgreSQL.
 * @param options - Identifiants du Super Administrateur initial.
 */
export async function seedDatabase(db: CmsDatabase, options: SeedOptions): Promise<void> {
  if (options.adminPassword.length < 12) {
    throw new Error('Le mot de passe Super Admin doit contenir au moins 12 caractères.');
  }

  // 1. Sections de base
  await db
    .insert(sections)
    .values([
      { identifier: 'standard', name: 'Standard' },
      { identifier: 'media', name: 'Médias' },
    ])
    .onConflictDoNothing({ target: sections.identifier });

  const [standardSection] = await db
    .select()
    .from(sections)
    .where(eq(sections.identifier, 'standard'))
    .limit(1);
  const [mediaSection] = await db
    .select()
    .from(sections)
    .where(eq(sections.identifier, 'media'))
    .limit(1);
  if (!standardSection || !mediaSection) {
    throw new Error('Sections systèmes introuvables après insertion.');
  }

  // 2. Designs systèmes (thème par défaut + thème Back-office étendant core.default)
  await db
    .insert(designs)
    .values([
      {
        identifier: 'default_site',
        name: { 'fr-FR': 'Design Site par défaut', 'en-US': 'Default Site Design' },
        description: {
          'fr-FR': 'Design universel utilisant le thème core.default.',
        },
        target: 'site',
        themes: ['core.default'],
        tokenOverrides: {},
        isSystem: true,
      },
      {
        identifier: 'admin_design',
        name: { 'fr-FR': 'Design Back-office', 'en-US': 'Admin Design' },
        description: {
          'fr-FR': 'Design du Back-office étendant core.default via core.admin.',
        },
        target: 'admin',
        themes: ['core.admin', 'core.default'],
        tokenOverrides: {},
        isSystem: true,
      },
    ])
    .onConflictDoNothing({ target: designs.identifier });

  // 3. Rôles systèmes & politiques
  await db
    .insert(roles)
    .values([
      {
        identifier: 'super_admin',
        name: 'Super Administrateur',
        description: 'Accès intégral à la plateforme, aux sites, aux plugins et aux journaux.',
        isSystem: true,
      },
      {
        identifier: 'editor',
        name: 'Éditeur',
        description: 'Création et édition de contenus dans ses sous-arbres autorisés.',
        isSystem: true,
      },
    ])
    .onConflictDoNothing({ target: roles.identifier });

  const [superAdminRole] = await db
    .select()
    .from(roles)
    .where(eq(roles.identifier, 'super_admin'))
    .limit(1);
  if (!superAdminRole) {
    throw new Error('Rôle super_admin introuvable.');
  }

  const existingAdminPolicies = await db
    .select()
    .from(policies)
    .where(eq(policies.roleId, superAdminRole.id));
  if (existingAdminPolicies.length === 0) {
    await db.insert(policies).values({
      roleId: superAdminRole.id,
      module: '*',
      action: '*',
      limitations: {},
    });
  }

  // 4. Super Administrateur initial
  const normalizedEmail = options.adminEmail.trim().toLowerCase();
  const existingUsers = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  let adminUserId: string;
  if (existingUsers[0]) {
    adminUserId = existingUsers[0].id;
  } else {
    const passwordHash = await hash(options.adminPassword, ARGON2_OPTIONS);
    const [created] = await db
      .insert(users)
      .values({
        email: normalizedEmail,
        passwordHash,
        displayName: 'Super Administrateur',
        isActive: true,
      })
      .returning();
    if (!created) {
      throw new Error('Échec création utilisateur Super Admin.');
    }
    adminUserId = created.id;
  }

  await db
    .insert(userRoles)
    .values({ userId: adminUserId, roleId: superAdminRole.id })
    .onConflictDoNothing();

  // 5. ContentTypes de base
  await db
    .insert(contentTypes)
    .values([
      {
        identifier: 'folder',
        name: { 'fr-FR': 'Dossier', 'en-US': 'Folder' },
        isContainer: true,
      },
      {
        identifier: 'site_root',
        name: { 'fr-FR': 'Racine de site', 'en-US': 'Site Root' },
        isContainer: true,
      },
      {
        identifier: 'article',
        name: { 'fr-FR': 'Article', 'en-US': 'Article' },
        isContainer: false,
      },
      {
        identifier: 'page',
        name: { 'fr-FR': 'Page', 'en-US': 'Page' },
        isContainer: true,
      },
      {
        identifier: 'image',
        name: { 'fr-FR': 'Image', 'en-US': 'Image' },
        isContainer: false,
      },
      {
        identifier: 'file',
        name: { 'fr-FR': 'Fichier', 'en-US': 'File' },
        isContainer: false,
      },
    ])
    .onConflictDoNothing({ target: contentTypes.identifier });

  const [folderType] = await db
    .select()
    .from(contentTypes)
    .where(eq(contentTypes.identifier, 'folder'))
    .limit(1);
  const [articleType] = await db
    .select()
    .from(contentTypes)
    .where(eq(contentTypes.identifier, 'article'))
    .limit(1);
  if (!folderType || !articleType) {
    throw new Error('ContentTypes systèmes introuvables.');
  }

  await db
    .insert(fieldDefinitions)
    .values([
      {
        contentTypeId: folderType.id,
        identifier: 'name',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Nom', 'en-US': 'Name' },
        position: 0,
        isRequired: true,
        isTranslatable: true,
      },
      {
        contentTypeId: articleType.id,
        identifier: 'title',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Titre', 'en-US': 'Title' },
        position: 0,
        isRequired: true,
        isTranslatable: true,
      },
      {
        contentTypeId: articleType.id,
        identifier: 'summary',
        fieldType: 'core.textarea',
        label: { 'fr-FR': 'Chapô', 'en-US': 'Summary' },
        position: 1,
        isRequired: false,
        isTranslatable: true,
      },
      {
        contentTypeId: articleType.id,
        identifier: 'body',
        fieldType: 'core.rich_text',
        label: { 'fr-FR': 'Corps', 'en-US': 'Body' },
        position: 2,
        isRequired: true,
        isTranslatable: true,
        settings: { profile: 'standard' },
      },
    ])
    .onConflictDoNothing();

  // 6. Arbre initial des Locations (idempotent : vérifie si la racine existe déjà)
  const [existingRoot] = await db
    .select()
    .from(locations)
    .where(isNull(locations.parentId))
    .limit(1);

  if (!existingRoot) {
    const createFolderNode = async (
      name: string,
      sectionId: string,
      parent: { id: bigint; pathString: string; depth: number } | null,
    ): Promise<{ id: bigint; pathString: string; depth: number }> => {
      const [content] = await db
        .insert(contents)
        .values({
          contentTypeId: folderType.id,
          sectionId,
          ownerId: adminUserId,
          status: 'PUBLISHED',
          publishedAt: new Date(),
        })
        .returning();
      if (!content) {
        throw new Error(`Échec création contenu système ${name}.`);
      }

      const [version] = await db
        .insert(contentVersions)
        .values({
          contentId: content.id,
          versionNo: 1,
          status: 'PUBLISHED',
          workflowState: 'published',
          creatorId: adminUserId,
          changeNote: 'Initialisation système',
        })
        .returning();
      if (!version) {
        throw new Error(`Échec création version système ${name}.`);
      }

      await db.insert(contentTranslations).values({
        contentVersionId: version.id,
        languageCode: 'fr-FR',
        name,
        fields: { name },
      });

      const depth = parent ? parent.depth + 1 : 0;
      const [loc] = await db
        .insert(locations)
        .values({
          parentId: parent ? parent.id : null,
          contentId: content.id,
          pathString: '/pending/',
          depth,
        })
        .returning();
      if (!loc) {
        throw new Error(`Échec création location système ${name}.`);
      }

      const pathString = parent
        ? `${parent.pathString}${loc.id.toString()}/`
        : `/${loc.id.toString()}/`;
      await db.update(locations).set({ pathString }).where(eq(locations.id, loc.id));
      await db.update(contents).set({ mainLocationId: loc.id }).where(eq(contents.id, content.id));

      return { id: loc.id, pathString, depth };
    };

    const rootNode = await createFolderNode('Racine', standardSection.id, null);
    await createFolderNode('Sites', standardSection.id, rootNode);
    await createFolderNode('Médias', mediaSection.id, rootNode);
  }
}

/** Exécution CLI directe : `pnpm --filter @cms/api db:seed`. */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const databaseUrl = process.env.DATABASE_URL;
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@cms.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;

  if (!databaseUrl || !adminPassword) {
    console.error(
      'DATABASE_URL et SEED_ADMIN_PASSWORD (>= 12 caractères) sont requis pour le seed.',
    );
    process.exit(1);
  }

  const { pool, db } = createDatabase(databaseUrl);
  seedDatabase(db, { adminEmail, adminPassword })
    .then(async () => {
      console.log(`Seed terminé avec succès (Super Admin : ${adminEmail}).`);
      await pool.end();
    })
    .catch(async (error: unknown) => {
      console.error('Échec du seed :', error);
      await pool.end();
      process.exit(1);
    });
}
