import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';
import { DedicatedFormView, PageActionBar, TabBar } from '../../components/AdminPrimitives';

type SitesViewMode = 'list' | 'create-site' | 'create-design';
type SitesTab = 'sites' | 'designs' | 'plugins';

/**
 * Écran d'administration Multi-sites, Designs hiérarchiques & Plugins chargés (`#18`, `#19`, `#24`),
 * avec barre d'actions dédiée, onglets de lecture et vues séparées pour la création.
 */
export function SitesAndDesignsPanel(): ReactElement {
  const queryClient = useQueryClient();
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

  const sitesQuery = useQuery({ queryKey: ['sites'], queryFn: () => adminApi.listSites() });
  const designsQuery = useQuery({ queryKey: ['designs'], queryFn: () => adminApi.listDesigns() });
  const pluginsQuery = useQuery({ queryKey: ['plugins'], queryFn: () => adminApi.listPlugins() });

  const handleCreateDesign = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    const themes = designThemes
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    try {
      await adminApi.createDesign({
        identifier: designId,
        name: { 'fr-FR': designName },
        target: 'site',
        themes,
        ...(primaryColor.trim()
          ? { tokenOverrides: { 'color-primary': primaryColor.trim() } }
          : {}),
      });
      setDesignId('');
      setDesignName('');
      setViewMode('list');
      setActiveTab('designs');
      setFeedback('Design hiérarchique créé avec succès.');
      await queryClient.invalidateQueries({ queryKey: ['designs'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur création Design.');
    }
  };

  const handleCreateSite = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setFeedback(null);
    const hostnames = siteHosts
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    try {
      await adminApi.createSite({
        identifier: siteId,
        name: siteName,
        rootLocationPublicId: siteRootPublicId.trim(),
        designIdentifier: siteDesignId,
        hostnames,
        defaultLanguage: 'fr-FR',
        enabledLanguages: ['fr-FR', 'en-US'],
      });
      setSiteId('');
      setSiteName('');
      setSiteRootPublicId('');
      setViewMode('list');
      setActiveTab('sites');
      setFeedback('Site créé avec succès.');
      await queryClient.invalidateQueries({ queryKey: ['sites'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur création Site.');
    }
  };

  const handleSwitchSiteDesign = async (identifier: string, nextDesign: string): Promise<void> => {
    setFeedback(null);
    try {
      await adminApi.updateSite(identifier, { designIdentifier: nextDesign });
      setFeedback(`Design du site « ${identifier} » basculé sur « ${nextDesign} ».`);
      await queryClient.invalidateQueries({ queryKey: ['sites'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur mise à jour Site.');
    }
  };

  if (viewMode === 'create-design') {
    return (
      <DedicatedFormView
        title="Créer un Design hiérarchique"
        description="Ordonnez une pile de thèmes (fallback garanti sur core.default) et personnalisez les Design Tokens CSS validés."
        backLabel="Retour à Sites & Designs"
        onCancel={() => setViewMode('list')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleCreateDesign(e)} style={{ display: 'grid', gap: '1rem' }}>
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
              Annuler
            </button>
            <button type="submit" className="cms-btn-primary">
              Créer le Design
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  if (viewMode === 'create-site') {
    return (
      <DedicatedFormView
        title="Ajouter un Site (multi-racines)"
        description="Associez une branche de l’arbre de Locations, un ou plusieurs domaines et un Design hiérarchique."
        backLabel="Retour à Sites & Designs"
        onCancel={() => setViewMode('list')}
      >
        {feedback ? (
          <div role="alert" className="cms-status-banner cms-status-error">
            {feedback}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleCreateSite(e)} style={{ display: 'grid', gap: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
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
              Annuler
            </button>
            <button type="submit" className="cms-btn-primary">
              Créer le Site
            </button>
          </div>
        </form>
      </DedicatedFormView>
    );
  }

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <PageActionBar
        title="Sites, Designs & Plugins"
        subtitle="Administrez le multi-sites, la hiérarchie des thèmes et les plugins actifs de la plateforme."
        primaryAction={
          <button
            type="button"
            className="cms-btn-primary"
            onClick={() => {
              setFeedback(null);
              setViewMode('create-site');
            }}
          >
            <span aria-hidden="true">+</span>
            <span>Nouveau site</span>
          </button>
        }
        secondaryActions={
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setViewMode('create-design');
            }}
          >
            <span aria-hidden="true">+</span>
            <span>Nouveau Design</span>
          </button>
        }
      />

      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {feedback}
        </div>
      ) : null}

      <TabBar<SitesTab>
        label="Sections Sites, Designs et Plugins"
        activeTab={activeTab}
        onSelect={setActiveTab}
        tabs={[
          { id: 'sites', label: 'Sites', count: sitesQuery.data?.length ?? 0 },
          { id: 'designs', label: 'Designs hiérarchiques', count: designsQuery.data?.length ?? 0 },
          { id: 'plugins', label: 'Plugins chargés', count: pluginsQuery.data?.length ?? 0 },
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
                style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
              >
                <strong>{d.name['fr-FR'] ?? d.identifier}</strong>
                <code>{d.identifier}</code>
                <span className="cms-badge cms-badge-info">cible : {d.target}</span>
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
