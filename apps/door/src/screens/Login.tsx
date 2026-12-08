import { LOGIN_ERRORS } from '@acceso/contracts';
import { ThemeSwitch } from '@acceso/design/ThemeSwitch';
import { useEffect, useState } from 'react';
import { type Auth, finishSignOut, login } from '../core/session';
import { unlockAudio } from '../lib/feedback';

interface Options {
  google: boolean;
  devLogin: boolean;
}
const params = () => new URLSearchParams(window.location.search);

export function Login({ onDone, notice }: { onDone: (a: Auth) => void; notice?: string }) {
  const [options, setOptions] = useState<Options>();
  const [choosing] = useState(() => params().has('elegir'));
  const [memberships, setMemberships] = useState<{ organizer: string; name: string }[]>([]);
  const [error, setError] = useState(() => LOGIN_ERRORS[params().get('error') ?? ''] ?? notice ?? '');

  const [offline, setOffline] = useState(false);

  useEffect(() => {
    window.history.replaceState(null, '', window.location.pathname);
    fetch('/v1/auth/config')
      .then((r) => r.json())
      .then(setOptions, () => setOffline(true));
    if (choosing)
      fetch('/v1/auth/memberships')
        .then((r) => r.json())
        .then(
          (r) => setMemberships(r.memberships ?? []),
          () => setError('No se pudo cargar la lista'),
        );
  }, [choosing]);

  async function choose(organizer: string) {
    const res = await fetch('/v1/auth/select', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizer }),
    }).catch(() => null);
    if (!res?.ok) return setError('No se pudo entrar. Intente de nuevo.');
    // Al recargar, la app toma la sesión y registra el celular.
    window.location.reload();
  }

  return (
    <main className="screen">
      <ThemeSwitch className="screen-theme" />
      <div className="card">
        <div className="door-brand">
          <svg width="40" height="40" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
            <rect x="0.5" y="0.5" width="27" height="27" fill="none" stroke="currentColor" />
            <path d="M0 28 L28 0" stroke="currentColor" strokeWidth="3" />
          </svg>
          <span>Acceso</span>
        </div>
        <h1>Puerta</h1>
        {offline && (
          <>
            <p role="alert">
              <strong>No hay conexión con el sistema.</strong> Revise el wifi o los datos y toque Reintentar.
            </p>
            <button type="button" className="primary" onClick={() => window.location.reload()}>
              Reintentar
            </button>
          </>
        )}
        {!options && !offline && <p className="muted">Conectando…</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {memberships.map((m) => (
          <button type="button" key={m.organizer} onClick={() => choose(m.organizer)}>
            {m.name}
          </button>
        ))}
        {options?.google && (
          <button
            type="button"
            className="primary"
            onClick={async () => {
              if (await finishSignOut()) window.location.assign('/v1/auth/google/start?app=puerta');
              else setError('No hay conexión con el servidor');
            }}
          >
            Entrar con Google
          </button>
        )}
        {options?.devLogin && <DevLogin onDone={onDone} onError={setError} />}
      </div>
    </main>
  );
}

function DevLogin({ onDone, onError }: { onDone: (a: Auth) => void; onError: (m: string) => void }) {
  const [organizer, setOrganizer] = useState(() => localStorage.getItem('organizer') ?? '');
  const [document, setDocument] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    unlockAudio(); // el navegador solo permite sonido después de un toque
    setBusy(true);
    onError('');
    try {
      localStorage.setItem('organizer', organizer.trim());
      onDone(await login(organizer.trim(), document.trim(), secret));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'No se pudo iniciar sesión');
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <p className="muted">Acceso de desarrollo</p>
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
      <button type="submit" disabled={busy}>
        {busy ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}
