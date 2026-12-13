import { ThemeSwitch } from '@acceso/design/ThemeSwitch';
import { useEffect, useState } from 'react';
import { ApiError, NetworkError } from '../core/api';
import type { Gate } from '../core/gate';
import { confirmLeave } from '../core/leave';
import { type Auth, type GateContext, loadContext, makeApi } from '../core/session';

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('es-PY', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

export function Setup({ auth, gate, onDone, onLogout }: { auth: Auth; gate: Gate; onDone: () => void; onLogout: () => void }) {
  const [events, setEvents] = useState<GateContext[]>();
  const [eventId, setEventId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [checkpointId, setCheckpointId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a pedir la lista al reintentar
  useEffect(() => {
    setError('');
    loadContext(auth)
      .then((list) => {
        setEvents(list);
        // Lo habitual ya viene elegido: la fecha de hoy y la última puerta de este celular.
        const last = localStorage.getItem('puerta-ultima');
        const only = list.length === 1 ? list[0] : list.find((e) => e.checkpoints.some((c) => c.id === last));
        if (!only) return;
        setEventId(only.id);
        const today = new Date().toDateString();
        const session =
          only.sessions.length === 1 ? only.sessions[0] : only.sessions.find((s) => new Date(s.startsAt).toDateString() === today);
        setSessionId(session?.id ?? '');
        const gateId = only.checkpoints.length === 1 ? only.checkpoints[0]?.id : only.checkpoints.find((c) => c.id === last)?.id;
        setCheckpointId(gateId ?? '');
      })
      .catch((e: Error) => setError(e instanceof TypeError ? 'Sin internet.' : e.message));
  }, [auth, attempt]);

  const event = events?.find((e) => e.id === eventId);

  async function download() {
    if (!event) return;
    setBusy(true);
    setError('');
    try {
      const snap = await makeApi(auth).snapshot({ checkpointId, sessionId });
      await gate.install(snap, Object.fromEntries(event.checkpoints.map((c) => [c.id, c.name])));
      localStorage.setItem('puerta-ultima', checkpointId);
      onDone();
    } catch (e) {
      // Solo los errores nuestros llegan en español; los del navegador (por ejemplo, IndexedDB) vienen en inglés.
      setError(
        e instanceof ApiError || e instanceof NetworkError ? e.message : 'No se pudo guardar la puerta en este celular. Intente de nuevo.',
      );
      setBusy(false);
    }
  }

  return (
    <main className="screen">
      <ThemeSwitch className="screen-theme" />
      <div className="card">
        <h1>Elija su puerta</h1>
        <p className="muted">{auth.name}</p>
        {!events && !error && <p>Cargando eventos…</p>}
        {events?.length === 0 && <p>No hay eventos abiertos.</p>}
        {events && events.length > 0 && (
          <>
            <label>
              Evento
              <select
                value={eventId}
                onChange={(e) => {
                  setEventId(e.target.value);
                  setSessionId('');
                  setCheckpointId('');
                }}
              >
                <option value="">Elegir…</option>
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
            {event && (
              <>
                <label>
                  Fecha
                  <select value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
                    <option value="">Elegir…</option>
                    {event.sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {fmt(s.startsAt)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Puerta
                  <select value={checkpointId} onChange={(e) => setCheckpointId(e.target.value)}>
                    <option value="">Elegir…</option>
                    {event.checkpoints.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {error && !events && (
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Reintentar
          </button>
        )}
        <button type="button" className="primary" disabled={!sessionId || !checkpointId || busy} onClick={download}>
          {busy ? 'Descargando…' : 'Empezar'}
        </button>
        {gate.config && (
          <button type="button" disabled={busy} onClick={onDone}>
            Volver a {gate.config.checkpointName}
          </button>
        )}
        <button type="button" className="link" onClick={async () => (await confirmLeave()) && onLogout()}>
          Cerrar sesión
        </button>
      </div>
    </main>
  );
}
