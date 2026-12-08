import { useEffect, useState } from 'react';
import { confirmLeave } from '../core/leave';
import { MAX_ATTEMPTS, pinAttempts, pinWait, setPin, tryPin, validPin } from '../core/lock';
import { type Auth, db } from '../core/session';
import { unlockAudio } from '../lib/feedback';

/** Crea el PIN de este celular o lo pide para seguir. */
export function Lock({
  auth,
  create,
  onDone,
  onForget,
}: {
  auth: Auth;
  create: boolean;
  onDone: () => void;
  onForget: (reason?: string) => void;
}) {
  const [pin, setValue] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Segundos que faltan cuando hay que esperar para probar otra vez. */
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (!create) void pinWait(db).then((ms) => setWait(Math.ceil(ms / 1000)));
  }, [create]);
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    unlockAudio();
    if (create) {
      if (!validPin(pin)) return setError('Use de 4 a 8 números');
      if (pin !== again) return setError('Los dos PIN no coinciden');
      setBusy(true);
      await setPin(db, pin);
      return onDone();
    }
    setBusy(true);
    const result = await tryPin(db, pin);
    if (result === 'ok') return onDone();
    if (result === 'locked') return onForget('Se cerró la sesión por demasiados PIN errados. Entre de nuevo; lo escaneado no se pierde.');
    setBusy(false);
    setValue('');
    if (result === 'wait') {
      setWait(Math.ceil((await pinWait(db)) / 1000));
      return setError('Demasiados intentos y no hay conexión. Espere y pruebe otra vez, o llame al supervisor.');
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
        {create && (
          <label>
            Repita el PIN
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              required
            />
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy || wait > 0}>
          {create ? 'Guardar' : wait > 0 ? `Espere ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` : 'Desbloquear'}
        </button>
        <button type="button" className="link" onClick={async () => (await confirmLeave()) && onForget()}>
          {create ? 'Cancelar' : 'No soy yo'}
        </button>
      </form>
    </main>
  );
}
