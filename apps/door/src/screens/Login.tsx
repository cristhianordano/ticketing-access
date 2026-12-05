import { ThemeSwitch } from '@acceso/design/ThemeSwitch';
import { useState } from 'react';
import { type Auth, login } from '../core/session';
import { unlockAudio } from '../lib/feedback';

export function Login({ onDone }: { onDone: (a: Auth) => Promise<void> }) {
  const [organizer, setOrganizer] = useState(() => localStorage.getItem('organizer') ?? '');
  const [document, setDocument] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    unlockAudio(); // el navegador solo permite sonido después de un toque
    setBusy(true);
    setError('');
    try {
      localStorage.setItem('organizer', organizer.trim());
      await onDone(await login(organizer.trim(), document.trim(), secret));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión');
      setBusy(false);
    }
  }

  return (
    <main className="screen">
      <ThemeSwitch className="screen-theme" />
      <form className="card" onSubmit={submit}>
        <div className="door-brand">
          <svg width="40" height="40" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
            <rect x="0.5" y="0.5" width="27" height="27" fill="none" stroke="currentColor" />
            <path d="M0 28 L28 0" stroke="currentColor" strokeWidth="3" />
          </svg>
          <span>Acceso</span>
        </div>
        <h1>Puerta</h1>
        <label>
          Organizador
          <input value={organizer} onChange={(e) => setOrganizer(e.target.value)} autoCapitalize="none" autoCorrect="off" required />
        </label>
        <label>
          Documento
          <input value={document} onChange={(e) => setDocument(e.target.value)} inputMode="numeric" required />
        </label>
        <label>
          PIN
          <input
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            inputMode="numeric"
            autoComplete="current-password"
            required
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  );
}
