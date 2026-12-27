import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { LocalizedTextMap } from '@cms/shared-types';

/** Langues supportées par l'interface d'administration. */
export type AdminLocale = 'fr-FR' | 'en-US';

export const ADMIN_LOCALES: readonly {
  readonly code: AdminLocale;
  readonly shortLabel: string;
  readonly label: string;
}[] = [
  { code: 'fr-FR', shortLabel: 'FR', label: 'Français' },
  { code: 'en-US', shortLabel: 'EN', label: 'English' },
];

/** Libellés traduits par défaut des 20 `FieldTypes` cœur (+ plugin SEO). */
export const DEFAULT_FIELD_TYPE_LABELS: Readonly<
  Record<string, Readonly<Record<AdminLocale, string>>>
> = {
  'core.text': { 'fr-FR': 'Texte court', 'en-US': 'Short text' },
  'core.textarea': { 'fr-FR': 'Texte long (multiligne)', 'en-US': 'Long text (multiline)' },
  'core.rich_text': { 'fr-FR': 'Texte riche (HTML)', 'en-US': 'Rich text (HTML)' },
  'core.slug': { 'fr-FR': 'Slug URL', 'en-US': 'URL Slug' },
  'core.image': { 'fr-FR': 'Image', 'en-US': 'Image' },
  'core.file': { 'fr-FR': 'Fichier', 'en-US': 'File' },
  'core.date': { 'fr-FR': 'Date', 'en-US': 'Date' },
  'core.datetime': { 'fr-FR': 'Date et heure', 'en-US': 'Date & time' },
  'core.integer': { 'fr-FR': 'Nombre entier', 'en-US': 'Integer' },
  'core.float': { 'fr-FR': 'Nombre décimal', 'en-US': 'Decimal number' },
  'core.boolean': { 'fr-FR': 'Booléen (Oui/Non)', 'en-US': 'Boolean (Yes/No)' },
  'core.select': { 'fr-FR': 'Liste déroulante', 'en-US': 'Selection list' },
  'core.email': { 'fr-FR': 'Adresse e-mail', 'en-US': 'Email address' },
  'core.url': { 'fr-FR': 'Lien / URL', 'en-US': 'Link / URL' },
  'core.color': { 'fr-FR': 'Couleur', 'en-US': 'Color' },
  'core.geo_point': { 'fr-FR': 'Coordonnées GPS', 'en-US': 'GPS Coordinates' },
  'core.json': { 'fr-FR': 'Données JSON', 'en-US': 'JSON Data' },
  'core.content_relation': { 'fr-FR': 'Relation vers un contenu', 'en-US': 'Content relation' },
  'core.location_relation': {
    'fr-FR': 'Relation vers un emplacement',
    'en-US': 'Location relation',
  },
  'core.repeater': { 'fr-FR': 'Liste répétable', 'en-US': 'Repeater list' },
  'seo.meta_tags': { 'fr-FR': 'Balises SEO (Meta)', 'en-US': 'SEO Meta Tags' },
};

const MESSAGES_FR = {
  // Shell & Navigation
  'app.titleSuffix': 'Back-office TheCmsProject',
  'app.loadingSession': 'Vérification de la session en cours…',
  'nav.group.tree': 'Arborescence',
  'nav.group.admin': 'Administration',
  'nav.content': 'Contenus',
  'nav.media': 'Médias',
  'nav.users': 'Utilisateurs',
  'nav.sites': 'Sites & Designs',
  'nav.contentTypes': 'Types de contenus',
  'nav.rbac': 'Rôles & Droits',
  'nav.audit': 'Journal d’audit',
  'nav.security': 'Sécurité / 2FA',
  'shell.skipMain': 'Aller au contenu principal',
  'shell.skipNav': 'Aller au menu principal',
  'shell.skipTree': 'Aller à l’arborescence',
  'shell.light': 'Clair',
  'shell.dark': 'Sombre',
  'shell.toLightAria': 'Activer le mode clair (actuellement mode sombre)',
  'shell.toDarkAria': 'Activer le mode sombre (actuellement mode clair)',
  'shell.languageAria': 'Choisir la langue de l’interface',
  'shell.themeLabel': 'Thème :',
  'shell.themeAria': 'Sélectionner le Design du Back-office',
  'shell.mfaActive': '2FA active',
  'shell.mfaInactive': '2FA inactive',
  'shell.logout': 'Déconnexion',
  'shell.footerA11y': 'Accessibilité :',
  'shell.footerA11yValue':
    'RGAA 4.1 Niveau AA (2 étoiles) · Navigation clavier & contrastes vérifiés',
  'shell.footerMode': 'Mode :',
  'shell.mainNavAria': 'Navigation principale',
  'shell.treeSidebarAria': 'Arborescence des contenus',
  'shell.collapseNav': 'Réduire le menu',
  'shell.expandNav': 'Agrandir le menu',

  // Common CRUD
  'common.back': 'Retour',
  'common.cancel': 'Annuler',
  'common.save': 'Enregistrer',
  'common.create': 'Créer',
  'common.edit': 'Éditer',
  'common.delete': 'Supprimer',
  'common.deleting': 'Suppression…',
  'common.confirmDelete': 'Confirmer la suppression',
  'common.remove': 'Retirer',
  'common.view': 'Consulter',
  'common.actions': 'Actions',
  'common.mainActionsAria': 'Actions principales',
  'common.requiredNotice': 'Les champs signalés par un astérisque (*) sont obligatoires.',
  'common.none': 'Aucun',
  'common.all': 'Tous',

  // Auth & 2FA
  'auth.loginTitle': 'TheCmsProject — Admin',
  'auth.email': 'Adresse e-mail',
  'auth.password': 'Mot de passe',
  'auth.totpOptional': 'Code 2FA TOTP (optionnel si 2FA non activée)',
  'auth.signIn': 'Se connecter',
  'auth.signingIn': 'Connexion en cours…',
  'auth.loginError': 'Connexion impossible.',
  'mfa.title': 'Sécurité du compte & 2FA (TOTP)',
  'mfa.subtitle':
    'Protégez votre compte Back-office avec un second facteur compatible RFC 6238 et 10 codes de secours chiffrés.',
  'mfa.regenerate': 'Régénérer un secret 2FA',
  'mfa.configure': 'Configurer la 2FA TOTP',
  'mfa.confirm': 'Confirmer l’activation',
  'mfa.activated': 'Authentification 2FA TOTP activée avec succès.',

  // Content Types
  'ct.title': 'Types de contenus',
  'ct.subtitle':
    'Cliquez sur un type de contenu pour l’éditer, gérer ses champs, ses libellés traduits et son modèle de nommage.',
  'ct.countBadge': '{count} types',
  'ct.newButton': 'Nouveau type de contenu',
  'ct.createTitle': 'Créer un type de contenu (ContentType)',
  'ct.editTitle': 'Éditer le type de contenu « {name} »',
  'ct.createDesc':
    'Définissez le schéma de champs, le modèle de nommage et la capacité Conteneur / Feuille.',
  'ct.editDesc':
    'Modifiez les libellés traduits, le modèle de nommage, la nature Conteneur/Feuille et les champs.',
  'ct.backToList': 'Retour aux types de contenus',
  'ct.tableAria': 'Liste des types de contenus',
  'ct.col.type': 'Type de contenu',
  'ct.col.identifier': 'Identifiant',
  'ct.col.nature': 'Nature',
  'ct.col.nameSchema': 'Modèle de nom',
  'ct.col.fields': 'Champs',
  'ct.col.contents': 'Contenus',
  'ct.col.allowedChildren': 'Enfants autorisés',
  'ct.deleteDisabledHint': 'Impossible de supprimer : {count} contenu(s) dépendent de ce type.',
  'ct.deleteDialogTitle': 'Supprimer le type de contenu « {name} » ?',
  'ct.deleteDialogMessage':
    'Aucun contenu ne dépend de ce type. Le type de contenu et ses définitions de champs seront supprimés définitivement.',
  'ct.deletedOk': 'Type de contenu « {id} » supprimé avec succès.',
  'ct.empty': 'Aucun type de contenu disponible.',
  'ct.identifierLabel': 'Identifiant technique (snake_case)',
  'ct.identifierReadonly': 'Identifiant technique',
  'ct.labelLocaleHeading': 'Langue des libellés édités :',
  'ct.nameLabel': 'Libellé ({locale})',
  'ct.nameSchemaLabel': 'Modèle de construction du nom de l’objet (optionnel)',
  'ct.nameSchemaPlaceholder': 'ex. <name|short_name> ou <first_name> <last_name>',
  'ct.nameSchemaHelp':
    'Combinez des champs (<champ1> <champ2>) ou utilisez « | » pour le conditionnel (<name|short_name> : utilise name sinon short_name). Cliquez sur un champ ci-dessous pour l’insérer :',
  'ct.natureLabel': 'Nature dans l’arbre :',
  'ct.container': 'Conteneur',
  'ct.leaf': 'Feuille',
  'ct.containerCheckbox': 'Conteneur (peut contenir d’autres contenus sous lui dans l’arbre)',
  'ct.switchToLeaf': 'Passer en Feuille',
  'ct.switchToContainer': 'Passer en Conteneur',
  'ct.allowedChildLabel':
    'Types enfants autorisés (optionnel, séparés par des virgules ; vide = tous)',
  'ct.fieldsLegend': 'Champs du type de contenu ({count})',
  'ct.noFields': 'Aucun champ défini pour ce type de contenu.',
  'ct.addField': 'Ajouter un champ',
  'ct.fieldRequired': 'Requis',
  'ct.fieldIdPlaceholder': 'identifiant_champ',
  'ct.fieldLabelPlaceholder': 'Libellé ({locale})',
  'ct.saveChanges': 'Enregistrer les modifications',
  'ct.createSubmit': 'Créer le type de contenu',
  'ct.createdOk': 'Type de contenu créé avec succès.',
  'ct.updatedOk': 'Type de contenu « {id} » enregistré avec succès.',
  'ct.switchedMsg': 'Type « {id} » passé en {mode}.',
  'ct.containerDesc': 'Conteneur (accepte des sous-contenus)',
  'ct.leafDesc': 'Feuille (ne peut pas contenir de sous-contenus)',

  // Tree & Content
  'tree.section.content': 'Contenus (Section content)',
  'tree.section.media': 'Médiathèque (Section media)',
  'tree.section.users': 'Utilisateurs & Groupes (Section users)',
  'tree.create.content': 'Nouveau contenu',
  'tree.create.media': 'Nouveau dossier / média',
  'tree.create.users': 'Nouveau groupe / utilisateur',
  'tree.loading': 'Chargement de l’arborescence…',
  'tree.uploadMedia': 'Téléverser un média',
  'tree.editVersions': 'Modifier / Versions',
  'tree.hide': 'Masquer',
  'tree.show': 'Réafficher',
  'tree.tab.preview': 'Aperçu',
  'tree.tab.versions': 'Versions, i18n & Workflow',
  'tree.tab.locations': 'Emplacements (Locations)',
  'tree.tab.aliases': 'URLs & Redirections 301',
  'tree.contentType': 'Type de contenu',
  'tree.contentName': 'Nom du contenu',
  'tree.contentNameAuto': 'Nom construit automatiquement ({schema})',
  'tree.contentNamePreview': 'Nom calculé :',
  'tree.contentNameFallbackHint': 'Laissez vide pour utiliser le modèle automatique.',
  'tree.saveDraft': 'Enregistrer le brouillon',
  'tree.addSecondary': 'Ajouter un emplacement secondaire',
  'tree.moveSubtree': 'Déplacer ce sous-arbre',
  'tree.leafNotice':
    'Ce type de contenu ({type}) est une feuille : il ne peut pas contenir d’éléments enfants dans l’arbre.',

  // Lifecycle (Versions / Workflow / Aliases / Media)
  'ver.history': 'Historique des versions ({count})',
  'ver.editDraft': 'Éditer le brouillon v{no}',
  'ver.createDraft': 'Créer & éditer un nouveau brouillon',
  'ver.restoreDraft': 'Restaurer en brouillon',
  'ver.submit': 'Soumettre en revue',
  'ver.approve': 'Approuver',
  'ver.reject': 'Rejeter',
  'ver.publishNow': 'Publier maintenant',
  'ver.saveSchedule': 'Enregistrer la programmation',
  'ver.computeDiff': 'Calculer le Diff',
  'ver.saveTranslation': 'Enregistrer la traduction ({lang})',
  'ver.addLanguage': 'Langue',
  'alias.title': 'URL Aliases & Redirections 301 ({count})',
  'alias.define': 'Définir une URL canonique',
  'alias.submit': 'Définir l’URL canonique (+301)',
  'media.uploadSubmit': 'Téléverser le média',
  'media.uploading': 'Téléversement en cours…',

  // Sites & Designs
  'sites.title': 'Sites, Designs & Plugins',
  'sites.subtitle':
    'Administrez le multi-sites, la hiérarchie des thèmes et les plugins actifs de la plateforme.',
  'sites.newSite': 'Nouveau site',
  'sites.newDesign': 'Nouveau Design',
  'sites.tab.sites': 'Sites',
  'sites.tab.designs': 'Designs hiérarchiques',
  'sites.tab.plugins': 'Plugins chargés',
  'sites.appliedDesign': 'Design appliqué :',

  // RBAC & Audit
  'rbac.title': 'Rôles, Groupes & Utilisateurs',
  'rbac.subtitle':
    'Gérez les permissions par modules/fonctions, les limitations ABAC et les attributions aux groupes (/1/2/) ou comptes.',
  'rbac.newRole': 'Nouveau rôle',
  'rbac.newUser': 'Nouvel utilisateur',
  'rbac.assignRole': 'Attribuer un rôle',
  'rbac.assign': 'Attribuer',
  'rbac.tab.roles': 'Rôles & Politiques',
  'rbac.tab.groups': 'Groupes (/1/2/)',
  'rbac.tab.users': 'Utilisateurs',
  'audit.title': 'Journal d’audit (append-only)',
  'audit.subtitle':
    'Traçabilité immuable des connexions, mutations RBAC, publications et blocages sécurité.',
  'audit.entriesBadge': '{count} entrées',
  'audit.filterStatus': 'Filtrer par statut :',
  'audit.allStatuses': 'Tous statuts',
} as const;

export type AdminMessageKey = keyof typeof MESSAGES_FR;

const MESSAGES_EN: Record<AdminMessageKey, string> = {
  // Shell & Navigation
  'app.titleSuffix': 'TheCmsProject Back-office',
  'app.loadingSession': 'Checking session…',
  'nav.group.tree': 'Content Tree',
  'nav.group.admin': 'Administration',
  'nav.content': 'Content',
  'nav.media': 'Media',
  'nav.users': 'Users',
  'nav.sites': 'Sites & Designs',
  'nav.contentTypes': 'Content Types',
  'nav.rbac': 'Roles & Permissions',
  'nav.audit': 'Audit Log',
  'nav.security': 'Security / 2FA',
  'shell.skipMain': 'Skip to main content',
  'shell.skipNav': 'Skip to main navigation',
  'shell.skipTree': 'Skip to content tree',
  'shell.light': 'Light',
  'shell.dark': 'Dark',
  'shell.toLightAria': 'Switch to light mode (currently dark mode)',
  'shell.toDarkAria': 'Switch to dark mode (currently light mode)',
  'shell.languageAria': 'Select interface language',
  'shell.themeLabel': 'Theme:',
  'shell.themeAria': 'Select Back-office Design',
  'shell.mfaActive': '2FA enabled',
  'shell.mfaInactive': '2FA disabled',
  'shell.logout': 'Log out',
  'shell.footerA11y': 'Accessibility:',
  'shell.footerA11yValue': 'RGAA 4.1 Level AA · Keyboard navigation & verified contrasts',
  'shell.footerMode': 'Mode:',
  'shell.mainNavAria': 'Main navigation',
  'shell.treeSidebarAria': 'Content tree',
  'shell.collapseNav': 'Collapse menu',
  'shell.expandNav': 'Expand menu',

  // Common CRUD
  'common.back': 'Back',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.create': 'Create',
  'common.edit': 'Edit',
  'common.delete': 'Delete',
  'common.deleting': 'Deleting…',
  'common.confirmDelete': 'Confirm deletion',
  'common.remove': 'Remove',
  'common.view': 'View',
  'common.actions': 'Actions',
  'common.mainActionsAria': 'Primary actions',
  'common.requiredNotice': 'Fields marked with an asterisk (*) are required.',
  'common.none': 'None',
  'common.all': 'All',

  // Auth & 2FA
  'auth.loginTitle': 'TheCmsProject — Admin',
  'auth.email': 'Email address',
  'auth.password': 'Password',
  'auth.totpOptional': '2FA TOTP code (optional if 2FA is not enabled)',
  'auth.signIn': 'Sign in',
  'auth.signingIn': 'Signing in…',
  'auth.loginError': 'Sign in failed.',
  'mfa.title': 'Account Security & 2FA (TOTP)',
  'mfa.subtitle':
    'Protect your Back-office account with RFC 6238 TOTP and 10 encrypted recovery codes.',
  'mfa.regenerate': 'Regenerate 2FA secret',
  'mfa.configure': 'Configure 2FA TOTP',
  'mfa.confirm': 'Confirm activation',
  'mfa.activated': '2FA TOTP authentication enabled successfully.',

  // Content Types
  'ct.title': 'Content Types',
  'ct.subtitle':
    'Click a content type to edit it, manage its fields, translated labels, and object naming pattern.',
  'ct.countBadge': '{count} types',
  'ct.newButton': 'New content type',
  'ct.createTitle': 'Create Content Type',
  'ct.editTitle': 'Edit Content Type “{name}”',
  'ct.createDesc':
    'Define the field schema, object naming pattern, and Container / Leaf capability.',
  'ct.editDesc':
    'Edit translated labels, object naming pattern, Container / Leaf nature, and fields.',
  'ct.backToList': 'Back to content types',
  'ct.tableAria': 'Content types list',
  'ct.col.type': 'Content Type',
  'ct.col.identifier': 'Identifier',
  'ct.col.nature': 'Nature',
  'ct.col.nameSchema': 'Name pattern',
  'ct.col.fields': 'Fields',
  'ct.col.contents': 'Contents',
  'ct.col.allowedChildren': 'Allowed children',
  'ct.deleteDisabledHint': 'Cannot delete: {count} content item(s) still use this type.',
  'ct.deleteDialogTitle': 'Delete content type “{name}”?',
  'ct.deleteDialogMessage':
    'No content items depend on this type. The content type and its field definitions will be permanently deleted.',
  'ct.deletedOk': 'Content type “{id}” deleted successfully.',
  'ct.empty': 'No content types available.',
  'ct.identifierLabel': 'Technical identifier (snake_case)',
  'ct.identifierReadonly': 'Technical identifier',
  'ct.labelLocaleHeading': 'Label translation language:',
  'ct.nameLabel': 'Label ({locale})',
  'ct.nameSchemaLabel': 'Object name pattern (optional)',
  'ct.nameSchemaPlaceholder': 'e.g. <name|short_name> or <first_name> <last_name>',
  'ct.nameSchemaHelp':
    'Combine fields (<field1> <field2>) or use “|” for conditional fallback (<name|short_name>: uses name, otherwise short_name). Click a field below to insert it:',
  'ct.natureLabel': 'Tree behavior:',
  'ct.container': 'Container',
  'ct.leaf': 'Leaf',
  'ct.containerCheckbox': 'Container (can contain child content items in the tree)',
  'ct.switchToLeaf': 'Switch to Leaf',
  'ct.switchToContainer': 'Switch to Container',
  'ct.allowedChildLabel': 'Allowed child types (optional, comma-separated; empty = all)',
  'ct.fieldsLegend': 'Content type fields ({count})',
  'ct.noFields': 'No fields defined for this content type.',
  'ct.addField': 'Add field',
  'ct.fieldRequired': 'Required',
  'ct.fieldIdPlaceholder': 'field_identifier',
  'ct.fieldLabelPlaceholder': 'Label ({locale})',
  'ct.saveChanges': 'Save changes',
  'ct.createSubmit': 'Create content type',
  'ct.createdOk': 'Content type created successfully.',
  'ct.updatedOk': 'Content type “{id}” saved successfully.',
  'ct.switchedMsg': 'Content type “{id}” switched to {mode}.',
  'ct.containerDesc': 'Container (accepts child items)',
  'ct.leafDesc': 'Leaf (cannot contain child items)',

  // Tree & Content
  'tree.section.content': 'Content (content section)',
  'tree.section.media': 'Media Library (media section)',
  'tree.section.users': 'Users & Groups (users section)',
  'tree.create.content': 'New content',
  'tree.create.media': 'New folder / media',
  'tree.create.users': 'New group / user',
  'tree.loading': 'Loading tree…',
  'tree.uploadMedia': 'Upload media',
  'tree.editVersions': 'Edit / Versions',
  'tree.hide': 'Hide',
  'tree.show': 'Unhide',
  'tree.tab.preview': 'Preview',
  'tree.tab.versions': 'Versions, i18n & Workflow',
  'tree.tab.locations': 'Locations',
  'tree.tab.aliases': 'URLs & 301 Redirects',
  'tree.contentType': 'Content type',
  'tree.contentName': 'Content name',
  'tree.contentNameAuto': 'Auto-built name ({schema})',
  'tree.contentNamePreview': 'Computed name:',
  'tree.contentNameFallbackHint': 'Leave empty to use the automatic pattern.',
  'tree.saveDraft': 'Save draft',
  'tree.addSecondary': 'Add secondary location',
  'tree.moveSubtree': 'Move subtree',
  'tree.leafNotice':
    'This content type ({type}) is a leaf: it cannot contain child items in the tree.',

  // Lifecycle
  'ver.history': 'Version history ({count})',
  'ver.editDraft': 'Edit draft v{no}',
  'ver.createDraft': 'Create & edit new draft',
  'ver.restoreDraft': 'Restore as draft',
  'ver.submit': 'Submit for review',
  'ver.approve': 'Approve',
  'ver.reject': 'Reject',
  'ver.publishNow': 'Publish now',
  'ver.saveSchedule': 'Save schedule',
  'ver.computeDiff': 'Compute Diff',
  'ver.saveTranslation': 'Save translation ({lang})',
  'ver.addLanguage': 'Language',
  'alias.title': 'URL Aliases & 301 Redirects ({count})',
  'alias.define': 'Set canonical URL',
  'alias.submit': 'Set canonical URL (+301)',
  'media.uploadSubmit': 'Upload media',
  'media.uploading': 'Uploading…',

  // Sites & Designs
  'sites.title': 'Sites, Designs & Plugins',
  'sites.subtitle': 'Manage multi-site roots, theme inheritance chains, and active plugins.',
  'sites.newSite': 'New site',
  'sites.newDesign': 'New Design',
  'sites.tab.sites': 'Sites',
  'sites.tab.designs': 'Hierarchical Designs',
  'sites.tab.plugins': 'Loaded Plugins',
  'sites.appliedDesign': 'Applied design:',

  // RBAC & Audit
  'rbac.title': 'Roles, Groups & Users',
  'rbac.subtitle':
    'Manage module/function policies, ABAC limitations, and group (/1/2/) or user assignments.',
  'rbac.newRole': 'New role',
  'rbac.newUser': 'New user',
  'rbac.assignRole': 'Assign role',
  'rbac.assign': 'Assign',
  'rbac.tab.roles': 'Roles & Policies',
  'rbac.tab.groups': 'Groups (/1/2/)',
  'rbac.tab.users': 'Users',
  'audit.title': 'Audit Log (append-only)',
  'audit.subtitle': 'Immutable trail of sign-ins, RBAC changes, publications, and security blocks.',
  'audit.entriesBadge': '{count} entries',
  'audit.filterStatus': 'Filter by status:',
  'audit.allStatuses': 'All statuses',
};

const CATALOGS: Record<AdminLocale, Record<AdminMessageKey, string>> = {
  'fr-FR': MESSAGES_FR,
  'en-US': MESSAGES_EN,
};

function readInitialLocale(): AdminLocale {
  try {
    const saved = window.localStorage.getItem('cms_ui_locale');
    if (saved === 'fr-FR' || saved === 'en-US') {
      return saved;
    }
    if (navigator.language?.toLowerCase().startsWith('en')) {
      return 'en-US';
    }
  } catch {
    // Stockage indisponible -> français par défaut
  }
  return 'fr-FR';
}

/**
 * Évalue côté client l'aperçu en direct d'un modèle `nameSchema` (ex. `<name|short_name>` ou `<first_name> <last_name>`).
 */
export function resolveNameSchemaPreview(
  nameSchema: string | undefined,
  fields: Readonly<Record<string, unknown>>,
): string {
  const schema = (nameSchema ?? '').trim();
  if (!schema) {
    return '';
  }
  let output = '';
  let resolvedAny = false;
  let i = 0;
  while (i < schema.length) {
    if (schema[i] === '<') {
      const closeIdx = schema.indexOf('>', i + 1);
      if (closeIdx === -1) {
        output += schema.slice(i);
        break;
      }
      const alternatives = schema
        .slice(i + 1, closeIdx)
        .split('|')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      let chosen = '';
      for (const ident of alternatives) {
        const val = fields[ident];
        let text = '';
        if (typeof val === 'string') {
          let out = '';
          let depth = 0;
          for (const ch of val) {
            if (ch === '<') {
              depth += 1;
              out += ' ';
            } else if (ch === '>') {
              if (depth > 0) depth -= 1;
              out += ' ';
            } else if (depth === 0) {
              out += ch;
            }
          }
          text = out.replace(/\s+/g, ' ').trim();
        } else if (typeof val === 'number' || typeof val === 'boolean') {
          text = String(val);
        } else if (val && typeof val === 'object') {
          const obj = val as Record<string, unknown>;
          for (const k of ['label', 'name', 'title', 'alt', 'filename']) {
            if (typeof obj[k] === 'string' && (obj[k] as string).trim().length > 0) {
              text = (obj[k] as string).trim();
              break;
            }
          }
        }
        if (text.length > 0) {
          chosen = text;
          resolvedAny = true;
          break;
        }
      }
      output += chosen;
      i = closeIdx + 1;
    } else {
      output += schema[i] ?? '';
      i += 1;
    }
  }
  const normalized = output.replace(/\s+/g, ' ').trim();
  return resolvedAny ? normalized : '';
}

export interface AdminI18nContextValue {
  readonly locale: AdminLocale;
  readonly setLocale: (next: AdminLocale) => void;
  readonly t: (key: AdminMessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly pickLocalized: (map: LocalizedTextMap | undefined, fallback: string) => string;
  readonly getFieldTypeLabel: (
    fieldTypeId: string,
    serverLabels?: Readonly<Record<string, Readonly<Record<string, string>>>>,
  ) => string;
}

const AdminI18nContext = createContext<AdminI18nContextValue | null>(null);

/** Fournisseur i18n du Back-office (`fr-FR` / `en-US`, persistance locale non sensible & `<html lang>` RGAA 8.3). */
export function AdminI18nProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const [locale, setLocaleState] = useState<AdminLocale>(readInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale.startsWith('en') ? 'en' : 'fr';
  }, [locale]);

  const setLocale = (next: AdminLocale): void => {
    setLocaleState(next);
    try {
      window.localStorage.setItem('cms_ui_locale', next);
    } catch {
      // Ignorer si le stockage local est bloqué
    }
  };

  const value = useMemo<AdminI18nContextValue>(() => {
    const catalog = CATALOGS[locale];
    const t: AdminI18nContextValue['t'] = (key, vars) => {
      let template = catalog[key] ?? MESSAGES_FR[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          template = template.replaceAll(`{${k}}`, String(v));
        }
      }
      return template;
    };

    const pickLocalized: AdminI18nContextValue['pickLocalized'] = (map, fallback) => {
      if (!map) return fallback;
      const direct = map[locale];
      if (direct && direct.trim().length > 0) return direct;
      const fr = map['fr-FR'];
      if (fr && fr.trim().length > 0) return fr;
      const en = map['en-US'];
      if (en && en.trim().length > 0) return en;
      const first = Object.values(map).find((v) => v && v.trim().length > 0);
      return first ?? fallback;
    };

    const getFieldTypeLabel: AdminI18nContextValue['getFieldTypeLabel'] = (
      fieldTypeId,
      serverLabels,
    ) => {
      const fromServer = serverLabels?.[fieldTypeId];
      if (fromServer) {
        return pickLocalized(fromServer, fieldTypeId);
      }
      const fromDefaults = DEFAULT_FIELD_TYPE_LABELS[fieldTypeId];
      if (fromDefaults) {
        return fromDefaults[locale] ?? fromDefaults['fr-FR'] ?? fieldTypeId;
      }
      return fieldTypeId;
    };

    return { locale, setLocale, t, pickLocalized, getFieldTypeLabel };
  }, [locale]);

  return <AdminI18nContext.Provider value={value}>{children}</AdminI18nContext.Provider>;
}

/** Hook consommant la langue et les helpers de traduction du Back-office. */
export function useAdminI18n(): AdminI18nContextValue {
  const ctx = useContext(AdminI18nContext);
  if (!ctx) {
    throw new Error('useAdminI18n doit être utilisé à l’intérieur de <AdminI18nProvider>.');
  }
  return ctx;
}
