import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { CmsDatabase } from '../db/client';
import { auditLogs } from '../db/schema/index';

/** Statut d'issue d'un événement journalisé dans `audit_logs`. */
export type AuditStatus = 'SUCCESS' | 'DENIED' | 'FAILURE';

/** Entrée d'audit soumise à `AuditService.record()`. */
export interface AuditEntryInput {
  /** UUID de l'utilisateur acteur (`null` si action anonyme ou échec de connexion). */
  readonly actorUserId: string | null;
  /** Adresse IP client observée. */
  readonly actorIp?: string | null;
  /** Identifiant de corrélation `X-Request-Id`. */
  readonly requestId?: string | null;
  /** Action normalisée (ex. `auth.login`, `location.moved`, `security.token_reuse_detected`). */
  readonly action: string;
  /** Type de ressource cible (ex. `user`, `role`, `location`, `content`, `design`). */
  readonly targetType: string;
  /** Identifiant de la ressource cible. */
  readonly targetId?: string | null;
  /** Résultat de l'opération. */
  readonly status: AuditStatus;
  /** Métadonnées contextuelles (automatiquement purgées de tout secret). */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Filtres de consultation paginée du journal d'audit. */
export interface AuditQueryFilters {
  readonly actorUserId?: string;
  readonly action?: string;
  readonly status?: AuditStatus;
  readonly from?: Date;
  readonly to?: Date;
  readonly limit?: number;
  readonly offset?: number;
}

/** Motifs de clés sensibles automatiquement masquées dans `metadata`. */
const SENSITIVE_KEY_PATTERN = /password|token|secret|cookie|authorization|hash|mfa/i;

/**
 * Nettoie récursivement un objet de métadonnées avant écriture dans `audit_logs`.
 *
 * @security Garantit qu'aucun secret, mot de passe ou jeton n'est jamais persisté en clair
 *           dans le journal d'audit.
 * @param input - Objet arbitraire à assainir.
 * @param depth - Profondeur de récursion courante (bornée à 5 contre les structures cycliques).
 * @returns Copie assainie prête à être stockée en `jsonb`.
 */
export function sanitizeAuditMetadata(
  input: Readonly<Record<string, unknown>>,
  depth = 0,
): Record<string, unknown> {
  if (depth > 5) {
    return { truncated: true };
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      clean[key] = sanitizeAuditMetadata(value as Record<string, unknown>, depth + 1);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

/**
 * Service de journalisation d'audit strictement **append-only** (`audit_logs`).
 *
 * @security Expose uniquement `record()` (INSERT) et `list()` (SELECT).
 *           Aucune méthode `update` ou `delete` n'existe par conception.
 */
export class AuditService {
  public constructor(private readonly db: CmsDatabase) {}

  /**
   * Enregistre une entrée immuable dans `audit_logs`.
   *
   * @param entry - Détails de l'action à tracer.
   */
  public async record(entry: AuditEntryInput): Promise<void> {
    const cleanMetadata = entry.metadata ? sanitizeAuditMetadata(entry.metadata) : {};
    await this.db.insert(auditLogs).values({
      actorUserId: entry.actorUserId,
      actorIp: entry.actorIp ?? null,
      requestId: entry.requestId ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      status: entry.status,
      metadata: cleanMetadata,
    });
  }

  /**
   * Consulte de façon paginée et filtrable le journal d'audit (ordre ante-chronologique).
   *
   * @param filters - Filtres optionnels (`actorUserId`, `action`, `status`, plage de dates).
   * @returns Entrées d'audit correspondantes.
   */
  public async list(filters: AuditQueryFilters = {}) {
    const conditions: SQL[] = [];
    if (filters.actorUserId) {
      conditions.push(eq(auditLogs.actorUserId, filters.actorUserId));
    }
    if (filters.action) {
      conditions.push(eq(auditLogs.action, filters.action));
    }
    if (filters.status) {
      conditions.push(eq(auditLogs.status, filters.status));
    }
    if (filters.from) {
      conditions.push(gte(auditLogs.occurredAt, filters.from));
    }
    if (filters.to) {
      conditions.push(lte(auditLogs.occurredAt, filters.to));
    }

    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const offset = Math.max(filters.offset ?? 0, 0);

    return this.db
      .select()
      .from(auditLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLogs.occurredAt))
      .limit(limit)
      .offset(offset);
  }
}
