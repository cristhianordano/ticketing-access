import { useState } from 'react';
import { confirmLeave } from '../core/leave';
import { setPin, tryPin, validPin } from '../core/lock';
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
    setError('PIN incorrecto. Con varios errores se cierra la sesión.');
  }

  return (
    <main className="screen">
      <form className="card" onSubmit={submit}>
        <h1>{create ? 'Cree un PIN' : 'Ingrese su PIN'}</h1>
        <p className="muted">{create ? `${auth.name} · 4 a 8 números` : auth.name}</p>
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
          {create ? 'Guardar' : 'Desbloquear'}
        </button>
        <button type="button" className="link" onClick={() => confirmLeave() && onForget()}>
          {create ? 'Cancelar' : 'No soy yo'}
        </button>
      </form>
    </main>
  );
}
