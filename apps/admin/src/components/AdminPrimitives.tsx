import { useEffect, useId, useRef, type ReactElement, type ReactNode } from 'react';
import { useAdminI18n } from '../i18n/admin-i18n';
import { CrudIcon } from './CrudIcons';

/** Badge métadonnée affiché dans la barre d'en-tête d'une vue (visibilité de l'état — Nielsen #1). */
export interface StatusPill {
  readonly label: string;
  readonly tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'info';
}

/**
 * Barre d'en-tête et zone dédiée aux actions importantes (Création, Modification, Suppression).
 *
 * Applique les critères de **groupement par distinction** (Bastien & Scapin) et de
 * **visibilité de l'état du système** (Nielsen #1) : titre clair, badges d'état et
 * actions hiérarchisées (primaire, secondaires, destructive isolée).
 */
export function PageActionBar({
  title,
  subtitle,
  badges,
  primaryAction,
  secondaryActions,
  dangerAction,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly badges?: readonly StatusPill[];
  readonly primaryAction?: ReactNode;
  readonly secondaryActions?: ReactNode;
  readonly dangerAction?: ReactNode;
}): ReactElement {
  const { t } = useAdminI18n();
  return (
    <header className="cms-action-bar">
      <div className="cms-action-bar-heading">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: '1.4rem', lineHeight: 1.25 }}>{title}</h1>
          {badges?.map((badge) => (
            <span
              key={badge.label}
              className={`cms-badge ${
                badge.tone === 'ok'
                  ? 'cms-badge-ok'
                  : badge.tone === 'warn'
                    ? 'cms-badge-warn'
                    : badge.tone === 'danger'
                      ? 'cms-badge-err'
                      : badge.tone === 'info'
                        ? 'cms-badge-info'
                        : 'cms-badge-neutral'
              }`}
            >
              {badge.label}
            </span>
          ))}
        </div>
        {subtitle ? (
          <p
            style={{ margin: '0.25rem 0 0', fontSize: '0.875rem', color: 'var(--cms-color-muted)' }}
          >
            {subtitle}
          </p>
        ) : null}
      </div>

      {primaryAction || secondaryActions || dangerAction ? (
        <div
          role="toolbar"
          aria-label={t('common.mainActionsAria')}
          className="cms-action-bar-toolbar"
        >
          {primaryAction}
          {secondaryActions}
          {dangerAction ? <span className="cms-action-bar-divider" aria-hidden="true" /> : null}
          {dangerAction}
        </div>
      ) : null}
    </header>
  );
}

/**
 * Vue dédiée isolant un formulaire de création ou de modification (Bastien & Scapin :
 * réduction de la densité informationnelle ; Nielsen #3 : sortie / retour toujours visible).
 */
export function DedicatedFormView({
  title,
  description,
  backLabel,
  onCancel,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly backLabel?: string;
  readonly onCancel: () => void;
  readonly children: ReactNode;
}): ReactElement {
  const { t } = useAdminI18n();
  return (
    <section aria-label={title} className="cms-form-view">
      <div className="cms-form-view-header">
        <button type="button" onClick={onCancel}>
          <CrudIcon name="back" />
          <span>{backLabel ?? t('common.back')}</span>
        </button>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.35rem', lineHeight: 1.25 }}>{title}</h1>
          {description ? (
            <p
              style={{
                margin: '0.25rem 0 0',
                fontSize: '0.875rem',
                color: 'var(--cms-color-muted)',
              }}
            >
              {description}
            </p>
          ) : null}
        </div>
      </div>

      <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--cms-color-muted)' }}>
        {t('common.requiredNotice')}
      </p>

      <div className="cms-card">{children}</div>
    </section>
  );
}

/**
 * Barre d'onglets accessible (`role="tablist"` / `role="tab"` / `aria-selected`) permettant
 * de segmenter les informations complexes sans surcharger l'écran (Nielsen #8).
 */
export function TabBar<TKey extends string>({
  label,
  tabs,
  activeTab,
  onSelect,
}: {
  readonly label: string;
  readonly tabs: readonly { readonly id: TKey; readonly label: string; readonly count?: number }[];
  readonly activeTab: TKey;
  readonly onSelect: (tabId: TKey) => void;
}): ReactElement {
  return (
    <div role="tablist" aria-label={label} className="cms-tabs">
      {tabs.map((tab) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            className="cms-tab"
            onClick={() => onSelect(tab.id)}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined ? (
              <span className="cms-tab-count" aria-label={`${tab.count} éléments`}>
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Boîte de dialogue modale accessible (`role="dialog" aria-modal="true"`) de confirmation
 * avant toute action destructive (Nielsen #5 : prévention des erreurs ; Shneiderman #5).
 */
export function ConfirmDangerDialog({
  open,
  title,
  message,
  confirmLabel,
  busy = false,
  onCancel,
  onConfirm,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel?: string;
  readonly busy?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactElement | null {
  const { t } = useAdminI18n();
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) {
    return null;
  }

  return (
    <div className="cms-modal-backdrop" role="presentation" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="cms-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          id={titleId}
          style={{
            margin: 0,
            fontSize: '1.15rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.45rem',
          }}
        >
          <CrudIcon name="warning" size={18} />
          <span>{title}</span>
        </h2>
        <p id={descId} style={{ margin: 0, fontSize: '0.92rem', lineHeight: 1.55 }}>
          {message}
        </p>
        <div className="cms-form-footer">
          <button ref={cancelBtnRef} type="button" onClick={onCancel} disabled={busy}>
            <CrudIcon name="close" />
            <span>{t('common.cancel')}</span>
          </button>
          <button type="button" className="cms-btn-danger" onClick={onConfirm} disabled={busy}>
            <CrudIcon name="delete" />
            <span>{busy ? t('common.deleting') : (confirmLabel ?? t('common.confirmDelete'))}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
