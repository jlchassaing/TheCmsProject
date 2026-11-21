import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hash } from '@node-rs/argon2';
import { and, eq, isNull } from 'drizzle-orm';
import { createDatabase, type CmsDatabase } from './client';
import {
  contents,
  contentTranslations,
  contentTypes,
  contentVersions,
  designs,
  fieldDefinitions,
  groupRoles,
  locations,
  policies,
  roles,
  sections,
  sites,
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
 * - **3 Sections systèmes** : `content` (Contenu), `users` (Utilisateurs), `media` (Médias)
 * - **Designs systèmes** : `default_site` (`['core.default']`), `admin_design` (`['core.admin', 'core.default']`)
 * - **ContentTypes systèmes** : `folder`, `site_root`, `article`, `page`, `image`, `file`, `video`, `user_group`, `user`
 * - **Rôles systèmes** : `super_admin` (`*:*`), `editor` (droits éditoriaux restreints au sous-arbre `/1/4/` et `/1/3/`),
 *   `anonymous` (`site:login`, `content:read`, `location:read` limités à la section `content`).
 * - **Topologie canonique des 4 nœuds racines** (traduits `fr-FR` et `en-US`) :
 *   - **Nœud 1** (`/1/`) : `folder` — `Racine` / `Root` (section `content`)
 *   - **Nœud 2** (`/1/2/`) : `user_group` — `Utilisateurs` / `Users` (section `users`)
 *   - **Nœud 3** (`/1/3/`) : `folder` — `Médias` / `Media` (section `media`, images/fichiers/vidéos)
 *   - **Nœud 4** (`/1/4/`) : `site_root` — `Contenu` / `Content` (section `content`, site par défaut)
 * - **Groupes d'utilisateurs initiaux** sous `/1/2/` : `Administrateurs` (`super_admin`),
 *   `Éditeurs` (`editor`) et `Anonyme` (`anonymous`, contenant l'utilisateur système `Anonyme`
 *   sans session qui gouverne la lecture publique du site web par défaut).
 *
 * @security Exige un mot de passe Super Admin explicite d'au moins 12 caractères.
 * @param db - Instance Drizzle connectée à PostgreSQL.
 * @param options - Identifiants du Super Administrateur initial.
 */
export async function seedDatabase(db: CmsDatabase, options: SeedOptions): Promise<void> {
  if (options.adminPassword.length < 12) {
    throw new Error('Le mot de passe Super Admin doit contenir au moins 12 caractères.');
  }

  // 1. Sections systèmes (distinction Contenu / Utilisateurs / Médias)
  await db
    .insert(sections)
    .values([
      { identifier: 'content', name: 'Contenu' },
      { identifier: 'users', name: 'Utilisateurs' },
      { identifier: 'media', name: 'Médias' },
    ])
    .onConflictDoNothing({ target: sections.identifier });

  const allSections = await db.select().from(sections);
  const sectionByIdent = new Map(allSections.map((s) => [s.identifier, s]));
  const contentSection = sectionByIdent.get('content');
  const usersSection = sectionByIdent.get('users');
  const mediaSection = sectionByIdent.get('media');
  if (!contentSection || !usersSection || !mediaSection) {
    throw new Error('Sections systèmes introuvables après insertion.');
  }

  // 2. Designs systèmes (thème par défaut + thème Back-office étendant core.default)
  await db
    .insert(designs)
    .values([
      {
        identifier: 'default_site',
        name: { 'fr-FR': 'Design Site par défaut', 'en-US': 'Default Site Design' },
        description: { 'fr-FR': 'Design universel utilisant le thème core.default.' },
        target: 'site',
        themes: ['core.default'],
        tokenOverrides: {},
        isSystem: true,
      },
      {
        identifier: 'admin_design',
        name: { 'fr-FR': 'Design Back-office', 'en-US': 'Admin Design' },
        description: { 'fr-FR': 'Design du Back-office étendant core.default via core.admin.' },
        target: 'admin',
        themes: ['core.admin', 'core.default'],
        tokenOverrides: {},
        isSystem: true,
      },
    ])
    .onConflictDoNothing({ target: designs.identifier });

  const [defaultSiteDesign] = await db
    .select()
    .from(designs)
    .where(eq(designs.identifier, 'default_site'))
    .limit(1);
  if (!defaultSiteDesign) {
    throw new Error('Design default_site introuvable.');
  }

  // 3. Rôles systèmes & politiques par module/fonction
  await db
    .insert(roles)
    .values([
      {
        identifier: 'super_admin',
        name: 'Super Administrateur',
        description: 'Accès intégral à tous les modules, fonctions et nœuds de l’arbre.',
        isSystem: true,
      },
      {
        identifier: 'editor',
        name: 'Éditeur',
        description: 'Gestion éditoriale limitée aux branches Contenu (/1/4/) et Médias (/1/3/).',
        isSystem: true,
      },
      {
        identifier: 'anonymous',
        name: 'Anonyme',
        description:
          'Accès public sans session au site web par défaut (module site:login et lecture limités à la section content).',
        isSystem: true,
      },
    ])
    .onConflictDoNothing({ target: roles.identifier });

  const [superAdminRole] = await db
    .select()
    .from(roles)
    .where(eq(roles.identifier, 'super_admin'))
    .limit(1);
  const [editorRole] = await db.select().from(roles).where(eq(roles.identifier, 'editor')).limit(1);
  const [anonymousRole] = await db
    .select()
    .from(roles)
    .where(eq(roles.identifier, 'anonymous'))
    .limit(1);
  if (!superAdminRole || !editorRole || !anonymousRole) {
    throw new Error('Rôles systèmes introuvables.');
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

  const existingEditorPolicies = await db
    .select()
    .from(policies)
    .where(eq(policies.roleId, editorRole.id));
  if (existingEditorPolicies.length === 0) {
    await db.insert(policies).values([
      {
        roleId: editorRole.id,
        module: 'content',
        action: '*',
        limitations: { subtreePaths: ['/1/4/', '/1/3/'] },
      },
      {
        roleId: editorRole.id,
        module: 'location',
        action: 'read',
        limitations: { subtreePaths: ['/1/'] },
      },
      {
        roleId: editorRole.id,
        module: 'location',
        action: 'create_child',
        limitations: { subtreePaths: ['/1/4/', '/1/3/'] },
      },
      {
        roleId: editorRole.id,
        module: 'media',
        action: 'upload',
        limitations: { subtreePaths: ['/1/3/'] },
      },
      {
        roleId: editorRole.id,
        module: 'content_type',
        action: 'read',
        limitations: {},
      },
    ]);
  }

  const existingAnonymousPolicies = await db
    .select()
    .from(policies)
    .where(eq(policies.roleId, anonymousRole.id));
  if (existingAnonymousPolicies.length === 0) {
    await db.insert(policies).values([
      {
        roleId: anonymousRole.id,
        module: 'site',
        action: 'login',
        limitations: { sectionIds: [contentSection.id] },
      },
      {
        roleId: anonymousRole.id,
        module: 'content',
        action: 'read',
        limitations: { sectionIds: [contentSection.id] },
      },
      {
        roleId: anonymousRole.id,
        module: 'location',
        action: 'read',
        limitations: { sectionIds: [contentSection.id] },
      },
    ]);
  }

  // 4. Compte Super Administrateur initial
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

  // 4b. Utilisateur système Anonyme (unique compte sans session permettant la lecture du site web)
  const anonymousEmail = 'anonymous@cms.local';
  const [existingAnonUser] = await db
    .select()
    .from(users)
    .where(eq(users.isAnonymous, true))
    .limit(1);

  let anonymousUserId: string;
  let anonymousUserContentId: string | null = existingAnonUser?.contentId ?? null;
  if (existingAnonUser) {
    anonymousUserId = existingAnonUser.id;
  } else {
    // SECURITY : mot de passe aléatoire jetable + isAnonymous=true bloque toute ouverture de session.
    const unusableHash = await hash(randomBytes(32).toString('hex'), ARGON2_OPTIONS);
    const [createdAnon] = await db
      .insert(users)
      .values({
        email: anonymousEmail,
        passwordHash: unusableHash,
        displayName: 'Anonyme',
        isActive: true,
        isAnonymous: true,
      })
      .returning();
    if (!createdAnon) {
      throw new Error('Échec création utilisateur système Anonyme.');
    }
    anonymousUserId = createdAnon.id;
  }

  // 5. ContentTypes de base (incluant `user_group`, `user`, `video`, `image`, `file`, `site_root`)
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
        identifier: 'user_group',
        name: { 'fr-FR': 'Groupe d’utilisateurs', 'en-US': 'User Group' },
        isContainer: true,
        allowedChildTypes: ['user_group', 'user'],
      },
      {
        identifier: 'user',
        name: { 'fr-FR': 'Utilisateur', 'en-US': 'User' },
        isContainer: false,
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
      {
        identifier: 'video',
        name: { 'fr-FR': 'Vidéo', 'en-US': 'Video' },
        isContainer: false,
      },
    ])
    .onConflictDoNothing({ target: contentTypes.identifier });

  const allTypes = await db.select().from(contentTypes);
  const typeByIdent = new Map(allTypes.map((ct) => [ct.identifier, ct]));
  const folderType = typeByIdent.get('folder')!;
  const siteRootType = typeByIdent.get('site_root')!;
  const userGroupType = typeByIdent.get('user_group')!;
  const userType = typeByIdent.get('user')!;
  const articleType = typeByIdent.get('article')!;
  const imageType = typeByIdent.get('image')!;
  const fileType = typeByIdent.get('file')!;
  const videoType = typeByIdent.get('video')!;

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
        contentTypeId: siteRootType.id,
        identifier: 'name',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Nom du site', 'en-US': 'Site Name' },
        position: 0,
        isRequired: true,
        isTranslatable: true,
      },
      {
        contentTypeId: userGroupType.id,
        identifier: 'name',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Nom du groupe', 'en-US': 'Group Name' },
        position: 0,
        isRequired: true,
        isTranslatable: true,
      },
      {
        contentTypeId: userType.id,
        identifier: 'display_name',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Nom affiché', 'en-US': 'Display Name' },
        position: 0,
        isRequired: true,
        isTranslatable: false,
      },
      {
        contentTypeId: userType.id,
        identifier: 'email',
        fieldType: 'core.email',
        label: { 'fr-FR': 'Adresse e-mail', 'en-US': 'Email' },
        position: 1,
        isRequired: true,
        isTranslatable: false,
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
      {
        contentTypeId: imageType.id,
        identifier: 'title',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Titre', 'en-US': 'Title' },
        position: 0,
        isRequired: true,
        isTranslatable: true,
      },
      {
        contentTypeId: imageType.id,
        identifier: 'image',
        fieldType: 'core.image',
        label: { 'fr-FR': 'Fichier image', 'en-US': 'Image file' },
        position: 1,
        isRequired: true,
        isTranslatable: false,
      },
      {
        contentTypeId: fileType.id,
        identifier: 'title',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Titre', 'en-US': 'Title' },
        position: 0,
        isRequired: true,
        isTranslatable: true,
      },
      {
        contentTypeId: fileType.id,
        identifier: 'file',
        fieldType: 'core.file',
        label: { 'fr-FR': 'Fichier', 'en-US': 'File' },
        position: 1,
        isRequired: true,
        isTranslatable: false,
      },
      {
        contentTypeId: videoType.id,
        identifier: 'title',
        fieldType: 'core.text',
        label: { 'fr-FR': 'Titre', 'en-US': 'Title' },
        position: 0,
        isRequired: true,
        isTranslatable: true,
      },
      {
        contentTypeId: videoType.id,
        identifier: 'video_file',
        fieldType: 'core.file',
        label: { 'fr-FR': 'Fichier vidéo', 'en-US': 'Video file' },
        position: 1,
        isRequired: false,
        isTranslatable: false,
      },
      {
        contentTypeId: videoType.id,
        identifier: 'external_url',
        fieldType: 'core.url',
        label: { 'fr-FR': 'URL vidéo externe', 'en-US': 'External video URL' },
        position: 2,
        isRequired: false,
        isTranslatable: false,
      },
    ])
    .onConflictDoNothing();

  // 6. Topologie canonique des 4 nœuds racines (1=Racine/Root, 2=Utilisateurs/Users, 3=Médias/Media, 4=Contenu/Content)
  const createSeedNode = async (params: {
    readonly contentTypeId: string;
    readonly sectionId: string;
    readonly nameFr: string;
    readonly nameEn: string;
    readonly fieldsFr: Record<string, unknown>;
    readonly fieldsEn: Record<string, unknown>;
    readonly parent: { id: bigint; pathString: string; depth: number } | null;
  }): Promise<{ id: bigint; contentId: string; pathString: string; depth: number }> => {
    const [content] = await db
      .insert(contents)
      .values({
        contentTypeId: params.contentTypeId,
        sectionId: params.sectionId,
        ownerId: adminUserId,
        status: 'PUBLISHED',
        publishedAt: new Date(),
      })
      .returning();
    if (!content) {
      throw new Error(`Échec création contenu système ${params.nameFr}.`);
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
      throw new Error(`Échec création version système ${params.nameFr}.`);
    }

    await db.insert(contentTranslations).values([
      {
        contentVersionId: version.id,
        languageCode: 'fr-FR',
        name: params.nameFr,
        fields: params.fieldsFr,
      },
      {
        contentVersionId: version.id,
        languageCode: 'en-US',
        name: params.nameEn,
        fields: params.fieldsEn,
      },
    ]);

    const depth = params.parent ? params.parent.depth + 1 : 0;
    const [loc] = await db
      .insert(locations)
      .values({
        parentId: params.parent ? params.parent.id : null,
        contentId: content.id,
        pathString: '/pending/',
        depth,
      })
      .returning();
    if (!loc) {
      throw new Error(`Échec création location système ${params.nameFr}.`);
    }

    const pathString = params.parent
      ? `${params.parent.pathString}${loc.id.toString()}/`
      : `/${loc.id.toString()}/`;
    await db.update(locations).set({ pathString }).where(eq(locations.id, loc.id));
    await db.update(contents).set({ mainLocationId: loc.id }).where(eq(contents.id, content.id));

    return { id: loc.id, contentId: content.id, pathString, depth };
  };

  const [existingRoot] = await db
    .select()
    .from(locations)
    .where(isNull(locations.parentId))
    .limit(1);

  let usersRootNode: { id: bigint; contentId: string; pathString: string; depth: number } | null =
    null;

  if (!existingRoot) {
    // Nœud 1 (/1/) : Racine / Root (folder, section content)
    const rootNode = await createSeedNode({
      contentTypeId: folderType.id,
      sectionId: contentSection.id,
      nameFr: 'Racine',
      nameEn: 'Root',
      fieldsFr: { name: 'Racine' },
      fieldsEn: { name: 'Root' },
      parent: null,
    });

    // Nœud 2 (/1/2/) : Utilisateurs / Users (user_group, section users)
    usersRootNode = await createSeedNode({
      contentTypeId: userGroupType.id,
      sectionId: usersSection.id,
      nameFr: 'Utilisateurs',
      nameEn: 'Users',
      fieldsFr: { name: 'Utilisateurs' },
      fieldsEn: { name: 'Users' },
      parent: rootNode,
    });

    // Nœud 3 (/1/3/) : Médias / Media (folder, section media)
    await createSeedNode({
      contentTypeId: folderType.id,
      sectionId: mediaSection.id,
      nameFr: 'Médias',
      nameEn: 'Media',
      fieldsFr: { name: 'Médias' },
      fieldsEn: { name: 'Media' },
      parent: rootNode,
    });

    // Nœud 4 (/1/4/) : Contenu / Content (site_root, section content)
    const contentRootNode = await createSeedNode({
      contentTypeId: siteRootType.id,
      sectionId: contentSection.id,
      nameFr: 'Contenu',
      nameEn: 'Content',
      fieldsFr: { name: 'Contenu' },
      fieldsEn: { name: 'Content' },
      parent: rootNode,
    });

    // Groupes d'utilisateurs initiaux sous /1/2/
    const adminsGroupNode = await createSeedNode({
      contentTypeId: userGroupType.id,
      sectionId: usersSection.id,
      nameFr: 'Administrateurs',
      nameEn: 'Administrators',
      fieldsFr: { name: 'Administrateurs' },
      fieldsEn: { name: 'Administrators' },
      parent: usersRootNode,
    });

    const editorsGroupNode = await createSeedNode({
      contentTypeId: userGroupType.id,
      sectionId: usersSection.id,
      nameFr: 'Éditeurs',
      nameEn: 'Editors',
      fieldsFr: { name: 'Éditeurs' },
      fieldsEn: { name: 'Editors' },
      parent: usersRootNode,
    });

    // Associer les rôles aux groupes d'utilisateurs (`group_roles`)
    await db
      .insert(groupRoles)
      .values([
        { groupContentId: adminsGroupNode.contentId, roleId: superAdminRole.id },
        { groupContentId: editorsGroupNode.contentId, roleId: editorRole.id },
      ])
      .onConflictDoNothing();

    // Contenu `user` du Super Administrateur dans le groupe `Administrateurs`
    const adminUserNode = await createSeedNode({
      contentTypeId: userType.id,
      sectionId: usersSection.id,
      nameFr: 'Super Administrateur',
      nameEn: 'Super Administrator',
      fieldsFr: { display_name: 'Super Administrateur', email: normalizedEmail },
      fieldsEn: { display_name: 'Super Administrator', email: normalizedEmail },
      parent: adminsGroupNode,
    });

    await db
      .update(users)
      .set({ contentId: adminUserNode.contentId })
      .where(eq(users.id, adminUserId));

    // Site par défaut pointant sur le nœud 4 (`site_root`) + design `default_site`
    await db
      .insert(sites)
      .values({
        identifier: 'default',
        name: 'Site principal',
        rootLocationId: contentRootNode.id,
        designId: defaultSiteDesign.id,
        hostnames: ['localhost', '127.0.0.1'],
        defaultLanguage: 'fr-FR',
        enabledLanguages: ['fr-FR', 'en-US'],
      })
      .onConflictDoNothing({ target: sites.identifier });
  } else {
    const [existingUsersRoot] = await db
      .select({
        id: locations.id,
        contentId: locations.contentId,
        pathString: locations.pathString,
        depth: locations.depth,
      })
      .from(locations)
      .innerJoin(contents, eq(locations.contentId, contents.id))
      .where(and(eq(locations.parentId, existingRoot.id), eq(contents.sectionId, usersSection.id)))
      .limit(1);
    usersRootNode = existingUsersRoot ?? null;
  }

  // 7. Groupe `Anonyme` + Utilisateur `Anonyme` sous `/1/2/` (idempotent même sur base existante)
  if (usersRootNode && !anonymousUserContentId) {
    const anonymousGroupNode = await createSeedNode({
      contentTypeId: userGroupType.id,
      sectionId: usersSection.id,
      nameFr: 'Anonyme',
      nameEn: 'Anonymous',
      fieldsFr: { name: 'Anonyme' },
      fieldsEn: { name: 'Anonymous' },
      parent: usersRootNode,
    });

    await db
      .insert(groupRoles)
      .values({ groupContentId: anonymousGroupNode.contentId, roleId: anonymousRole.id })
      .onConflictDoNothing();

    const anonymousUserNode = await createSeedNode({
      contentTypeId: userType.id,
      sectionId: usersSection.id,
      nameFr: 'Anonyme',
      nameEn: 'Anonymous',
      fieldsFr: { display_name: 'Anonyme', email: anonymousEmail },
      fieldsEn: { display_name: 'Anonymous', email: anonymousEmail },
      parent: anonymousGroupNode,
    });

    anonymousUserContentId = anonymousUserNode.contentId;
    await db
      .update(users)
      .set({ contentId: anonymousUserContentId })
      .where(eq(users.id, anonymousUserId));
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
