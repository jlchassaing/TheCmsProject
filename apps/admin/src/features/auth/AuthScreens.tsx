import { useId, useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError, type AdminSessionUser } from '../../api/client';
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
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.35rem', color: 'var(--cms-color-primary)' }}>
            TheCmsProject — Admin
          </h1>
          {onToggleColorScheme ? (
            <button
              type="button"
              aria-pressed={colorScheme === 'dark'}
              aria-label={colorScheme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre'}
              onClick={onToggleColorScheme}
            >
              <span aria-hidden="true">{colorScheme === 'dark' ? '☀️' : '🌙'}</span>
              <span>{colorScheme === 'dark' ? 'Clair' : 'Sombre'}</span>
            </button>
          ) : null}
        </div>

        <p
          id="login-help-text"
          style={{ margin: 0, fontSize: '0.85rem', color: 'var(--cms-color-muted)' }}
        >
          Les champs marqués d&apos;un astérisque (<span aria-hidden="true">*</span>) sont
          obligatoires.
        </p>

        {error ? (
          <div role="alert" aria-live="assertive" className="cms-status-banner cms-status-error">
            <span aria-hidden="true">⚠ </span>
            {error}
          </div>
        ) : null}

        <div style={{ display: 'grid', gap: '0.3rem', fontSize: '0.875rem' }}>
          <label htmlFor={emailId}>
            Adresse e-mail <span aria-hidden="true">*</span>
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
            Mot de passe <span aria-hidden="true">*</span>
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
          <label htmlFor={totpId}>Code 2FA TOTP (optionnel si 2FA non activée)</label>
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
          {loading ? 'Connexion en cours…' : 'Se connecter'}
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
    <section style={{ display: 'grid', gap: '1rem', maxWidth: '40rem' }}>
      <h2>Sécurité du compte &amp; 2FA (TOTP)</h2>
      <p>
        Statut actuel : <strong>{mfaEnabled ? 'Activée' : 'Non activée'}</strong>
      </p>
      {statusMsg ? <p style={{ fontWeight: 600 }}>{statusMsg}</p> : null}

      <button
        type="button"
        onClick={() => void handleInit()}
        style={{
          width: 'fit-content',
          padding: '0.5rem 1rem',
          background: 'var(--cms-color-primary)',
          color: '#ffffff',
          border: 'none',
          borderRadius: 'var(--cms-radius-sm)',
          cursor: 'pointer',
        }}
      >
        {mfaEnabled ? 'Régénérer un secret 2FA' : 'Configurer la 2FA TOTP'}
      </button>

      {setupData ? (
        <div
          style={{
            padding: '1rem',
            border: '1px solid var(--cms-color-border)',
            borderRadius: 'var(--cms-radius-md)',
            background: 'var(--cms-color-surface)',
            display: 'grid',
            gap: '0.75rem',
          }}
        >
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
              placeholder="Code 6 chiffres"
              required
              pattern="\d{6}"
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
            />
            <button type="submit">Confirmer l&apos;activation</button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
