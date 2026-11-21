import { useState, type FormEvent, type ReactElement } from 'react';
import { adminApi, ApiProblemError, type AdminSessionUser } from '../../api/client';

/**
 * Écran de connexion sécurisée du Back-office (Argon2id + 2FA TOTP optionnelle).
 */
export function LoginScreen({
  onAuthenticated,
}: {
  readonly onAuthenticated: (user: AdminSessionUser) => void;
}): ReactElement {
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
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: 'var(--cms-color-background)',
        fontFamily: 'var(--cms-font-sans)',
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        style={{
          width: '100%',
          maxWidth: '24rem',
          padding: '2rem',
          background: 'var(--cms-color-surface)',
          border: '1px solid var(--cms-color-border)',
          borderRadius: 'var(--cms-radius-lg)',
          display: 'grid',
          gap: '1rem',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '1.35rem', color: 'var(--cms-color-primary)' }}>
          TheCmsProject — Admin
        </h1>
        {error ? (
          <div
            role="alert"
            style={{
              padding: '0.65rem',
              borderRadius: 'var(--cms-radius-sm)',
              background: '#fee2e2',
              color: '#991b1b',
              fontSize: '0.875rem',
            }}
          >
            {error}
          </div>
        ) : null}

        <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
          Adresse e-mail
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{
              padding: '0.5rem',
              borderRadius: 'var(--cms-radius-sm)',
              border: '1px solid var(--cms-color-border)',
            }}
          />
        </label>

        <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
          Mot de passe
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{
              padding: '0.5rem',
              borderRadius: 'var(--cms-radius-sm)',
              border: '1px solid var(--cms-color-border)',
            }}
          />
        </label>

        <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.875rem' }}>
          Code 2FA TOTP (si activée)
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
            style={{
              padding: '0.5rem',
              borderRadius: 'var(--cms-radius-sm)',
              border: '1px solid var(--cms-color-border)',
            }}
          />
        </label>

        <button
          type="submit"
          disabled={loading}
          style={{
            padding: '0.65rem',
            borderRadius: 'var(--cms-radius-sm)',
            border: 'none',
            background: 'var(--cms-color-primary)',
            color: '#ffffff',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {loading ? 'Connexion…' : 'Se connecter'}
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
