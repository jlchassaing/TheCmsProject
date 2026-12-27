import { useId, useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError, type AdminSessionUser } from '../../api/client';
import { PageActionBar } from '../../components/AdminPrimitives';
import { CrudIcon } from '../../components/CrudIcons';
import { ADMIN_LOCALES, useAdminI18n } from '../../i18n/admin-i18n';
import type { AdminColorScheme } from '../../themes/modern-admin-theme';

/**
 * Écran de connexion sécurisée du Back-office (Argon2id + 2FA TOTP optionnelle),
 * conforme RGAA 4.1 AA (labels associés, `autocomplete`, `role="alert"`, bascule Dark Mode).
 */
export function LoginScreen({
  colorScheme = 'light',
  onToggleColorScheme,
  onAuthenticated,
}: {
  readonly colorScheme?: AdminColorScheme;
  readonly onToggleColorScheme?: () => void;
  readonly onAuthenticated: (user: AdminSessionUser) => void;
}): ReactElement {
  const { locale, setLocale, t } = useAdminI18n();
  const emailId = useId();
  const passwordId = useId();
  const totpId = useId();
  const [email, setEmail] = useState('admin@cms.local');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const user = await adminApi.login({
        email,
        password,
        ...(totpCode.trim().length > 0 ? { totpCode: totpCode.trim() } : {}),
      });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.problem.detail : 'Connexion impossible.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main
      id="admin-main-content"
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: '1.5rem',
        background: 'var(--cms-color-background)',
        color: 'var(--cms-color-text)',
        fontFamily: 'var(--cms-font-sans)',
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        aria-describedby="login-help-text"
        style={{
          width: '100%',
          maxWidth: '26rem',
          padding: '2rem',
          background: 'var(--cms-color-surface)',
          border: '1px solid var(--cms-color-border)',
          borderRadius: 'var(--cms-radius-lg)',
          boxShadow: 'var(--cms-shadow-md)',
          display: 'grid',
          gap: '1rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.35rem', color: 'var(--cms-color-primary)' }}>
            {t('auth.loginTitle')}
          </h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <select
              aria-label={t('shell.languageAria')}
              value={locale}
              onChange={(e) => setLocale(e.target.value as 'fr-FR' | 'en-US')}
              style={{ minHeight: '2.2rem', padding: '0.2rem 0.45rem', fontSize: '0.8rem' }}
            >
              {ADMIN_LOCALES.map((loc) => (
                <option key={loc.code} value={loc.code}>
                  {loc.shortLabel}
                </option>
              ))}
            </select>
            {onToggleColorScheme ? (
              <button
                type="button"
                aria-pressed={colorScheme === 'dark'}
                aria-label={colorScheme === 'dark' ? t('shell.toLightAria') : t('shell.toDarkAria')}
                onClick={onToggleColorScheme}
              >
                <span aria-hidden="true">{colorScheme === 'dark' ? '☀️' : '🌙'}</span>
                <span>{colorScheme === 'dark' ? t('shell.light') : t('shell.dark')}</span>
              </button>
            ) : null}
          </div>
        </div>

        <p
          id="login-help-text"
          style={{ margin: 0, fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}
        >
          {t('common.requiredNotice')}
        </p>

        {error ? (
          <div role="alert" aria-live="assertive" className="cms-status-banner cms-status-error">
            <span aria-hidden="true">⚠ </span>
            {error}
          </div>
        ) : null}

        <div style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
          <label htmlFor={emailId}>
            {t('auth.email')} <span aria-hidden="true">*</span>
          </label>
          <input
            id={emailId}
            type="email"
            required
            aria-required="true"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
          <label htmlFor={passwordId}>
            {t('auth.password')} <span aria-hidden="true">*</span>
          </label>
          <input
            id={passwordId}
            type="password"
            required
            aria-required="true"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <div style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
          <label htmlFor={totpId}>{t('auth.totpOptional')}</label>
          <input
            id={totpId}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
          />
        </div>

        <button type="submit" disabled={loading} className="cms-btn-primary">
          {loading ? t('auth.signingIn') : t('auth.signIn')}
        </button>
      </form>
    </main>
  );
}

/**
 * Panneau de configuration 2FA TOTP (enrôlement + affichage unique des 10 codes de secours).
 */
export function MfaSecurityPanel({
  mfaEnabled,
  onMfaActivated,
}: {
  readonly mfaEnabled: boolean;
  readonly onMfaActivated: () => void;
}): ReactElement {
  const { t } = useAdminI18n();
  const [setupData, setSetupData] = useState<{
    readonly otpauthUri: string;
    readonly recoveryCodes: readonly string[];
  } | null>(null);
  const [confirmCode, setConfirmCode] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleInit = async (): Promise<void> => {
    setStatusMsg(null);
    const data = await adminApi.setupMfa();
    setSetupData(data);
  };

  const handleConfirm = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setStatusMsg(null);
    try {
      await adminApi.confirmMfa(confirmCode.trim());
      setStatusMsg('Authentification 2FA TOTP activée avec succès.');
      setSetupData(null);
      onMfaActivated();
    } catch (err) {
      setStatusMsg(err instanceof ApiProblemError ? err.problem.detail : 'Code invalide.');
    }
  };

  return (
    <section style={{ display: 'grid', gap: '1.25rem', maxWidth: '52rem' }}>
      <PageActionBar
        title={t('mfa.title')}
        subtitle={t('mfa.subtitle')}
        badges={[
          {
            label: mfaEnabled ? `✓ ${t('shell.mfaActive')}` : `⚠ ${t('shell.mfaInactive')}`,
            tone: mfaEnabled ? 'ok' : 'warn',
          },
        ]}
        primaryAction={
          <button type="button" className="cms-btn-primary" onClick={() => void handleInit()}>
            <CrudIcon name={mfaEnabled ? 'restore' : 'create'} />
            <span>{mfaEnabled ? t('mfa.regenerate') : t('mfa.configure')}</span>
          </button>
        }
      />

      {statusMsg ? (
        <div role="status" aria-live="polite" className="cms-status-banner cms-status-info">
          {statusMsg}
        </div>
      ) : null}

      {setupData ? (
        <div className="cms-card">
          <div>
            <strong>URI otpauth:// (à scanner ou importer dans votre authenticator) :</strong>
            <pre style={{ overflowX: 'auto', fontSize: '0.8rem' }}>{setupData.otpauthUri}</pre>
          </div>
          <div>
            <strong>Codes de récupération à usage unique (sauvegardez-les maintenant) :</strong>
            <ul style={{ columns: 2, fontFamily: 'var(--cms-font-mono)' }}>
              {setupData.recoveryCodes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
          </div>
          <form onSubmit={(e) => void handleConfirm(e)} style={{ display: 'flex', gap: '0.5rem' }}>
            <input
              type="text"
              aria-label="Code TOTP à 6 chiffres"
              placeholder="Code 6 chiffres"
              required
              pattern="\d{6}"
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
            />
            <button type="submit" className="cms-btn-primary">
              <CrudIcon name="check" />
              <span>Confirmer l&apos;activation</span>
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
