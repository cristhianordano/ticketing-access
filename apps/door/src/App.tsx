import { useCallback, useEffect, useState } from 'react';
import type { Gate } from './core/gate';
import { type Auth, loadAuth, makeGate, saveAuth } from './core/session';
import { Login } from './screens/Login';
import { Scanner } from './screens/Scanner';
import { Setup } from './screens/Setup';

type Stage = 'boot' | 'login' | 'setup' | 'scan';

export function App() {
  const [stage, setStage] = useState<Stage>('boot');
  const [auth, setAuth] = useState<Auth>();
  const [gate, setGate] = useState<Gate>();

  const enter = useCallback(async (a: Auth) => {
    const g = makeGate(a.token);
    setAuth(a);
    setGate(g);
    // Si el celular ya estaba configurado, vuelve directo a escanear (también sin internet).
    setStage((await g.restore()) ? 'scan' : 'setup');
  }, []);

  useEffect(() => {
    loadAuth().then((a) => (a ? enter(a) : setStage('login')));
  }, [enter]);

  if (stage === 'boot') return <main className="center">Cargando…</main>;
  if (stage === 'login' || !auth || !gate) {
    return (
      <Login
        onDone={async (a) => {
          await saveAuth(a);
          await enter(a);
        }}
      />
    );
  }
  if (stage === 'setup') return <Setup auth={auth} gate={gate} onDone={() => setStage('scan')} onLogout={() => setStage('login')} />;
  // Si vence la sesión se pide iniciar sesión de nuevo, sin borrar nada: lo pendiente se sube después.
  return <Scanner gate={gate} auth={auth} onAuthLost={() => setStage('login')} onReconfigure={() => setStage('setup')} />;
}
