import type { ProblemDetails } from '@cms/shared-types';

/**
 * Classe de base des erreurs métier et de sécurité de `@cms/api`.
 *
 * Chaque erreur se sérialise directement au format RFC 9457 (`ProblemDetails`)
 * sans jamais exposer de détails internes sensibles.
 */
export abstract class DomainError extends Error {
  /** Code HTTP associé à l'erreur. */
  public abstract readonly statusCode: number;
  /** URI type RFC 9457 stable identifiant la catégorie d'erreur. */
  public abstract readonly errorType: string;
  /** Résumé court RFC 9457. */
  public abstract readonly title: string;
  /** Erreurs de validation par champ (optionnel). */
  public readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;

  protected constructor(
    message: string,
    fieldErrors?: Readonly<Record<string, readonly string[]>>,
  ) {
    super(message);
    this.name = new.target.name;
    if (fieldErrors !== undefined) {
      this.fieldErrors = fieldErrors;
    }
  }

  /**
   * Convertit cette erreur en réponse RFC 9457 prête à être sérialisée en JSON.
   *
   * @param requestId - Identifiant de corrélation `X-Request-Id` de la requête.
   * @returns Objet `ProblemDetails`.
   */
  public toProblemDetails(requestId?: string): ProblemDetails {
    return {
      type: this.errorType,
      title: this.title,
      status: this.statusCode,
      detail: this.message,
      ...(requestId !== undefined ? { instance: requestId } : {}),
      ...(this.fieldErrors !== undefined ? { errors: this.fieldErrors } : {}),
    };
  }
}

/** Erreur 400 / 422 : données d'entrée invalides ou rejetées par un validateur sécurité. */
export class ValidationError extends DomainError {
  public readonly statusCode = 422;
  public readonly errorType = 'https://cms.local/errors/validation-failed';
  public readonly title = 'Validation Failed';

  public constructor(
    message = 'Les données fournies sont invalides.',
    fieldErrors?: Readonly<Record<string, readonly string[]>>,
  ) {
    super(message, fieldErrors);
  }
}

/** Erreur 401 : authentification absente, expirée ou invalide. */
export class UnauthorizedError extends DomainError {
  public readonly statusCode = 401;
  public readonly errorType = 'https://cms.local/errors/unauthorized';
  public readonly title = 'Unauthorized';

  public constructor(message = 'Authentification requise.') {
    super(message);
  }
}

/** Erreur 403 : acteur authentifié mais dépourvu de la politique RBAC/ABAC requise. */
export class ForbiddenError extends DomainError {
  public readonly statusCode = 403;
  public readonly errorType = 'https://cms.local/errors/forbidden';
  public readonly title = 'Forbidden';

  public constructor(message = 'Accès refusé pour cette ressource.') {
    super(message);
  }
}

/** Erreur 404 : ressource introuvable ou hors périmètre visible. */
export class NotFoundError extends DomainError {
  public readonly statusCode = 404;
  public readonly errorType = 'https://cms.local/errors/not-found';
  public readonly title = 'Not Found';

  public constructor(message = 'Ressource introuvable.') {
    super(message);
  }
}

/** Erreur 409 : violation d'invariant métier (ex. cycle d'arbre, doublon de slug/emplacement). */
export class DomainConflictError extends DomainError {
  public readonly statusCode = 409;
  public readonly errorType = 'https://cms.local/errors/conflict';
  public readonly title = 'Conflict';

  public constructor(message = 'Conflit détecté sur la ressource.') {
    super(message);
  }
}
