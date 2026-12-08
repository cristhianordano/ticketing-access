import { useCallback, useEffect, useState } from 'react';
import type { Gate } from './core/gate';
import { hasPin } from './core/lock';
import { type Auth, db, logout, makeGate, resume } from './core/session';
import { Lock } from './screens/Lock';
import { Login } from './screens/Login';
import { Scanner } from './screens/Scanner';
import { Setup } from './screens/Setup';

type Stage = 'boot' | 'login' | 'create-pin' | 'locked' | 'setup' | 'scan';

/** Tiempo en segundo plano a partir del cual se vuelve a pedir el PIN. */
const IDLE_MS = 5 * 60_000;

export function App() {
  const [stage, setStage] = useState<Stage>('boot');
  const [auth, setAuth] = useState<Auth>();
  const [gate, setGate] = useState<Gate>();
  const [notice, setNotice] = useState('');

  const enter = useCallback(async (a: Auth) => {
    const g = makeGate(a);
    setGate(g);
    // Si el celular ya estaba configurado, vuelve directo a escanear (también sin internet).
    setStage((await g.restore()) ? 'scan' : 'setup');
  }, []);

  /** Con sesión nueva o guardada, antes de operar se crea o se pide el PIN. */
  const secure = useCallback(async (a: Auth) => {
    setAuth(a);
    setStage((await hasPin(db)) ? 'locked' : 'create-pin');
  }, []);

  const forget = useCallback(
    async (reason = 'Se cerró la sesión. Entre de nuevo.') => {
      await logout(auth);
      setNotice(reason);
      setStage('login');
    },
    [auth],
  );

  useEffect(() => {
    (async () => {
      const a = await resume();
      if (a) await secure(a);
      else setStage('login');
    })().catch((e: Error) => {
      setNotice(e.message);
      setStage('login');
    });
  }, [secure]);

  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > IDLE_MS) setStage((s) => (s === 'scan' || s === 'setup' ? 'locked' : s));
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  if (stage === 'boot') return <main className="center">Cargando…</main>;
  if (stage === 'login' || !auth) return <Login onDone={secure} notice={notice} />;
  if (stage === 'create-pin' || stage === 'locked')
    return <Lock key={stage} auth={auth} create={stage === 'create-pin'} onDone={() => enter(auth)} onForget={forget} />;
  if (!gate) return <main className="center">Cargando…</main>;
  if (stage === 'setup')
    return (
      <Setup
        auth={auth}
        gate={gate}
        onDone={() => setStage('scan')}
        onLogout={async () => {
          await logout(auth);
          setStage('login');
        }}
      />
    );
  // Si vence la sesión se pide iniciar sesión de nuevo; lo pendiente se conserva y se sube después.
  return (
    <Scanner
      gate={gate}
      onAuthLost={() => forget('La sesión venció. Entre de nuevo; lo escaneado no se pierde.')}
      onReconfigure={() => setStage('setup')}
      onLock={() => setStage('locked')}
    />
  );
}
