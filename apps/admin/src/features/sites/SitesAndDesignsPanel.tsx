import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';
import { DedicatedFormView, PageActionBar, TabBar } from '../../components/AdminPrimitives';
import { CrudIcon } from '../../components/CrudIcons';
import { useAdminI18n } from '../../i18n/admin-i18n';

type SitesViewMode = 'list' | 'create-site' | 'edit-site' | 'create-design' | 'edit-design';
type SitesTab = 'sites' | 'designs' | 'plugins';

/**
 * Écran d'administration Multi-sites, Designs hiérarchiques & Plugins chargés (`#18`, `#19`, `#24`),
 * avec barre d'actions dédiée, onglets de lecture et vues séparées pour la création.
 */
export function SitesAndDesignsPanel(): ReactElement {
  const queryClient = useQueryClient();
  const { t, pickLocalized } = useAdminI18n();
  const [viewMode, setViewMode] = useState<SitesViewMode>('list');
  const [activeTab, setActiveTab] = useState<SitesTab>('sites');
  const [feedback, setFeedback] = useState<string | null>(null);

  const [designId, setDesignId] = useState('');
  const [designName, setDesignName] = useState('');
  const [designThemes, setDesignThemes] = useState('acme.corporate, core.default');
  const [primaryColor, setPrimaryColor] = useState('#0f766e');

  const [siteId, setSiteId] = useState('');
  const [siteName, setSiteName] = useState('');
  const [siteRootPublicId, setSiteRootPublicId] = useState('');
  const [siteDesignId, setSiteDesignId] = useState('default_site');
  const [siteHosts, setSiteHosts] = useState('corporate.localhost');

  const sitesWorkspaceQuery = useQuery({
    queryKey: ['bff-sites-workspace'],
    queryFn: () => adminApi.getBffSitesWorkspace(),
  });
  const sitesQuery = { data: sitesWorkspaceQuery.data?.sites };
  const designsQuery = { data: sitesWorkspaceQuery.data?.designs };
  const pluginsQuery = { data: sitesWorkspaceQuery.data?.plugins };

  const handleSaveDesign = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    const themes = designThemes
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const tokenOverrides = primaryColor.trim()
      ? { 'color-primary': primaryColor.trim() }
      : undefined;
    try {
      if (viewMode === 'edit-design') {
        await adminApi.updateDesign(designId, {
          themes,
          ...(tokenOverrides ? { tokenOverrides } : {}),
        });
        setFeedback(`Design « ${designId} » mis à jour.`);
      } else {
        await adminApi.createDesign({
          identifier: designId,
          name: { 'fr-FR': designName },
          target: 'site',
          themes,
          ...(tokenOverrides ? { tokenOverrides } : {}),
        });
        setFeedback('Design hiérarchique créé avec succès.');
      }
      setDesignId('');
      setDesignName('');
      setViewMode('list');
      setActiveTab('designs');
      await queryClient.invalidateQueries({ queryKey: ['bff-sites-workspace'] });
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError
          ? err.problem.detail
          : viewMode === 'edit-design'
            ? 'Erreur mise à jour Design.'
            : 'Erreur création Design.',
      );
    }
  };

  const handleSaveSite = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    const hostnames = siteHosts
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    try {
      if (viewMode === 'edit-site') {
        await adminApi.updateSite(siteId, {
          name: siteName,
          designIdentifier: siteDesignId,
          hostnames,
        });
        setFeedback(`Site « ${siteId} » mis à jour.`);
      } else {
        await adminApi.createSite({
          identifier: siteId,
          name: siteName,
          rootLocationPublicId: siteRootPublicId.trim(),
          designIdentifier: siteDesignId,
          hostnames,
          defaultLanguage: 'fr-FR',
          enabledLanguages: ['fr-FR', 'en-US'],
        });
        setFeedback('Site créé avec succès.');
      }
      setSiteId('');
      setSiteName('');
      setSiteRootPublicId('');
      setViewMode('list');
      setActiveTab('sites');
      await queryClient.invalidateQueries({ queryKey: ['bff-sites-workspace'] });
    } catch (err) {
      setFeedback(
        err instanceof ApiProblemError
          ? err.problem.detail
          : viewMode === 'edit-site'
            ? 'Erreur mise à jour Site.'
            : 'Erreur création Site.',
      );
    }
  };

  const handleSwitchSiteDesign = async (identifier: string, nextDesign: string): Promise<void> => {
    setFeedback(null);
    try {
      await adminApi.updateSite(identifier, { designIdentifier: nextDesign });
      setFeedback(`Design du site « ${identifier} » basculé sur « ${nextDesign} ».`);
      await queryClient.invalidateQueries({ queryKey: ['bff-sites-workspace'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur mise à jour Site.');
    }
  };

  if (viewMode === 'create-design' || viewMode === 'edit-design') {
    const isEditDesign = viewMode === 'edit-design';
    return (
      <DedicatedFormView
        title={
          isEditDesign
            ? `Éditer le Design « ${designName || designId} »`
            : 'Créer un Design hiérarchique'
        }
        description="Ordonnez une pile de thèmes (fallback garanti sur core.default) et personnalisez les Design Tokens CSS validés."
        backLabel="Retour à Sites & Designs"
        onCancel={() => setViewMode('list')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSaveDesign(e)} style={{ display: 'grid', gap: '1rem' }}>
          {isEditDesign ? (
            <div style={{ fontSize: '0.875rem' }}>
              Identifiant : <code>{designId}</code>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                <span>
                  Identifiant (snake_case) <span aria-hidden="true">*</span>
                </span>
                <input
                  type="text"
                  required
                  aria-required="true"
                  placeholder="ex. corporate_site"
                  value={designId}
                  onChange={(e) => setDesignId(e.target.value)}
                />
              </label>
              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                <span>
                  Nom du Design <span aria-hidden="true">*</span>
                </span>
                <input
                  type="text"
                  required
                  aria-required="true"
                  placeholder="ex. Design Corporate"
                  value={designName}
                  onChange={(e) => setDesignName(e.target.value)}
                />
              </label>
            </div>
          )}

          <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
            <span>
              Chaîne de thèmes ordonnée (séparés par virgule) <span aria-hidden="true">*</span>
            </span>
            <input
              type="text"
              required
              aria-required="true"
              value={designThemes}
              onChange={(e) => setDesignThemes(e.target.value)}
            />
          </label>

          <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
            Couleur primaire (token CSS validé)
            <input
              type="text"
              placeholder="#0f766e"
              value={primaryColor}
              onChange={(e) => setPrimaryColor(e.target.value)}
            />
          </label>

          <div className="cms-form-footer">
            <button type="button" onClick={() => setViewMode('list')}>
              <CrudIcon name="close" />
              <span>Annuler</span>
            </button>
            <button type="submit" className="cms-btn-primary">
              <CrudIcon name={isEditDesign ? 'save' : 'create'} />
              <span>{isEditDesign ? 'Enregistrer le Design' : 'Créer le Design'}</span>
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  if (viewMode === 'create-site' || viewMode === 'edit-site') {
    const isEditSite = viewMode === 'edit-site';
    return (
      <DedicatedFormView
        title={isEditSite ? `Éditer le Site « ${siteId} »` : 'Ajouter un Site (multi-racines)'}
        description="Associez une branche de l’arbre de Locations, un ou plusieurs domaines et un Design hiérarchique."
        backLabel="Retour à Sites & Designs"
        onCancel={() => setViewMode('list')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSaveSite(e)} style={{ display: 'grid', gap: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            {isEditSite ? (
              <div style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                <span style={{ fontWeight: 500 }}>Identifiant du site</span>
                <div style={{ display: 'flex', alignItems: 'center', minHeight: '2.45rem' }}>
                  <code>{siteId}</code>
                </div>
              </div>
            ) : (
              <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
                <span>
                  Identifiant du site <span aria-hidden="true">*</span>
                </span>
                <input
                  type="text"
                  required
                  aria-required="true"
                  placeholder="ex. corporate"
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
                />
              </label>
            )}
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Nom du site <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                placeholder="ex. Site Corporate"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
              />
            </label>
          </div>

          {!isEditSite ? (
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                UUID publicId de la Location racine <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                placeholder="UUID d’un nœud site_root ou folder"
                value={siteRootPublicId}
                onChange={(e) => setSiteRootPublicId(e.target.value)}
              />
            </label>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              Design appliqué
              <select value={siteDesignId} onChange={(e) => setSiteDesignId(e.target.value)}>
                {(designsQuery.data ?? [])
                  .filter((d) => d.target === 'site')
                  .map((d) => (
                    <option key={d.id} value={d.identifier}>
                      {d.identifier} ({d.themes.join(' → ')})
                    </option>
                  ))}
              </select>
            </label>
            <label style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
              <span>
                Hôtes autorisés (séparés par virgule) <span aria-hidden="true">*</span>
              </span>
              <input
                type="text"
                required
                aria-required="true"
                value={siteHosts}
                onChange={(e) => setSiteHosts(e.target.value)}
              />
            </label>
          </div>

          <div className="cms-form-footer">
            <button type="button" onClick={() => setViewMode('list')}>
              <CrudIcon name="close" />
              <span>Annuler</span>
            </button>
            <button type="submit" className="cms-btn-primary">
              <CrudIcon name={isEditSite ? 'save' : 'create'} />
              <span>{isEditSite ? 'Enregistrer le Site' : 'Créer le Site'}</span>
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <PageActionBar
        title={t('sites.title')}
        subtitle={t('sites.subtitle')}
        primaryAction={
          <button
            type="button"
            className="cms-btn-primary"
            onClick={() => {
              setFeedback(null);
              setSiteId('');
              setSiteName('');
              setSiteRootPublicId('');
              setSiteDesignId('default_site');
              setSiteHosts('corporate.localhost');
              setViewMode('create-site');
            }}
          >
            <CrudIcon name="create" />
            <span>{t('sites.newSite')}</span>
          </button>
        }
        secondaryActions={
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setDesignId('');
              setDesignName('');
              setDesignThemes('acme.corporate, core.default');
              setPrimaryColor('#0f766e');
              setViewMode('create-design');
            }}
          >
            <CrudIcon name="create" />
            <span>{t('sites.newDesign')}</span>
          </button>
        }
      />

      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {feedback}
        </div>
      ) : null}

      <TabBar<SitesTab>
        label={t('sites.title')}
        activeTab={activeTab}
        onSelect={setActiveTab}
        tabs={[
          { id: 'sites', label: t('sites.tab.sites'), count: sitesQuery.data?.length ?? 0 },
          { id: 'designs', label: t('sites.tab.designs'), count: designsQuery.data?.length ?? 0 },
          { id: 'plugins', label: t('sites.tab.plugins'), count: pluginsQuery.data?.length ?? 0 },
        ]}
      />

      {activeTab === 'sites' ? (
        <section
          role="tabpanel"
          aria-label="Sites configurés"
          style={{ display: 'grid', gap: '0.75rem' }}
        >
          {(sitesQuery.data ?? []).map((site) => (
            <div
              key={site.id}
              className="cms-card"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.75rem',
              }}
            >
              <div style={{ display: 'grid', gap: '0.25rem' }}>
                <div>
                  <strong>{site.name}</strong> (<code>{site.identifier}</code>)
                </div>
                <div style={{ fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}>
                  Racine : <code>{site.rootPathString}</code> · Hôtes :{' '}
                  <code>{site.hostnames.join(', ')}</code> · Langues :{' '}
                  <code>{site.enabledLanguages.join(', ')}</code>
                </div>
              </div>
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}
              >
                <label
                  style={{
                    fontSize: '0.85rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                  }}
                >
                  Design appliqué :
                  <select
                    value={site.designIdentifier}
                    onChange={(e) => void handleSwitchSiteDesign(site.identifier, e.target.value)}
                  >
                    {(designsQuery.data ?? [])
                      .filter((d) => d.target === 'site')
                      .map((d) => (
                        <option key={d.id} value={d.identifier}>
                          {d.identifier} ({d.themes.join(' → ')})
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="cms-btn-icon"
                  title={`${t('common.edit')} ${site.name}`}
                  aria-label={`${t('common.edit')} ${site.name}`}
                  onClick={() => {
                    setFeedback(null);
                    setSiteId(site.identifier);
                    setSiteName(site.name);
                    setSiteDesignId(site.designIdentifier);
                    setSiteHosts(site.hostnames.join(', '));
                    setViewMode('edit-site');
                  }}
                >
                  <CrudIcon name="edit" />
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {activeTab === 'designs' ? (
        <section
          role="tabpanel"
          aria-label="Designs hiérarchiques"
          style={{ display: 'grid', gap: '0.75rem' }}
        >
          {(designsQuery.data ?? []).map((d) => (
            <div key={d.id} className="cms-card" style={{ gap: '0.4rem' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                }}
              >
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
                >
                  <strong>{pickLocalized(d.name, d.identifier)}</strong>
                  <code>{d.identifier}</code>
                  <span className="cms-badge cms-badge-info">cible : {d.target}</span>
                </div>
                <button
                  type="button"
                  className="cms-btn-icon"
                  title={`${t('common.edit')} ${pickLocalized(d.name, d.identifier)}`}
                  aria-label={`${t('common.edit')} ${pickLocalized(d.name, d.identifier)}`}
                  onClick={() => {
                    setFeedback(null);
                    setDesignId(d.identifier);
                    setDesignName(pickLocalized(d.name, d.identifier));
                    setDesignThemes(d.themes.join(', '));
                    setPrimaryColor(d.tokenOverrides['color-primary'] ?? '');
                    setViewMode('edit-design');
                  }}
                >
                  <CrudIcon name="edit" />
                </button>
              </div>
              <div style={{ fontSize: '0.875rem' }}>
                Chaîne de thèmes : <code>{d.themes.join(' → ')}</code>
              </div>
              {Object.keys(d.tokenOverrides).length > 0 ? (
                <div style={{ fontSize: '0.82rem', color: 'var(--cms-color-muted)' }}>
                  Tokens surchargés : <code>{JSON.stringify(d.tokenOverrides)}</code>
                </div>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {activeTab === 'plugins' ? (
        <section
          role="tabpanel"
          aria-label="Plugins chargés"
          style={{ display: 'grid', gap: '0.75rem' }}
        >
          {(pluginsQuery.data ?? []).map((p) => (
            <div key={p.id} className="cms-card" style={{ gap: '0.35rem' }}>
              <div>
                <strong>{p.name}</strong> (
                <code>
                  {p.id}@{p.version}
                </code>
                )
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}>
                Capacités déclarées : <code>{p.capabilities.join(', ')}</code>
              </div>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
