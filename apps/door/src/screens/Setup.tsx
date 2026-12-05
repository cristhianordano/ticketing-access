import { ThemeSwitch } from '@acceso/design/ThemeSwitch';
import { useEffect, useState } from 'react';
import { httpApi } from '../core/api';
import type { Gate } from '../core/gate';
import { type Auth, clearAuth, type GateContext, loadContext } from '../core/session';

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('es-PY', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Setup({ auth, gate, onDone, onLogout }: { auth: Auth; gate: Gate; onDone: () => void; onLogout: () => void }) {
  const [events, setEvents] = useState<GateContext[]>();
  const [eventId, setEventId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [checkpointId, setCheckpointId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadContext(auth.token)
      .then((list) => {
        setEvents(list);
        const only = list.length === 1 ? list[0] : undefined;
        if (only) setEventId(only.id);
        if (only?.sessions.length === 1) setSessionId(only.sessions[0]?.id ?? '');
      })
      .catch((e: Error) => setError(e.message));
  }, [auth.token]);

  const event = events?.find((e) => e.id === eventId);

  async function download() {
    if (!event) return;
    setBusy(true);
    setError('');
    try {
      const snap = await httpApi(auth.token).snapshot({ checkpointId, sessionId });
      await gate.install(snap, Object.fromEntries(event.checkpoints.map((c) => [c.id, c.name])));
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo descargar');
      setBusy(false);
    }
  }

  return (
    <main className="screen">
      <ThemeSwitch className="screen-theme" />
      <div className="card">
        <h1>Configurar celular</h1>
        <p className="muted">
          Sesión de {auth.name}. Elija dónde va a trabajar; se descargan las entradas para poder validar aunque se corte internet.
        </p>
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
        <button type="button" className="primary" disabled={!sessionId || !checkpointId || busy} onClick={download}>
          {busy ? 'Descargando entradas…' : 'Descargar y empezar'}
        </button>
        <button
          type="button"
          className="link"
          onClick={async () => {
            await clearAuth();
            onLogout();
          }}
        >
          Cerrar sesión
        </button>
      </div>
    </main>
  );
}
