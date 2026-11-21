/**
 * Format d'erreur HTTP standardisé conforme à la RFC 9457 (Problem Details for HTTP APIs).
 *
 * @security Ne jamais inclure de stack trace, requête SQL ou secret dans ces champs en production.
 */
export interface ProblemDetails {
  /** URI identifiant la classe d'erreur (ex. `https://cms.local/errors/forbidden`). */
  readonly type: string;
  /** Résumé court et stable de l'erreur. */
  readonly title: string;
  /** Code HTTP correspondant. */
  readonly status: number;
  /** Explication lisible destinée au consommateur API. */
  readonly detail: string;
  /** Identifiant de corrélation de la requête (`X-Request-Id`). */
  readonly instance?: string;
  /** Erreurs de validation détaillées par champ (uniquement pour `400`/`422`). */
  readonly errors?: Readonly<Record<string, readonly string[]>>;
}
