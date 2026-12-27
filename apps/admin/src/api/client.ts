import type {
  AuthenticatedActor,
  ContentDto,
  FieldDefinitionDto,
  LocationDto,
  PolicyDto,
  ProblemDetails,
} from '@cms/shared-types';

/** Erreur HTTP structurée transportant le corps RFC 9457 (`ProblemDetails`). */
export class ApiProblemError extends Error {
  public constructor(public readonly problem: ProblemDetails) {
    super(problem.detail);
    this.name = 'ApiProblemError';
  }
}

/** Représentation d'un `ContentType` retournée par l'Admin API. */
export interface AdminContentTypeDto {
  readonly id: string;
  readonly identifier: string;
  readonly name: Record<string, string>;
  readonly description?: Record<string, string>;
  readonly nameSchema: string;
  readonly isContainer: boolean;
  readonly allowedChildTypes: readonly string[] | null;
  readonly contentCount?: number;
  readonly fields: readonly FieldDefinitionDto[];
}

/** Utilisateur retourné par `/auth/login` ou `/auth/refresh`. */
export interface AdminSessionUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly mfaEnabled: boolean;
}

/** Détails complets d'un `Content` retournés par `GET /contents/:id`. */
export interface ContentDetailsResponse {
  readonly content: ContentDto;
  readonly fieldDefinitions: readonly FieldDefinitionDto[];
  readonly translations: readonly {
    readonly id: string;
    readonly languageCode: string;
    readonly name: string;
    readonly fields: Readonly<Record<string, unknown>>;
  }[];
  readonly locations: readonly LocationDto[];
}

/**
 * Client HTTP typé de l'Admin Management API (`/api/v1/admin/*`).
 *
 * @security
 * - Stocke l'Access Token JWT **exclusivement en mémoire** (jamais dans `localStorage`/`sessionStorage`).
 * - Utilise `credentials: 'include'` pour transmettre le cookie Refresh Token `HttpOnly; SameSite=Strict`.
 * - Rafraîchit automatiquement la session sur `401` sans exposer de secret au DOM.
 */
export class AdminApiClient {
  private accessToken: string | null = null;
  private readonly baseUrl: string;

  public constructor(baseUrl?: string) {
    const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
    // Par défaut same-origin ('') via le proxy BFF (Vite en dev, Nginx en Docker)
    this.baseUrl = (baseUrl ?? envUrl ?? '').replace(/\/$/, '');
  }

  /** Indique si un Access Token est actuellement présent en mémoire. */
  public hasAccessToken(): boolean {
    return this.accessToken !== null;
  }

  /** Efface l'Access Token en mémoire (utilisé à la déconnexion). */
  public clearAccessToken(): void {
    this.accessToken = null;
  }

  /** Connexion Admin (Argon2id + 2FA TOTP optionnelle). */
  public async login(input: {
    readonly email: string;
    readonly password: string;
    readonly totpCode?: string;
  }): Promise<AdminSessionUser> {
    const res = await this.rawRequest<{
      accessToken: string;
      user: AdminSessionUser;
    }>('/api/v1/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    this.accessToken = res.accessToken;
    return res.user;
  }

  /** Tente un rafraîchissement silencieux via le cookie `HttpOnly`. */
  public async refreshSession(): Promise<AdminSessionUser | null> {
    try {
      const res = await this.rawRequest<{
        accessToken: string;
        user: AdminSessionUser;
      }>('/api/v1/admin/auth/refresh', { method: 'POST' });
      this.accessToken = res.accessToken;
      return res.user;
    } catch {
      this.accessToken = null;
      return null;
    }
  }

  /** Déconnexion et révocation serveur de la famille de sessions. */
  public async logout(): Promise<void> {
    try {
      await this.rawRequest<void>('/api/v1/admin/auth/logout', { method: 'POST' });
    } finally {
      this.accessToken = null;
    }
  }

  public async me(): Promise<AuthenticatedActor> {
    return this.request('/api/v1/admin/auth/me');
  }

  public async setupMfa(): Promise<{
    readonly otpauthUri: string;
    readonly recoveryCodes: readonly string[];
  }> {
    return this.request('/api/v1/admin/auth/mfa/setup', { method: 'POST' });
  }

  public async confirmMfa(totpCode: string): Promise<void> {
    await this.request('/api/v1/admin/auth/mfa/confirm', {
      method: 'POST',
      body: JSON.stringify({ totpCode }),
    });
  }

  public async getSectionRoots(): Promise<{
    readonly content: LocationDto | null;
    readonly media: LocationDto | null;
    readonly users: LocationDto | null;
  }> {
    return this.request('/api/v1/admin/locations/section-roots');
  }

  public async getRootLocation(): Promise<LocationDto> {
    return this.request('/api/v1/admin/locations/root');
  }

  public async listChildren(parentPublicId: string): Promise<readonly LocationDto[]> {
    return this.request(`/api/v1/admin/locations/${parentPublicId}/children`);
  }

  public async getBreadcrumbs(locationPublicId: string): Promise<readonly LocationDto[]> {
    return this.request(`/api/v1/admin/locations/${locationPublicId}/breadcrumbs`);
  }

  public async getContentDetails(contentId: string): Promise<ContentDetailsResponse> {
    return this.request(`/api/v1/admin/contents/${contentId}`);
  }

  public async listSections(): Promise<
    readonly { id: string; identifier: string; name: string }[]
  > {
    return this.request('/api/v1/admin/sections');
  }

  public async listFieldTypes(): Promise<{
    readonly fieldTypes: readonly string[];
    readonly fieldTypeLabels?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  }> {
    return this.request('/api/v1/admin/field-types');
  }

  public async listContentTypes(): Promise<readonly AdminContentTypeDto[]> {
    return this.request('/api/v1/admin/content-types');
  }

  public async createContentType(payload: Record<string, unknown>): Promise<unknown> {
    return this.request('/api/v1/admin/content-types', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async updateContentType(
    identifier: string,
    payload: {
      readonly name?: Record<string, string>;
      readonly description?: Record<string, string>;
      readonly nameSchema?: string;
      readonly isContainer?: boolean;
      readonly allowedChildTypes?: readonly string[] | null;
      readonly fields?: readonly Record<string, unknown>[];
    },
  ): Promise<AdminContentTypeDto> {
    return this.request(`/api/v1/admin/content-types/${identifier}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async updateContentTypeContainer(
    identifier: string,
    payload: {
      readonly isContainer: boolean;
      readonly allowedChildTypes?: readonly string[] | null;
    },
  ): Promise<unknown> {
    return this.updateContentType(identifier, payload);
  }

  public async deleteContentType(identifier: string): Promise<void> {
    await this.request(`/api/v1/admin/content-types/${identifier}`, { method: 'DELETE' });
  }

  public async createContent(payload: {
    readonly parentPublicId: string;
    readonly contentTypeIdentifier: string;
    readonly sectionId: string;
    readonly languageCode: string;
    readonly name?: string;
    readonly fields: Record<string, unknown>;
  }): Promise<{ readonly content: ContentDto; readonly location: LocationDto }> {
    return this.request('/api/v1/admin/contents', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async addSecondaryLocation(
    contentId: string,
    targetParentPublicId: string,
  ): Promise<LocationDto> {
    return this.request(`/api/v1/admin/contents/${contentId}/locations`, {
      method: 'POST',
      body: JSON.stringify({ targetParentPublicId }),
    });
  }

  public async moveLocation(
    locationPublicId: string,
    targetParentPublicId: string,
  ): Promise<LocationDto> {
    return this.request(`/api/v1/admin/locations/${locationPublicId}/move`, {
      method: 'POST',
      body: JSON.stringify({ targetParentPublicId }),
    });
  }

  public async setLocationHidden(locationPublicId: string, hidden: boolean): Promise<void> {
    await this.request(`/api/v1/admin/locations/${locationPublicId}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify({ hidden }),
    });
  }

  public async deleteLocation(locationPublicId: string): Promise<void> {
    await this.request(`/api/v1/admin/locations/${locationPublicId}`, { method: 'DELETE' });
  }

  public async listPermissionModules(): Promise<
    readonly {
      module: string;
      label: string;
      functions: readonly { id: string; label: string; supportedLimitations: readonly string[] }[];
    }[]
  > {
    return this.request('/api/v1/admin/modules');
  }

  public async listUserGroups(): Promise<
    readonly {
      contentId: string;
      locationPublicId: string;
      pathString: string;
      name: string;
      roles: readonly { id: string; identifier: string; name: string }[];
    }[]
  > {
    return this.request('/api/v1/admin/user-groups');
  }

  public async assignRoleToUser(roleId: string, userId: string): Promise<void> {
    await this.request(`/api/v1/admin/roles/${roleId}/assign-user`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  }

  public async assignRoleToGroup(roleId: string, groupContentId: string): Promise<void> {
    await this.request(`/api/v1/admin/roles/${roleId}/assign-group`, {
      method: 'POST',
      body: JSON.stringify({ groupContentId }),
    });
  }

  public async listRoles(): Promise<
    readonly {
      id: string;
      identifier: string;
      name: string;
      description: string;
      policies: readonly PolicyDto[];
    }[]
  > {
    return this.request('/api/v1/admin/roles');
  }

  public async createRole(payload: {
    readonly identifier: string;
    readonly name: string;
    readonly description?: string;
    readonly policies: readonly PolicyDto[];
  }): Promise<unknown> {
    return this.request('/api/v1/admin/roles', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async listUsers(): Promise<
    readonly {
      id: string;
      email: string;
      displayName: string;
      isActive: boolean;
      isAnonymous: boolean;
      mfaEnabled: boolean;
      createdAt: string;
    }[]
  > {
    return this.request('/api/v1/admin/users');
  }

  public async createUser(payload: {
    readonly email: string;
    readonly password: string;
    readonly displayName: string;
    readonly roleIds: readonly string[];
  }): Promise<unknown> {
    return this.request('/api/v1/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async listAuditLogs(params?: {
    readonly action?: string;
    readonly status?: string;
  }): Promise<
    readonly {
      id: string;
      occurredAt: string;
      actorUserId: string | null;
      actorIp: string | null;
      action: string;
      targetType: string;
      targetId: string | null;
      status: string;
      metadata: Record<string, unknown>;
    }[]
  > {
    const query = new URLSearchParams();
    if (params?.action) query.set('action', params.action);
    if (params?.status) query.set('status', params.status);
    const qs = query.toString();
    return this.request(`/api/v1/admin/audit-logs${qs ? `?${qs}` : ''}`);
  }

  // --- M3 : Versioning, Diff, i18n/301, Workflow & Médiathèque sécurisée ---

  public async listContentVersions(contentId: string): Promise<
    readonly {
      id: string;
      versionNo: number;
      status: string;
      workflowState: string;
      changeNote: string;
      publishAt: string | null;
      createdAt: string;
      translations: readonly {
        id: string;
        languageCode: string;
        name: string;
        fields: Record<string, unknown>;
      }[];
    }[]
  > {
    return this.request(`/api/v1/admin/contents/${contentId}/versions`);
  }

  public async createContentDraft(
    contentId: string,
    payload: { readonly fromVersionNo?: number; readonly changeNote?: string } = {},
  ): Promise<{ id: string; versionNo: number; status: string }> {
    return this.request(`/api/v1/admin/contents/${contentId}/versions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async saveDraftTranslation(
    contentId: string,
    versionNo: number,
    languageCode: string,
    payload: {
      readonly name?: string;
      readonly fields: Record<string, unknown>;
      readonly changeNote?: string;
    },
  ): Promise<unknown> {
    return this.request(
      `/api/v1/admin/contents/${contentId}/versions/${versionNo}/translations/${languageCode}`,
      { method: 'PUT', body: JSON.stringify(payload) },
    );
  }

  public async diffContentVersions(
    contentId: string,
    from: number,
    to: number,
    lang: string,
  ): Promise<{
    readonly fields: readonly {
      fieldIdentifier: string;
      changeType: 'added' | 'removed' | 'changed' | 'unchanged';
      before: unknown;
      after: unknown;
    }[];
  }> {
    return this.request(
      `/api/v1/admin/contents/${contentId}/versions/diff?from=${from}&to=${to}&lang=${encodeURIComponent(lang)}`,
    );
  }

  public async runWorkflowAction(
    contentId: string,
    versionNo: number,
    payload: {
      readonly action: 'submit' | 'approve' | 'reject' | 'publish';
      readonly comment?: string;
    },
  ): Promise<unknown> {
    return this.request(`/api/v1/admin/contents/${contentId}/versions/${versionNo}/workflow`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async scheduleContentVersion(
    contentId: string,
    versionNo: number,
    payload: {
      readonly publishAt?: string | null;
      readonly unpublishAt?: string | null;
    },
  ): Promise<unknown> {
    return this.request(`/api/v1/admin/contents/${contentId}/versions/${versionNo}/schedule`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async listLocationAliases(locationPublicId: string): Promise<
    readonly {
      id: string;
      languageCode: string;
      path: string;
      isCanonical: boolean;
      redirectStatus: number | null;
    }[]
  > {
    return this.request(`/api/v1/admin/locations/${locationPublicId}/aliases`);
  }

  public async setLocationAlias(
    locationPublicId: string,
    payload: { readonly languageCode: string; readonly path: string },
  ): Promise<{ readonly path: string; readonly createdRedirectFrom: string | null }> {
    return this.request(`/api/v1/admin/locations/${locationPublicId}/aliases`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async uploadMedia(formData: FormData): Promise<{
    readonly assetId: string;
    readonly contentId: string;
    readonly locationPublicId: string;
    readonly pathString: string;
    readonly mimeType: string;
    readonly variants: readonly string[];
  }> {
    return this.request('/api/v1/admin/media/upload', {
      method: 'POST',
      body: formData,
    });
  }

  // --- M4 : Sites (Multi-sites), Designs hiérarchiques, Plugins & Preview ---

  public async listDesigns(): Promise<
    readonly {
      id: string;
      identifier: string;
      name: Record<string, string>;
      target: 'site' | 'admin';
      themes: readonly string[];
      tokenOverrides: Record<string, string>;
      isSystem: boolean;
    }[]
  > {
    return this.request('/api/v1/admin/designs');
  }

  public async createDesign(payload: {
    readonly identifier: string;
    readonly name: Record<string, string>;
    readonly target: 'site' | 'admin';
    readonly themes: readonly string[];
    readonly tokenOverrides?: Record<string, string>;
  }): Promise<unknown> {
    return this.request('/api/v1/admin/designs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async updateDesign(
    identifier: string,
    payload: {
      readonly themes?: readonly string[];
      readonly tokenOverrides?: Record<string, string>;
    },
  ): Promise<unknown> {
    return this.request(`/api/v1/admin/designs/${identifier}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async listSites(): Promise<
    readonly {
      id: string;
      identifier: string;
      name: string;
      rootLocationPublicId: string;
      rootPathString: string;
      designIdentifier: string;
      hostnames: readonly string[];
      defaultLanguage: string;
      enabledLanguages: readonly string[];
      isActive: boolean;
    }[]
  > {
    return this.request('/api/v1/admin/sites');
  }

  public async createSite(payload: {
    readonly identifier: string;
    readonly name: string;
    readonly rootLocationPublicId: string;
    readonly designIdentifier: string;
    readonly hostnames: readonly string[];
    readonly defaultLanguage: string;
    readonly enabledLanguages: readonly string[];
  }): Promise<unknown> {
    return this.request('/api/v1/admin/sites', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async updateSite(
    identifier: string,
    payload: {
      readonly name?: string;
      readonly designIdentifier?: string;
      readonly hostnames?: readonly string[];
      readonly defaultLanguage?: string;
      readonly enabledLanguages?: readonly string[];
      readonly isActive?: boolean;
    },
  ): Promise<unknown> {
    return this.request(`/api/v1/admin/sites/${identifier}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async listPlugins(): Promise<
    readonly {
      id: string;
      name: string;
      version: string;
      capabilities: readonly string[];
    }[]
  > {
    return this.request('/api/v1/admin/plugins');
  }

  public async createPreviewToken(
    contentId: string,
    versionNo: number,
    payload: { readonly languageCode?: string; readonly siteIdentifier?: string } = {},
  ): Promise<{ readonly token: string; readonly expiresInSeconds: number }> {
    return this.request(`/api/v1/admin/contents/${contentId}/versions/${versionNo}/preview-token`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // --- Admin BFF (Backend For Frontend) : endpoints agrégés par vue ---

  public async getBffShell(): Promise<{
    readonly sectionRoots: Awaited<ReturnType<AdminApiClient['getSectionRoots']>>;
    readonly contentTypes: Awaited<ReturnType<AdminApiClient['listContentTypes']>>;
    readonly sections: Awaited<ReturnType<AdminApiClient['listSections']>>;
  }> {
    return this.request('/api/v1/admin/bff/shell');
  }

  public async getBffLocationWorkspace(locationPublicId: string): Promise<{
    readonly breadcrumbs: readonly LocationDto[];
    readonly contentDetails: ContentDetailsResponse | null;
    readonly versions: Awaited<ReturnType<AdminApiClient['listContentVersions']>>;
    readonly aliases: Awaited<ReturnType<AdminApiClient['listLocationAliases']>>;
  }> {
    return this.request(`/api/v1/admin/bff/locations/${locationPublicId}/workspace`);
  }

  public async getBffSitesWorkspace(): Promise<{
    readonly sites: Awaited<ReturnType<AdminApiClient['listSites']>>;
    readonly designs: Awaited<ReturnType<AdminApiClient['listDesigns']>>;
    readonly plugins: Awaited<ReturnType<AdminApiClient['listPlugins']>>;
  }> {
    return this.request('/api/v1/admin/bff/sites-workspace');
  }

  public async getBffRbacWorkspace(): Promise<{
    readonly modules: Awaited<ReturnType<AdminApiClient['listPermissionModules']>>;
    readonly roles: Awaited<ReturnType<AdminApiClient['listRoles']>>;
    readonly users: Awaited<ReturnType<AdminApiClient['listUsers']>>;
    readonly sections: Awaited<ReturnType<AdminApiClient['listSections']>>;
    readonly userGroups: Awaited<ReturnType<AdminApiClient['listUserGroups']>>;
  }> {
    return this.request('/api/v1/admin/bff/rbac-workspace');
  }

  private async request<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
    try {
      return await this.rawRequest<T>(path, init);
    } catch (error) {
      if (error instanceof ApiProblemError && error.problem.status === 401 && !retried) {
        const refreshed = await this.refreshSession();
        if (refreshed) {
          return this.request<T>(path, init, true);
        }
      }
      throw error;
    }
  }

  private async rawRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.accessToken) {
      headers.set('Authorization', `Bearer ${this.accessToken}`);
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const data = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const problem: ProblemDetails =
        data && typeof data === 'object' && 'status' in data && 'detail' in data
          ? (data as ProblemDetails)
          : {
              type: 'https://cms.local/errors/http-error',
              title: response.statusText || 'HTTP Error',
              status: response.status,
              detail: 'Erreur lors de la communication avec l’API.',
            };
      throw new ApiProblemError(problem);
    }

    return data as T;
  }
}

/** Instance singleton partagée dans l'application Admin. */
export const adminApi = new AdminApiClient();
