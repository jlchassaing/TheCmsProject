import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AuthenticatedActor, PolicyDto } from '@cms/shared-types';
import type { ApiEnv } from '../../config/env';
import type { CmsDatabase } from '../../db/client';
import {
  groupRoles,
  locations,
  policies,
  refreshTokens,
  userRoles,
  users,
} from '../../db/schema/index';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../errors/domain-errors';
import type { AuditService } from '../../security/audit';
import {
  buildTotpUri,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateRecoveryCodes,
  generateTotpSecret,
  sha256Hex,
  signAccessToken,
  verifyPassword,
  verifyTotpCode,
} from '../../security/crypto';

/** Nombre maximal d'échecs de connexion avant verrouillage temporaire du compte. */
const MAX_FAILED_ATTEMPTS = 5;
/** Durée de verrouillage temporaire en millisecondes (15 minutes). */
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
/** Durée de validité d'un refresh token (7 jours). */
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Contexte réseau de la requête (IP, User-Agent, Request-Id) pour l'audit et la session. */
export interface AuthRequestMeta {
  readonly ip?: string | null;
  readonly userAgent?: string | null;
  readonly requestId?: string | null;
}

/** Résultat d'une authentification réussie. */
export interface AuthSessionResult {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresInSeconds: number;
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string;
    readonly mfaEnabled: boolean;
  };
}

/**
 * Service d'authentification sécurisée Admin (`#5` `[M1-02]`).
 *
 * Implémente :
 * - Vérification Argon2id + verrouillage temporaire anti-brute-force.
 * - Rotation stricte des Refresh Tokens opaques (stockés en SHA-256) avec
 *   détection de réutilisation et révocation immédiate de toute la `family_id`.
 * - 2FA TOTP (RFC 6238) avec secret chiffré AES-256-GCM et codes de secours à usage unique.
 * - Journalisation complète des succès, échecs et anomalies dans `audit_logs`.
 */
export class AuthService {
  public constructor(
    private readonly db: CmsDatabase,
    private readonly env: ApiEnv,
    private readonly audit: AuditService,
  ) {}

  /**
   * Authentifie un utilisateur par e-mail/mot de passe (+ code TOTP ou code de secours si 2FA active).
   *
   * @security Retourne systématiquement le même message générique en cas d'échec afin
   *           d'empêcher l'énumération des comptes existants.
   * @param input - Identifiants soumis.
   * @param meta - Métadonnées réseau pour l'audit et le suivi de session.
   * @returns Paire Access Token JWT + Refresh Token opaque.
   * @throws {UnauthorizedError} Si les identifiants, le verrouillage ou le code 2FA échouent.
   */
  public async login(
    input: { readonly email: string; readonly password: string; readonly totpCode?: string },
    meta: AuthRequestMeta,
  ): Promise<AuthSessionResult> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!user || !user.isActive) {
      await this.audit.record({
        actorUserId: null,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'auth.login_failed',
        targetType: 'user',
        targetId: normalizedEmail,
        status: 'FAILURE',
        metadata: { reason: 'unknown_or_inactive' },
      });
      throw new UnauthorizedError('Identifiants invalides.');
    }

    // SECURITY : l'utilisateur système `anonymous` ne génère JAMAIS de session ni de jeton.
    if (user.isAnonymous) {
      await this.audit.record({
        actorUserId: user.id,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'auth.anonymous_session_blocked',
        targetType: 'user',
        targetId: user.id,
        status: 'DENIED',
      });
      throw new UnauthorizedError('Identifiants invalides.');
    }

    // SECURITY : vérifier le verrouillage temporaire anti-brute-force
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      await this.audit.record({
        actorUserId: user.id,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'auth.login_locked',
        targetType: 'user',
        targetId: user.id,
        status: 'DENIED',
      });
      throw new UnauthorizedError('Identifiants invalides.');
    }

    const passwordOk = await verifyPassword(user.passwordHash, input.password);
    if (!passwordOk) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_DURATION_MS) : null;

      await this.db
        .update(users)
        .set({
          failedLoginAttempts: nextAttempts,
          lockedUntil,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));

      await this.audit.record({
        actorUserId: user.id,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'auth.login_failed',
        targetType: 'user',
        targetId: user.id,
        status: 'FAILURE',
        metadata: { failedAttempts: nextAttempts, locked: lockedUntil !== null },
      });
      throw new UnauthorizedError('Identifiants invalides.');
    }

    // Vérification 2FA TOTP (ou code de récupération à usage unique) si activée
    let mfaVerified = false;
    if (user.mfaEnabled) {
      if (!input.totpCode || !user.mfaSecretEncrypted) {
        throw new UnauthorizedError('Code de vérification 2FA requis.');
      }

      const secret = decryptSecret(user.mfaSecretEncrypted, this.env.DATA_ENCRYPTION_KEY_HEX);
      if (verifyTotpCode(secret, input.totpCode)) {
        mfaVerified = true;
      } else {
        // Fallback : vérifier un code de récupération à usage unique
        const codeHash = sha256Hex(input.totpCode.trim().toUpperCase());
        const remaining = user.mfaRecoveryCodesHash.filter((h) => h !== codeHash);
        if (remaining.length < user.mfaRecoveryCodesHash.length) {
          mfaVerified = true;
          await this.db
            .update(users)
            .set({ mfaRecoveryCodesHash: remaining, updatedAt: new Date() })
            .where(eq(users.id, user.id));
        } else {
          await this.audit.record({
            actorUserId: user.id,
            actorIp: meta.ip ?? null,
            requestId: meta.requestId ?? null,
            action: 'auth.mfa_failed',
            targetType: 'user',
            targetId: user.id,
            status: 'FAILURE',
          });
          throw new UnauthorizedError('Code de vérification 2FA invalide.');
        }
      }
    }

    // Réinitialiser le compteur d'échecs et ouvrir une nouvelle famille de refresh tokens
    await this.db
      .update(users)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    const session = await this.issueSessionTokens(
      {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        mfaEnabled: user.mfaEnabled,
      },
      mfaVerified,
      randomUUID(),
      meta,
    );

    await this.audit.record({
      actorUserId: user.id,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'auth.login_success',
      targetType: 'user',
      targetId: user.id,
      status: 'SUCCESS',
      metadata: { mfaVerified },
    });

    return session;
  }

  /**
   * Rafraîchit une session avec rotation obligatoire du Refresh Token.
   *
   * @security Détection de vol de jeton : si un refresh token déjà révoqué est présenté
   *           une seconde fois, **toute la famille `familyId` est immédiatement révoquée**
   *           et un incident critique est enregistré dans `audit_logs`.
   * @param rawRefreshToken - Jeton opaque extrait du cookie `HttpOnly`.
   * @param meta - Métadonnées réseau.
   * @returns Nouvelle paire Access Token + nouveau Refresh Token.
   * @throws {UnauthorizedError} Si le jeton est invalide, expiré ou réutilisé.
   */
  public async refresh(rawRefreshToken: string, meta: AuthRequestMeta): Promise<AuthSessionResult> {
    const tokenHash = sha256Hex(rawRefreshToken);
    const [existing] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    if (!existing) {
      throw new UnauthorizedError('Session invalide ou expirée.');
    }

    // SECURITY : détection de réutilisation d'un jeton déjà consommé -> révocation de famille
    if (existing.revokedAt !== null) {
      await this.db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.familyId, existing.familyId), isNull(refreshTokens.revokedAt)));

      await this.audit.record({
        actorUserId: existing.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'security.refresh_token_reuse_detected',
        targetType: 'session_family',
        targetId: existing.familyId,
        status: 'DENIED',
      });
      throw new UnauthorizedError('Session révoquée pour anomalie de sécurité.');
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError('Session expirée.');
    }

    const [user] = await this.db.select().from(users).where(eq(users.id, existing.userId)).limit(1);

    if (!user || !user.isActive || user.isAnonymous) {
      throw new UnauthorizedError('Compte inactif.');
    }

    // Rotation atomique : révoquer l'ancien jeton et en émettre un nouveau dans la même famille
    const nextToken = generateOpaqueToken();
    const [inserted] = await this.db
      .insert(refreshTokens)
      .values({
        userId: user.id,
        tokenHash: sha256Hex(nextToken),
        familyId: existing.familyId,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        userAgent: meta.userAgent ?? null,
        ipAddress: meta.ip ?? null,
      })
      .returning();

    if (!inserted) {
      throw new Error('Échec rotation du refresh token.');
    }

    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date(), replacedByTokenId: inserted.id })
      .where(eq(refreshTokens.id, existing.id));

    const accessToken = await signAccessToken(
      { userId: user.id, email: user.email, mfaVerified: user.mfaEnabled },
      this.env.JWT_SIGNING_SECRET,
    );

    return {
      accessToken,
      refreshToken: nextToken,
      expiresInSeconds: 900,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        mfaEnabled: user.mfaEnabled,
      },
    };
  }

  /**
   * Révoque la famille de sessions correspondant au refresh token fourni.
   */
  public async logout(rawRefreshToken: string | undefined, meta: AuthRequestMeta): Promise<void> {
    if (!rawRefreshToken) {
      return;
    }
    const tokenHash = sha256Hex(rawRefreshToken);
    const [existing] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    if (existing) {
      await this.db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.familyId, existing.familyId), isNull(refreshTokens.revokedAt)));

      await this.audit.record({
        actorUserId: existing.userId,
        actorIp: meta.ip ?? null,
        requestId: meta.requestId ?? null,
        action: 'auth.logout',
        targetType: 'session_family',
        targetId: existing.familyId,
        status: 'SUCCESS',
      });
    }
  }

  /**
   * Prépare l'enrôlement 2FA TOTP d'un utilisateur (ne l'active qu'après confirmation du premier code).
   */
  public async initiateMfaSetup(
    actor: AuthenticatedActor,
    meta: AuthRequestMeta,
  ): Promise<{ readonly otpauthUri: string; readonly recoveryCodes: readonly string[] }> {
    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret, this.env.DATA_ENCRYPTION_KEY_HEX);
    const { plainCodes, hashedCodes } = generateRecoveryCodes();

    await this.db
      .update(users)
      .set({
        mfaSecretEncrypted: encrypted,
        mfaRecoveryCodesHash: [...hashedCodes],
        mfaEnabled: false,
        updatedAt: new Date(),
      })
      .where(eq(users.id, actor.userId));

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'auth.mfa_setup_initiated',
      targetType: 'user',
      targetId: actor.userId,
      status: 'SUCCESS',
    });

    return {
      otpauthUri: buildTotpUri(actor.email, secret),
      recoveryCodes: plainCodes,
    };
  }

  /**
   * Confirme et active définitivement la 2FA TOTP après validation d'un premier code 6 chiffres.
   */
  public async confirmMfaSetup(
    actor: AuthenticatedActor,
    totpCode: string,
    meta: AuthRequestMeta,
  ): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.id, actor.userId)).limit(1);

    if (!user?.mfaSecretEncrypted) {
      throw new ValidationError('Aucun enrôlement 2FA en cours.');
    }

    const secret = decryptSecret(user.mfaSecretEncrypted, this.env.DATA_ENCRYPTION_KEY_HEX);
    if (!verifyTotpCode(secret, totpCode)) {
      throw new ValidationError('Code TOTP invalide.');
    }

    await this.db
      .update(users)
      .set({ mfaEnabled: true, updatedAt: new Date() })
      .where(eq(users.id, actor.userId));

    await this.audit.record({
      actorUserId: actor.userId,
      actorIp: meta.ip ?? null,
      requestId: meta.requestId ?? null,
      action: 'auth.mfa_enabled',
      targetType: 'user',
      targetId: actor.userId,
      status: 'SUCCESS',
    });
  }

  /**
   * Résout un `AuthenticatedActor` complet (identité + politiques RBAC/ABAC agrégées)
   * depuis PostgreSQL à partir de l'identifiant utilisateur vérifié dans le JWT.
   *
   * Agrège deux sources de rôles cumulatives :
   * 1. Les rôles attribués directement à l'utilisateur (`user_roles`).
   * 2. Les rôles attribués aux **groupes ancêtres** (`group_roles`) de toutes les `Locations`
   *    où l'utilisateur (`users.content_id`) est placé dans la branche `/1/2/...`.
   *
   * @security Toujours résolu côté serveur en base pour refléter immédiatement toute révocation de rôle ou déplacement de groupe.
   */
  public async resolveActor(userId: string, mfaVerified: boolean): Promise<AuthenticatedActor> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || !user.isActive) {
      throw new ForbiddenError('Compte utilisateur inactif ou supprimé.');
    }
    // SECURITY : l'utilisateur anonyme ne peut jamais être authentifié par session JWT.
    if (user.isAnonymous) {
      throw new ForbiddenError('L’utilisateur anonyme ne peut pas ouvrir de session.');
    }

    const actorPolicies = await this.loadActorPolicies(user.id, user.contentId);

    return {
      userId: user.id,
      email: user.email,
      mfaVerified,
      isAnonymous: false,
      policies: actorPolicies,
    };
  }

  /**
   * Résout l'acteur système **Anonyme** sans générer aucune session (ni JWT, ni cookie, ni ligne
   * en table `refresh_tokens`) afin d'évaluer via le `PolicyDecisionPoint` les droits de lecture
   * publique du site web (ex. `site:login` limité à la section `content`, hérité du groupe `Anonyme`).
   *
   * @security L'utilisateur anonyme est l'unique acteur résolu sans session. Si le compte est
   *           désactivé ou absent, le système applique `Deny by default` (`ForbiddenError`).
   * @returns `AuthenticatedActor` marqué `isAnonymous: true` portant ses politiques héritées.
   * @throws {ForbiddenError} Si l'utilisateur anonyme système est absent ou désactivé.
   */
  public async resolveAnonymousActor(): Promise<AuthenticatedActor> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.isAnonymous, true), eq(users.isActive, true)))
      .limit(1);

    if (!user) {
      throw new ForbiddenError('Accès anonyme indisponible ou désactivé.');
    }

    const actorPolicies = await this.loadActorPolicies(user.id, user.contentId);

    return {
      userId: user.id,
      email: user.email,
      mfaVerified: false,
      isAnonymous: true,
      policies: actorPolicies,
    };
  }

  private async loadActorPolicies(
    userId: string,
    contentId: string | null,
  ): Promise<readonly PolicyDto[]> {
    // 1. Politiques issues des rôles directs (`user_roles`)
    const directRows = await this.db
      .select({
        module: policies.module,
        action: policies.action,
        limitations: policies.limitations,
      })
      .from(userRoles)
      .innerJoin(policies, eq(userRoles.roleId, policies.roleId))
      .where(eq(userRoles.userId, userId));

    // 2. Politiques héritées des groupes d'utilisateurs ancêtres dans `/1/2/...` (`group_roles`)
    let inheritedRows: typeof directRows = [];
    if (contentId) {
      const userLocations = await this.db
        .select({ pathString: locations.pathString })
        .from(locations)
        .where(eq(locations.contentId, contentId));

      const ancestorLocationIds = new Set<bigint>();
      for (const loc of userLocations) {
        for (const seg of loc.pathString.split('/').filter((s) => s.length > 0)) {
          ancestorLocationIds.add(BigInt(seg));
        }
      }

      if (ancestorLocationIds.size > 0) {
        const ancestorLocs = await this.db
          .select({ contentId: locations.contentId })
          .from(locations)
          .where(inArray(locations.id, [...ancestorLocationIds]));

        const groupContentIds = [...new Set(ancestorLocs.map((l) => l.contentId))].filter(
          (cid) => cid !== contentId,
        );

        if (groupContentIds.length > 0) {
          inheritedRows = await this.db
            .select({
              module: policies.module,
              action: policies.action,
              limitations: policies.limitations,
            })
            .from(groupRoles)
            .innerJoin(policies, eq(groupRoles.roleId, policies.roleId))
            .where(inArray(groupRoles.groupContentId, groupContentIds));
        }
      }
    }

    return [...directRows, ...inheritedRows].map((row) => ({
      module: row.module,
      action: row.action,
      limitations: row.limitations,
    }));
  }

  private async issueSessionTokens(
    user: { id: string; email: string; displayName: string; mfaEnabled: boolean },
    mfaVerified: boolean,
    familyId: string,
    meta: AuthRequestMeta,
  ): Promise<AuthSessionResult> {
    const rawRefresh = generateOpaqueToken();
    await this.db.insert(refreshTokens).values({
      userId: user.id,
      tokenHash: sha256Hex(rawRefresh),
      familyId,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      userAgent: meta.userAgent ?? null,
      ipAddress: meta.ip ?? null,
    });

    const accessToken = await signAccessToken(
      { userId: user.id, email: user.email, mfaVerified },
      this.env.JWT_SIGNING_SECRET,
    );

    return {
      accessToken,
      refreshToken: rawRefresh,
      expiresInSeconds: 900,
      user,
    };
  }
}
