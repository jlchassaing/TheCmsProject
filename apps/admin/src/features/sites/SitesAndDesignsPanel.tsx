import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError } from '../../api/client';

/**
 * Écran d'administration Multi-sites, Designs hiérarchiques & Plugins chargés (`#18`, `#19`, `#24`).
 */
export function SitesAndDesignsPanel(): ReactElement {
  const queryClient = useQueryClient();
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
      setFeedback(`Design du site "${identifier}" basculé sur "${nextDesign}".`);
      await queryClient.invalidateQueries({ queryKey: ['sites'] });
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.problem.detail : 'Erreur mise à jour Site.');
    }
  };

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      <h2 style={{ margin: 0 }}>Sites (Multi-sites), Designs hiérarchiques &amp; Plugins</h2>
      {feedback ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {feedback}
        </div>
      ) : null}

      <section>
        <h3>Sites configurés ({sitesQuery.data?.length ?? 0})</h3>
        <div style={{ display: 'grid', gap: '0.65rem' }}>
          {(sitesQuery.data ?? []).map((site) => (
            <div
              key={site.id}
              style={{
                padding: '0.85rem 1rem',
                background: 'var(--cms-color-surface)',
                border: '1px solid var(--cms-color-border)',
                borderRadius: 'var(--cms-radius-md)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.75rem',
              }}
            >
              <div>
                <strong>{site.name}</strong> (<code>{site.identifier}</code>) — racine{' '}
                <code>{site.rootPathString}</code> — hôtes :{' '}
                <code>{site.hostnames.join(', ')}</code> — langues :{' '}
                <code>{site.enabledLanguages.join(', ')}</code>
              </div>
              <label style={{ fontSize: '0.85rem' }}>
                Design :{' '}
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
        </div>
      </section>

      <section>
        <h3>Designs hiérarchiques ({designsQuery.data?.length ?? 0})</h3>
        <ul>
          {(designsQuery.data ?? []).map((d) => (
            <li key={d.id}>
              <strong>{d.name['fr-FR'] ?? d.identifier}</strong> (<code>{d.identifier}</code>, cible{' '}
              <code>{d.target}</code>) — chaîne : <code>{d.themes.join(' → ')}</code>
              {Object.keys(d.tokenOverrides).length > 0
                ? ` — tokens : ${JSON.stringify(d.tokenOverrides)}`
                : ''}
            </li>
          ))}
        </ul>
      </section>

      <form
        onSubmit={(e) => void handleCreateDesign(e)}
        style={{
          padding: '1rem',
          background: 'var(--cms-color-surface)',
          border: '1px solid var(--cms-color-border)',
          borderRadius: 'var(--cms-radius-md)',
          display: 'grid',
          gap: '0.65rem',
        }}
      >
        <h3 style={{ margin: 0 }}>Créer un Design hiérarchique (cible site)</h3>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            type="text"
            required
            placeholder="identifiant (ex. corporate_site)"
            value={designId}
            onChange={(e) => setDesignId(e.target.value)}
          />
          <input
            type="text"
            required
            placeholder="Nom FR"
            value={designName}
            onChange={(e) => setDesignName(e.target.value)}
          />
          <input
            type="text"
            required
            placeholder="Thèmes ordonnés (ex. acme.corporate, core.default)"
            value={designThemes}
            onChange={(e) => setDesignThemes(e.target.value)}
            style={{ minWidth: '18rem' }}
          />
          <input
            type="text"
            placeholder="Couleur primaire (#0f766e)"
            value={primaryColor}
            onChange={(e) => setPrimaryColor(e.target.value)}
          />
          <button type="submit">Créer le Design</button>
        </div>
      </form>

      <form
        onSubmit={(e) => void handleCreateSite(e)}
        style={{
          padding: '1rem',
          background: 'var(--cms-color-surface)',
          border: '1px solid var(--cms-color-border)',
          borderRadius: 'var(--cms-radius-md)',
          display: 'grid',
          gap: '0.65rem',
        }}
      >
        <h3 style={{ margin: 0 }}>Ajouter un Site (multi-racines)</h3>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            type="text"
            required
            placeholder="identifiant (ex. corporate)"
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
          />
          <input
            type="text"
            required
            placeholder="Nom du site"
            value={siteName}
            onChange={(e) => setSiteName(e.target.value)}
          />
          <input
            type="text"
            required
            placeholder="UUID publicId de la Location racine"
            value={siteRootPublicId}
            onChange={(e) => setSiteRootPublicId(e.target.value)}
            style={{ minWidth: '18rem' }}
          />
          <select value={siteDesignId} onChange={(e) => setSiteDesignId(e.target.value)}>
            {(designsQuery.data ?? [])
              .filter((d) => d.target === 'site')
              .map((d) => (
                <option key={d.id} value={d.identifier}>
                  {d.identifier}
                </option>
              ))}
          </select>
          <input
            type="text"
            required
            placeholder="Hôtes (ex. corporate.localhost)"
            value={siteHosts}
            onChange={(e) => setSiteHosts(e.target.value)}
          />
          <button type="submit">Créer le Site</button>
        </div>
      </form>

      <section>
        <h3>Plugins chargés ({pluginsQuery.data?.length ?? 0})</h3>
        <ul>
          {(pluginsQuery.data ?? []).map((p) => (
            <li key={p.id}>
              <strong>{p.name}</strong> (
              <code>
                {p.id}@{p.version}
              </code>
              ) — capacités : <code>{p.capabilities.join(', ')}</code>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
