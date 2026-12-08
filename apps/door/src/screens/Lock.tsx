import { useState } from 'react';
import { confirmLeave } from '../core/leave';
import { MAX_ATTEMPTS, pinAttempts, pinWait, setPin, tryPin, validPin } from '../core/lock';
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
    if (result === 'wait') {
      const s = Math.ceil((await pinWait(db)) / 1000);
      const wait = s > 60 ? `${Math.ceil(s / 60)} minutos` : `${s} segundos`;
      return setError(`Demasiados intentos y no hay conexión. Espere ${wait} y pruebe otra vez.`);
    }
    const left = MAX_ATTEMPTS - (await pinAttempts(db));
    setError(`PIN incorrecto. ${left === 1 ? 'Queda 1 intento' : `Quedan ${left} intentos`} antes de bloquear.`);
  }

  return (
    <main className="screen">
      <form className="card" onSubmit={submit}>
        <h1>{create ? 'Cree un PIN' : 'Ingrese su PIN'}</h1>
        <p className="muted">{create ? `${auth.name} · 4 a 8 números` : auth.name}</p>
        <label>
          PIN
          <input
            // biome-ignore lint/a11y/noAutofocus: la pantalla solo pide el PIN; se escribe sin tocar antes
            autoFocus
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setValue(e.target.value)}
            required
          />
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
