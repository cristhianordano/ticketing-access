import { LOGIN_ERRORS } from '@acceso/contracts';
import { useEffect, useState } from 'react';
import { ApiProblem, api, type User } from '../lib/api';

interface Options {
  google: boolean;
  devLogin: boolean;
}

const params = () => new URLSearchParams(window.location.search);

export function Login({ onDone }: { onDone: (u: User) => void }) {
  const [options, setOptions] = useState<Options>();
  const [invite] = useState(() => params().get('invitacion'));
  const [choosing] = useState(() => params().has('elegir'));
  const [memberships, setMemberships] = useState<{ organizer: string; name: string }[]>([]);
  const [error, setError] = useState(() => LOGIN_ERRORS[params().get('error') ?? ''] ?? '');

  useEffect(() => {
    // El enlace de invitación y los avisos se leen una vez: no quedan en la barra de direcciones ni en el historial.
    window.history.replaceState(null, '', window.location.pathname);
    api<Options>('/v1/auth/config').then(setOptions, (e) => setError(e.message));
    if (choosing)
      api<{ memberships: { organizer: string; name: string }[] }>('/v1/auth/memberships').then(
        (r) => setMemberships(r.memberships),
        (e) => setError(e.message),
      );
  }, [choosing]);

  async function choose(organizer: string) {
    try {
      await api('/v1/auth/select', { body: { organizer } });
      onDone(await api<User>('/v1/auth/me'));
    } catch (err) {
      setError(err instanceof ApiProblem ? err.message : 'No se pudo entrar');
    }
  }

  return (
    <main className="login">
      <div className="panel stack">
        <h1>Taquilla</h1>
        {invite && <p>Tiene una invitación. Entre con la cuenta de Google del correo invitado.</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {memberships.length > 0 && (
          <>
            <p>¿Con qué organizador va a trabajar?</p>
            {memberships.map((m) => (
              <button type="button" key={m.organizer} onClick={() => choose(m.organizer)}>
                {m.name}
              </button>
            ))}
          </>
        )}
        {options?.google && (
          <button
            type="button"
            className="primary"
            onClick={() => window.location.assign(`/v1/auth/google/start${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`)}
          >
            Entrar con Google
          </button>
        )}
        {options?.devLogin && <DevLogin onDone={onDone} onError={setError} />}
      </div>
    </main>
  );
}

/** Documento y clave: el servidor solo lo ofrece en desarrollo. */
function DevLogin({ onDone, onError }: { onDone: (u: User) => void; onError: (m: string) => void }) {
  const [organizer, setOrganizer] = useState(() => localStorage.getItem('organizer') ?? '');
  const [document, setDocument] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    onError('');
    try {
      localStorage.setItem('organizer', organizer.trim());
      await api('/v1/auth/login', { body: { organizer: organizer.trim(), document: document.trim(), secret } });
      onDone(await api<User>('/v1/auth/me'));
    } catch (err) {
      onError(err instanceof ApiProblem ? err.message : 'No se pudo iniciar sesión');
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <p className="muted">Acceso de desarrollo</p>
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
      <button type="submit" disabled={busy}>
        {busy ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}
