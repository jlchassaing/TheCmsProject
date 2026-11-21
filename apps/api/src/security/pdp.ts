import type { AuthenticatedActor, PolicyDto, PolicyLimitations } from '@cms/shared-types';
import { ForbiddenError } from '../errors/domain-errors';

/** Contexte d'évaluation d'une ressource cible pour le Policy Decision Point. */
export interface AuthorizationResourceContext {
  /** Chemin matérialisé `path_string` de la `Location` ciblée (résolu côté serveur). */
  readonly locationPath?: string;
  /** Identifiant du `ContentType` ciblé. */
  readonly contentType?: string;
  /** UUID de la `Section` de la ressource ciblée. */
  readonly sectionId?: string;
  /** Code langue BCP 47 ciblé. */
  readonly language?: string;
  /** UUID du propriétaire de la ressource ciblée. */
  readonly ownerId?: string;
}

/** Requête d'autorisation soumise au `PolicyDecisionPoint`. */
export interface AuthorizationRequest {
  /** Module métier (ex. `content`, `location`, `role`, `design`, `audit`). */
  readonly module: string;
  /** Action demandée (ex. `read`, `create`, `edit`, `publish`, `move`, `delete`). */
  readonly action: string;
  /** Attributs ABAC résolus côté serveur pour la ressource cible. */
  readonly resource?: AuthorizationResourceContext;
}

/**
 * Vérifie si un chemin matérialisé `targetPath` appartient au sous-arbre `allowedSubtree`.
 *
 * @security Exige que les chemins soient normalisés avec slash final (`/1/2/`) pour éviter
 *           qu'un préfixe `/1/2` ne corresponde accidentellement à `/1/20/`.
 */
function isWithinSubtree(targetPath: string, allowedSubtree: string): boolean {
  const normalizedTarget = targetPath.endsWith('/') ? targetPath : `${targetPath}/`;
  const normalizedAllowed = allowedSubtree.endsWith('/') ? allowedSubtree : `${allowedSubtree}/`;
  return normalizedTarget.startsWith(normalizedAllowed);
}

/**
 * Vérifie si les limitations ABAC d'une politique sont toutes satisfaites par le contexte cible.
 */
function matchesLimitations(
  actor: AuthenticatedActor,
  limitations: PolicyLimitations | undefined,
  resource: AuthorizationResourceContext | undefined,
): boolean {
  if (!limitations) {
    return true;
  }

  if (limitations.subtreePaths && limitations.subtreePaths.length > 0) {
    if (!resource?.locationPath) {
      return false;
    }
    const targetPath = resource.locationPath;
    if (!limitations.subtreePaths.some((allowed) => isWithinSubtree(targetPath, allowed))) {
      return false;
    }
  }

  if (limitations.contentTypes && limitations.contentTypes.length > 0) {
    if (!resource?.contentType || !limitations.contentTypes.includes(resource.contentType)) {
      return false;
    }
  }

  if (limitations.sectionIds && limitations.sectionIds.length > 0) {
    if (!resource?.sectionId || !limitations.sectionIds.includes(resource.sectionId)) {
      return false;
    }
  }

  if (limitations.languages && limitations.languages.length > 0) {
    if (!resource?.language || !limitations.languages.includes(resource.language)) {
      return false;
    }
  }

  if (limitations.ownerOnly === true) {
    if (!resource?.ownerId || resource.ownerId !== actor.userId) {
      return false;
    }
  }

  return true;
}

/**
 * Détermine si une politique `superset` couvre intégralement une politique `candidate`
 * (utilisé pour empêcher l'auto-élévation de privilèges).
 */
function policyCovers(superset: PolicyDto, candidate: PolicyDto): boolean {
  const moduleMatches = superset.module === '*' || superset.module === candidate.module;
  const actionMatches = superset.action === '*' || superset.action === candidate.action;
  if (!moduleMatches || !actionMatches) {
    return false;
  }

  const supLim = superset.limitations;
  const candLim = candidate.limitations;
  if (!supLim) {
    return true;
  }

  if (supLim.subtreePaths && supLim.subtreePaths.length > 0) {
    if (!candLim?.subtreePaths || candLim.subtreePaths.length === 0) {
      return false;
    }
    const allCovered = candLim.subtreePaths.every((candPath) =>
      supLim.subtreePaths!.some((supPath) => isWithinSubtree(candPath, supPath)),
    );
    if (!allCovered) {
      return false;
    }
  }

  if (supLim.contentTypes && supLim.contentTypes.length > 0) {
    if (
      !candLim?.contentTypes ||
      candLim.contentTypes.length === 0 ||
      !candLim.contentTypes.every((ct) => supLim.contentTypes!.includes(ct))
    ) {
      return false;
    }
  }

  if (supLim.sectionIds && supLim.sectionIds.length > 0) {
    if (
      !candLim?.sectionIds ||
      candLim.sectionIds.length === 0 ||
      !candLim.sectionIds.every((s) => supLim.sectionIds!.includes(s))
    ) {
      return false;
    }
  }

  if (supLim.languages && supLim.languages.length > 0) {
    if (
      !candLim?.languages ||
      candLim.languages.length === 0 ||
      !candLim.languages.every((lang) => supLim.languages!.includes(lang))
    ) {
      return false;
    }
  }

  if (supLim.ownerOnly === true && candLim?.ownerOnly !== true) {
    return false;
  }

  return true;
}

/**
 * Moteur centralisé d'évaluation des autorisations RBAC + ABAC (`PolicyDecisionPoint`).
 *
 * @security Modèle strict **Deny by default** : toute action non couverte explicitement
 *           par au moins une politique active de l'acteur est refusée.
 */
export class PolicyDecisionPoint {
  /**
   * Évalue si `actor` est autorisé à effectuer `request`.
   *
   * @param actor - Acteur authentifié résolu côté serveur.
   * @param request - Module, action et contexte ressource cible.
   * @returns `true` si autorisé, `false` sinon.
   */
  public can(actor: AuthenticatedActor, request: AuthorizationRequest): boolean {
    return actor.policies.some((policy) => {
      const moduleOk = policy.module === '*' || policy.module === request.module;
      const actionOk = policy.action === '*' || policy.action === request.action;
      if (!moduleOk || !actionOk) {
        return false;
      }
      return matchesLimitations(actor, policy.limitations, request.resource);
    });
  }

  /**
   * Exige que `actor` soit autorisé à effectuer `request`, ou lève `ForbiddenError` (HTTP 403).
   *
   * @param actor - Acteur authentifié.
   * @param request - Demande d'autorisation.
   * @throws {ForbiddenError} Si aucune politique ne couvre la demande.
   */
  public assertCan(actor: AuthenticatedActor, request: AuthorizationRequest): void {
    if (!this.can(actor, request)) {
      throw new ForbiddenError(`Permission refusée pour ${request.module}:${request.action}.`);
    }
  }

  /**
   * Empêche l'élévation de privilèges : vérifie qu'un acteur ne peut accorder
   * à un rôle ou utilisateur aucune politique dépassant ses propres droits.
   *
   * @security Invariant critique anti-escalation de privilèges.
   * @param granter - Acteur tentant de créer/modifier un rôle ou attribuer des politiques.
   * @param candidatePolicies - Politiques que l'acteur souhaite attribuer.
   * @throws {ForbiddenError} Si au moins une politique dépasse le périmètre de `granter`.
   */
  public assertCanGrantPolicies(
    granter: AuthenticatedActor,
    candidatePolicies: readonly PolicyDto[],
  ): void {
    for (const candidate of candidatePolicies) {
      const covered = granter.policies.some((ownPolicy) => policyCovers(ownPolicy, candidate));
      if (!covered) {
        throw new ForbiddenError(
          `Élévation de privilèges interdite : vous ne détenez pas le périmètre pour accorder ${candidate.module}:${candidate.action}.`,
        );
      }
    }
  }
}
