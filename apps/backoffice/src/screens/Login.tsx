import { useState } from 'react';
import { ApiProblem, api, type User } from '../lib/api';

export function Login({ onDone }: { onDone: (u: User) => void }) {
  const [organizer, setOrganizer] = useState(() => localStorage.getItem('organizer') ?? '');
  const [document, setDocument] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      localStorage.setItem('organizer', organizer.trim());
      await api('/v1/auth/login', { body: { organizer: organizer.trim(), document: document.trim(), secret } });
      onDone(await api<User>('/v1/auth/me'));
    } catch (err) {
      setError(err instanceof ApiProblem ? err.message : 'No se pudo iniciar sesión');
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form className="panel" onSubmit={submit}>
        <h1>Taquilla</h1>
        <label>
          Organizador
          <input value={organizer} onChange={(e) => setOrganizer(e.target.value)} autoCapitalize="none" required />
        </label>
        <label>
          Documento
          <input value={document} onChange={(e) => setDocument(e.target.value)} inputMode="numeric" required />
        </label>
        <label>
          Contraseña
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="current-password" required />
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
