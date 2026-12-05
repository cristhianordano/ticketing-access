import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { dateTime } from '../lib/dates';

export interface ReportEvent {
  id: string;
  name: string;
  status: string;
  sessions: { id: string; idx: number; startsAt: string; endsAt: string }[];
}

/** Elige evento (y fecha). Por defecto, el que está a la venta con la fecha más cercana a hoy. */
export function EventPicker({ withSession, onChange }: { withSession: boolean; onChange: (eventId: string, sessionId: string) => void }) {
  const [events, setEvents] = useState<ReportEvent[]>();
  const [eventId, setEventId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [error, setError] = useState('');

  // biome-ignore lint/correctness/useExhaustiveDependencies: se ejecuta una sola vez al abrir la pantalla
  useEffect(() => {
    api<{ events: ReportEvent[] }>('/v1/reports/events')
      .then(({ events }) => {
        setEvents(events);
        const now = Date.now();
        const pick = [...events].filter((e) => e.status !== 'draft').sort((a, b) => dist(a, now) - dist(b, now))[0] ?? events[0];
        if (pick) choose(pick, now);
      })
      .catch(() => setError('No se pudieron cargar los eventos'));
  }, []);

  function choose(e: ReportEvent, now = Date.now()) {
    const s = [...e.sessions].sort((a, b) => Math.abs(Date.parse(a.startsAt) - now) - Math.abs(Date.parse(b.startsAt) - now))[0];
    setEventId(e.id);
    setSessionId(s?.id ?? '');
    onChange(e.id, s?.id ?? '');
  }

  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (!events) return <p>Cargando…</p>;
  if (events.length === 0) return <p className="panel muted">Todavía no hay eventos.</p>;
  const current = events.find((e) => e.id === eventId);

  return (
    <div className="row">
      <label>
        Evento
        <select
          value={eventId}
          onChange={(e) => {
            const ev = events.find((x) => x.id === e.target.value);
            if (ev) choose(ev);
          }}
        >
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      {withSession && current && (
        <label>
          Fecha
          <select
            value={sessionId}
            onChange={(e) => {
              setSessionId(e.target.value);
              onChange(eventId, e.target.value);
            }}
          >
            {current.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.idx + 1}. {dateTime(s.startsAt)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

const dist = (e: ReportEvent, now: number) =>
  Math.min(...e.sessions.map((s) => Math.abs(Date.parse(s.startsAt) - now)), Number.POSITIVE_INFINITY);
