/**
 * Types de domaine fondamentaux de TheCmsProject.
 *
 * Modélise la séparation Content / Location en arbre de nœuds, le versioning,
 * le multi-langue, les politiques RBAC/ABAC, les Sites et les Designs/Thèmes.
 */

/** Statut global d'un `Content` dans le dépôt. */
export type ContentStatus = 'DRAFT' | 'PUBLISHED' | 'TRASHED';

/** Statut immuable ou évolutif d'une `ContentVersion`. */
export type ContentVersionStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED';

/** Direction de tri des `Locations` enfants. */
export type SortOrder = 'ASC' | 'DESC';

/** Critère de tri supporté sur les enfants d'une `Location`. */
export type LocationSortField = 'priority' | 'published_at' | 'modified_at' | 'name';

/** Map d'étiquettes localisées indexées par code langue BCP 47 (ex. `fr-FR`). */
export type LocalizedTextMap = Readonly<Record<string, string>>;

/**
 * Représentation externe d'une `Location` (nœud de l'arbre hiérarchique).
 *
 * @security Expose exclusivement `publicId` (UUID) et jamais l'identifiant
 *           interne `bigint` afin d'empêcher l'énumération séquentielle.
 */
export interface LocationDto {
  /** Identifiant UUID public exposé en API. */
  readonly publicId: string;
  /** UUID public du nœud parent (`null` uniquement pour la racine `/1/`). */
  readonly parentPublicId: string | null;
  /** UUID du `Content` affiché à cet emplacement. */
  readonly contentId: string;
  /** Chemin matérialisé normalisé (ex. `/1/2/15/`). */
  readonly pathString: string;
  /** Profondeur dans l'arbre (`0` pour la racine). */
  readonly depth: number;
  /** Ordre manuel parmi les frères. */
  readonly priority: number;
  /** Critère de tri par défaut des enfants directs. */
  readonly sortField: LocationSortField;
  /** Ordre de tri des enfants directs. */
  readonly sortOrder: SortOrder;
  /** `true` si masqué explicitement sur ce nœud. */
  readonly hidden: boolean;
  /** `true` si masqué directement ou par héritage d'un ancêtre `hidden`. */
  readonly invisible: boolean;
  /** `true` si cette `Location` est la `mainLocation` de son `Content`. */
  readonly isMain: boolean;
  /** Nom lisible traduit du `Content` associé (optionnel selon l'endpoint). */
  readonly contentName?: string;
  /** Identifiant du `ContentType` associé (ex. `folder`, `user_group`, `site_root`). */
  readonly contentTypeIdentifier?: string;
  /** Indique si le `ContentType` de ce nœud est un conteneur pouvant accueillir des enfants dans l'arbre. */
  readonly isContainer?: boolean;
}

/**
 * Représentation externe d'un `Content` associé à une ou plusieurs `Locations`.
 */
export interface ContentDto {
  /** UUID stable du contenu. */
  readonly id: string;
  /** Identifiant du `ContentType` (ex. `article`, `folder`). */
  readonly contentTypeIdentifier: string;
  /** UUID de la `Section` d'appartenance. */
  readonly sectionId: string;
  /** UUID de l'utilisateur propriétaire. */
  readonly ownerId: string;
  /** UUID public de la `Location` principale canonique. */
  readonly mainLocationPublicId: string;
  /** Numéro de version courante. */
  readonly currentVersionNo: number;
  /** Statut global du contenu. */
  readonly status: ContentStatus;
  /** Date ISO 8601 UTC de première publication (`null` si jamais publié). */
  readonly publishedAt: string | null;
  /** Date ISO 8601 UTC de dernière modification publiée. */
  readonly modifiedAt: string;
}

/**
 * Définition d'un champ au sein d'un `ContentType`.
 */
export interface FieldDefinitionDto {
  /** Identifiant unique du champ dans le `ContentType`. */
  readonly identifier: string;
  /** Identifiant du `FieldType` enregistré (ex. `core.text`, `core.rich_text`). */
  readonly fieldType: string;
  /** Libellé localisé affiché dans le Back-office. */
  readonly label: LocalizedTextMap;
  /** Onglet / groupe d'affichage dans l'éditeur. */
  readonly fieldGroup: string;
  /** Ordre d'affichage dans son groupe. */
  readonly position: number;
  /** Champ obligatoire lors de la publication. */
  readonly isRequired: boolean;
  /** Indique si la valeur est spécifique par langue. */
  readonly isTranslatable: boolean;
  /** Indique si la valeur est indexée en plein texte. */
  readonly isSearchable: boolean;
  /** Configuration spécifique validée par le schéma Zod du `FieldType`. */
  readonly settings: Readonly<Record<string, unknown>>;
}

/**
 * Limitations ABAC optionnelles portées par une `Policy` d'un rôle.
 */
export interface PolicyLimitations {
  /** Préfixes `path_string` de sous-arbres de `Locations` autorisés (ex. `['/1/2/10/']`). */
  readonly subtreePaths?: readonly string[];
  /** Identifiants de `ContentTypes` autorisés. */
  readonly contentTypes?: readonly string[];
  /** UUID de `Sections` autorisées. */
  readonly sectionIds?: readonly string[];
  /** Codes langues BCP 47 autorisés. */
  readonly languages?: readonly string[];
  /** Restreint l'action aux contenus dont l'acteur est propriétaire. */
  readonly ownerOnly?: boolean;
}

/**
 * Politique d'autorisation élémentaire (RBAC + ABAC).
 */
export interface PolicyDto {
  /** Module métier ciblé (ex. `content`, `location`, `design`, `audit`). */
  readonly module: string;
  /** Action autorisée dans le module (ex. `read`, `edit`, `move`, `*`). */
  readonly action: string;
  /** Limitations ABAC optionnelles affinant le périmètre. */
  readonly limitations?: PolicyLimitations;
}

/**
 * Acteur authentifié résolu côté serveur par le middleware d'authentification.
 *
 * @security Toujours construit côté serveur depuis une session vérifiée —
 *           ne jamais hydrater directement depuis les entrées client.
 */
export interface AuthenticatedActor {
  /** UUID de l'utilisateur authentifié (ou de l'utilisateur système anonyme sans session). */
  readonly userId: string;
  /** Adresse e-mail normalisée. */
  readonly email: string;
  /** Indique si le second facteur (2FA TOTP) a été vérifié sur la session courante. */
  readonly mfaVerified: boolean;
  /**
   * `true` uniquement pour l'utilisateur système `anonymous` (accès public sans session).
   *
   * @security Cet acteur ne provient jamais d'un JWT ni d'un cookie de session.
   */
  readonly isAnonymous?: boolean;
  /** Ensemble agrégé des politiques actives de l'utilisateur. */
  readonly policies: readonly PolicyDto[];
}

/** Cible d'application d'un `Design` hiérarchique. */
export type DesignTarget = 'site' | 'admin';

/**
 * Configuration publique d'un `Design` regroupant une pile hiérarchique de thèmes.
 */
export interface DesignConfigDto {
  /** Identifiant unique du design (ex. `default_site`, `admin_design`). */
  readonly identifier: string;
  /** Cible (`site` ou `admin`). */
  readonly target: DesignTarget;
  /**
   * Liste ordonnée des identifiants de thèmes (du plus prioritaire au fallback `core.default`).
   */
  readonly themes: readonly string[];
  /**
   * Surcharges de Design Tokens CSS déjà validées contre l'injection CSS.
   */
  readonly tokenOverrides: Readonly<Record<string, string>>;
}

/**
 * Nœud public du chemin de fer (plan arborescent cliquable d'un Site sur la Delivery API).
 */
export interface DeliveryNavigationNodeDto {
  readonly publicId: string;
  readonly parentPublicId: string | null;
  readonly name: string;
  readonly contentTypeIdentifier: string;
  readonly isContainer: boolean;
  readonly depth: number;
  readonly priority: number;
  readonly url: string;
  readonly alternateUrls: Readonly<Record<string, string>>;
  readonly children: readonly DeliveryNavigationNodeDto[];
}

/**
 * Entrée plate d'une route publique canonique d'un Site (pour navigation, sitemap, SSG/ISR).
 */
export interface DeliveryRouteDto {
  readonly publicId: string;
  readonly name: string;
  readonly contentTypeIdentifier: string;
  readonly depth: number;
  readonly url: string;
  readonly alternateUrls: Readonly<Record<string, string>>;
}

/**
 * Réponse publique de `GET /api/v1/delivery/navigation` : chemin de fer hiérarchique + liste plate des routes.
 */
export interface DeliveryNavigationResponseDto {
  readonly etag: string;
  readonly site: {
    readonly identifier: string;
    readonly name: string;
    readonly defaultLanguage: string;
    readonly enabledLanguages: readonly string[];
  };
  readonly language: string;
  readonly tree: DeliveryNavigationNodeDto | null;
  readonly routes: readonly DeliveryRouteDto[];
}
