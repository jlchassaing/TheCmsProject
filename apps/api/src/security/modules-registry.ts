/**
 * Catalogue formel et extensible des Modules et Fonctions du CMS.
 *
 * Chaque fonctionnalité du CMS (et ultérieurement chaque plugin) est découpée en
 * `(module, function)` afin de permettre la composition fine de `Roles` et `Policies`
 * avec restrictions ABAC (sous-arbre de `Location`, `Section`, `ContentType`, langue, propriétaire).
 */

/** Définition d'un module fonctionnel et de ses actions autorisables. */
export interface CmsModulePermissionSpec {
  /** Identifiant technique du module (ex. `content`, `location`, `user`). */
  readonly module: string;
  /** Libellé lisible du module. */
  readonly label: string;
  /** Liste des fonctions (actions) déclarées par ce module. */
  readonly functions: readonly {
    readonly id: string;
    readonly label: string;
    readonly supportedLimitations: readonly (
      'subtreePaths' | 'contentTypes' | 'sectionIds' | 'languages' | 'ownerOnly'
    )[];
  }[];
}

/**
 * Catalogue officiel des modules et fonctions du cœur TheCmsProject.
 */
export const CORE_PERMISSION_MODULES: readonly CmsModulePermissionSpec[] = [
  {
    module: 'content',
    label: 'Contenus',
    functions: [
      {
        id: 'read',
        label: 'Lire les contenus',
        supportedLimitations: [
          'subtreePaths',
          'contentTypes',
          'sectionIds',
          'languages',
          'ownerOnly',
        ],
      },
      {
        id: 'create',
        label: 'Créer des contenus',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds', 'languages'],
      },
      {
        id: 'edit',
        label: 'Modifier des contenus',
        supportedLimitations: [
          'subtreePaths',
          'contentTypes',
          'sectionIds',
          'languages',
          'ownerOnly',
        ],
      },
      {
        id: 'publish',
        label: 'Publier des contenus',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds', 'languages'],
      },
      {
        id: 'delete',
        label: 'Supprimer des contenus',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds', 'ownerOnly'],
      },
    ],
  },
  {
    module: 'location',
    label: 'Arbre de Locations',
    functions: [
      {
        id: 'read',
        label: 'Parcourir les nœuds',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds'],
      },
      {
        id: 'create_child',
        label: 'Ajouter un nœud enfant / emplacement secondaire',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds'],
      },
      {
        id: 'move',
        label: 'Déplacer un sous-arbre',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds'],
      },
      {
        id: 'hide',
        label: 'Masquer / Réafficher un nœud',
        supportedLimitations: ['subtreePaths', 'sectionIds'],
      },
      {
        id: 'delete',
        label: 'Supprimer un nœud',
        supportedLimitations: ['subtreePaths', 'sectionIds'],
      },
    ],
  },
  {
    module: 'media',
    label: 'Médiathèque',
    functions: [
      {
        id: 'read',
        label: 'Consulter les médias',
        supportedLimitations: ['subtreePaths', 'sectionIds'],
      },
      {
        id: 'upload',
        label: 'Téléverser des médias (images, fichiers, vidéos)',
        supportedLimitations: ['subtreePaths', 'sectionIds'],
      },
      {
        id: 'delete',
        label: 'Supprimer des médias',
        supportedLimitations: ['subtreePaths', 'sectionIds', 'ownerOnly'],
      },
    ],
  },
  {
    module: 'user',
    label: 'Utilisateurs & Groupes',
    functions: [
      {
        id: 'read',
        label: 'Consulter les utilisateurs et groupes',
        supportedLimitations: ['subtreePaths'],
      },
      {
        id: 'manage',
        label: 'Créer et administrer les utilisateurs et groupes',
        supportedLimitations: ['subtreePaths'],
      },
    ],
  },
  {
    module: 'role',
    label: 'Rôles & Politiques',
    functions: [
      { id: 'read', label: 'Consulter les rôles et politiques', supportedLimitations: [] },
      {
        id: 'manage',
        label: 'Créer/modifier les rôles et les attribuer aux utilisateurs/groupes',
        supportedLimitations: [],
      },
    ],
  },
  {
    module: 'section',
    label: 'Sections',
    functions: [
      { id: 'read', label: 'Lister les sections', supportedLimitations: [] },
      {
        id: 'assign',
        label: 'Assigner une section à un contenu/sous-arbre',
        supportedLimitations: ['subtreePaths', 'sectionIds'],
      },
      { id: 'manage', label: 'Créer/modifier les sections', supportedLimitations: [] },
    ],
  },
  {
    module: 'content_type',
    label: 'Types de contenus',
    functions: [
      { id: 'read', label: 'Consulter les ContentTypes', supportedLimitations: [] },
      { id: 'manage', label: 'Créer et modifier les ContentTypes', supportedLimitations: [] },
    ],
  },
  {
    module: 'design',
    label: 'Designs & Thèmes',
    functions: [
      { id: 'read', label: 'Consulter les Designs et Thèmes', supportedLimitations: [] },
      { id: 'manage', label: 'Configurer les Designs hiérarchiques', supportedLimitations: [] },
    ],
  },
  {
    module: 'site',
    label: 'Sites (Multi-sites & Accès public)',
    functions: [
      {
        id: 'login',
        label: 'Accéder / lire un site public',
        supportedLimitations: ['sectionIds', 'subtreePaths', 'languages'],
      },
      { id: 'read', label: 'Consulter les sites', supportedLimitations: [] },
      {
        id: 'configure',
        label: 'Configurer les sites, domaines et Designs',
        supportedLimitations: [],
      },
    ],
  },
  {
    module: 'workflow',
    label: 'Workflow éditorial',
    functions: [
      {
        id: 'submit',
        label: 'Soumettre en revue',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds'],
      },
      {
        id: 'approve',
        label: 'Approuver / Rejeter une revue',
        supportedLimitations: ['subtreePaths', 'contentTypes', 'sectionIds'],
      },
    ],
  },
  {
    module: 'audit',
    label: 'Journal d’audit',
    functions: [
      { id: 'read', label: 'Consulter et exporter les journaux d’audit', supportedLimitations: [] },
    ],
  },
];

/**
 * Vérifie qu'une paire `(module, action)` correspond à un module et une fonction connus
 * (ou au joker `*` réservé aux politiques globales).
 *
 * @param module - Identifiant de module.
 * @param action - Identifiant de fonction.
 * @returns `true` si la paire est valide dans le registre.
 */
export function isValidModuleFunction(module: string, action: string): boolean {
  if (module === '*') {
    return action === '*';
  }
  const spec = CORE_PERMISSION_MODULES.find((m) => m.module === module);
  if (!spec) {
    return false;
  }
  if (action === '*') {
    return true;
  }
  return spec.functions.some((f) => f.id === action);
}
