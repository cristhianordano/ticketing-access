import { useState } from 'react';
import { MAX_ATTEMPTS, setPin, tryPin, validPin } from '../core/lock';
import { type Auth, db } from '../core/session';
import { unlockAudio } from '../lib/feedback';

/** Crea el PIN de este celular o lo pide para seguir. */
export function Lock({ auth, create, onDone, onForget }: { auth: Auth; create: boolean; onDone: () => void; onForget: () => void }) {
  const [pin, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    unlockAudio();
    if (create) {
      if (!validPin(pin)) return setError('Use de 4 a 8 números');
      setBusy(true);
      await setPin(db, pin);
      return onDone();
    }
    setBusy(true);
    const result = await tryPin(db, pin);
    if (result === 'ok') return onDone();
    if (result === 'locked') return onForget();
    setBusy(false);
    setValue('');
    setError(`PIN incorrecto. Tras ${MAX_ATTEMPTS} intentos hay que volver a iniciar sesión.`);
  }

  return (
    <main className="screen">
      <form className="card" onSubmit={submit}>
        <h1>{create ? 'Cree un PIN' : 'Desbloquear'}</h1>
        <p className="muted">
          {create ? `Se pedirá para volver a abrir la puerta de ${auth.name}, también sin internet.` : `Sesión de ${auth.name}.`}
        </p>
        <label>
          PIN
          <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setValue(e.target.value)} required />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {create ? 'Guardar PIN' : 'Desbloquear'}
        </button>
        <button type="button" className="link" onClick={onForget}>
          {create ? 'Cancelar' : 'No soy yo: iniciar sesión de nuevo'}
        </button>
      </form>
    </main>
  );
}
