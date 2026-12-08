import { SectorPlate } from '@acceso/design/SectorPlate';
import { useEffect, useRef, useState } from 'react';
import { EventPicker } from '../components/EventPicker';
import { TableScroll } from '../components/TableScroll';
import { api, fmtInt } from '../lib/api';

interface Stats {
  at: string;
  totals: { issued: number; entered: number; pending: number; voided: number; lastMinute: number };
  sectors: { id: string; name: string; capacity: number; issued: number; entered: number }[];
  checkpoints: { id: string; name: string; entered: number; lastActivity: string | null }[];
  perMinute: { minute: string; count: number }[];
  conflicts: { ticketId: string; holder: string; firstAt: string; firstCheckpoint: string; laterCheckpoint: string; laterAt: string }[];
  rejected: Record<string, number>;
  repeated: { holder: string; checkpoint: string; at: string }[];
}

const REFRESH_MS = 3000;
const REASON: Record<string, string> = {
  already_used: 'Entrada ya usada',
  void: 'Entrada anulada',
  replaced: 'QR reemplazado',
  document_mismatch: 'Documento no coincide',
  wrong_sector: 'Sector incorrecto',
  wrong_session: 'Otra fecha',
  unknown_ticket: 'No existe',
  'invalid_qr:format': 'QR falso (formato)',
  'invalid_qr:signature': 'QR falso (firma)',
  'invalid_qr:unknown_key': 'QR de otro organizador',
  'invalid_qr:version': 'QR de versión desconocida',
};
const n = fmtInt;
const time = (iso: string) => new Date(iso).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const ago = (iso: string | null, now: number) => {
  if (!iso) return 'sin actividad';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`;
};

export function Live() {
  const [ids, setIds] = useState<{ eventId: string; sessionId: string }>();
  const [stats, setStats] = useState<Stats>();
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Consulta cada pocos segundos (suficiente para mirar un evento; sube a SSE solo si hace falta más inmediatez).
  useEffect(() => {
    if (!ids?.sessionId) return;
    let stop = false;
    const tick = async () => {
      // Pestaña oculta: no se consulta; al volver se retoma enseguida.
      if (document.hidden) return;
      try {
        const next = await api<Stats>(`/v1/reports/live?eventId=${ids.eventId}&sessionId=${ids.sessionId}`);
        if (stop) return; // llegó tarde: el evento ya cambió
        setStats(next);
        setError('');
      } catch (e) {
        if (stop) return;
        setError(e instanceof Error ? e.message : 'Sin datos');
      }
      if (!stop) timer.current = setTimeout(tick, REFRESH_MS);
    };
    const onVisible = () => {
      if (document.hidden || stop) return;
      clearTimeout(timer.current);
      void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ids]);

  const now = stats ? Date.parse(stats.at) : Date.now();
  const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
  const max = Math.max(1, ...(stats?.perMinute.map((m) => m.count) ?? [1]));

  return (
    <section className="stack">
      <EventPicker
        withSession
        onChange={(eventId, sessionId) => {
          setStats(undefined);
          setIds({ eventId, sessionId });
        }}
      />
      {error && (
        <p className="error" role="alert">
          {error}. Se reintenta solo.
        </p>
      )}
      {stats && (
        <>
          <section className="total-plate" aria-label="Ingresos">
            <p className="total-label">Ingresaron</p>
            <p className="total">{n(stats.totals.entered)}</p>
            <p className="total-meta">
              {pct(stats.totals.entered, stats.totals.issued)} % de las vendidas · {n(stats.totals.lastMinute)} en el último minuto
            </p>
          </section>
          <div className="kpis kpis-4">
            <div className="kpi">
              <span>Faltan por llegar</span>
              <strong>{n(stats.totals.pending)}</strong>
            </div>
            <div className="kpi">
              <span>Vendidas vigentes</span>
              <strong>{n(stats.totals.issued)}</strong>
            </div>
            <div className="kpi">
              <span>Anuladas</span>
              <strong>{n(stats.totals.voided)}</strong>
            </div>
          </div>

          <article className="panel">
            <h2>Ingresos por minuto (últimos 30)</h2>
            <svg
              viewBox={`0 0 ${stats.perMinute.length * 10} 60`}
              className="spark"
              role="img"
              aria-label="Ingresos por minuto, últimos 30 minutos"
              preserveAspectRatio="none"
            >
              <title>Ingresos por minuto</title>
              {stats.perMinute.map((m, i) => (
                <rect
                  key={m.minute}
                  x={i * 10 + 1}
                  width={8}
                  y={60 - (m.count / max) * 56}
                  height={(m.count / max) * 56 || 1.5}
                  rx={1}
                  className={m.count ? 'bar-on' : 'bar-off'}
                >
                  <title>{`${time(m.minute)}: ${m.count}`}</title>
                </rect>
              ))}
            </svg>
            <p className="muted">Máximo: {max} por minuto</p>
          </article>

          <div className="two-col">
            <article className="panel">
              <h2>Por sector</h2>
              {stats.sectors.map((s) => (
                <div key={s.id} className="meter">
                  <div className="line">
                    <span className="with-plate">
                      <SectorPlate name={s.name} size="sm" />
                      <strong>{s.name}</strong>
                    </span>
                    <span>
                      {n(s.entered)} de {n(s.issued)} <span className="muted">· capacidad {n(s.capacity)}</span>
                    </span>
                  </div>
                  <progress value={s.entered} max={Math.max(1, s.issued)} aria-label={`Ingresos en ${s.name}`} />
                </div>
              ))}
            </article>
            <article className="panel">
              <h2>Por puerta</h2>
              <TableScroll label="Por puerta">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Puerta</th>
                      <th>Ingresos</th>
                      <th>Última actividad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.checkpoints.map((c) => {
                      const idle = c.lastActivity !== null && now - Date.parse(c.lastActivity) > 120_000 && stats.totals.pending > 0;
                      return (
                        <tr key={c.id}>
                          <td>{c.name}</td>
                          <td>{n(c.entered)}</td>
                          <td className={idle ? 'bad' : 'muted'}>
                            {ago(c.lastActivity, now)}
                            {idle ? ' · revisar' : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableScroll>
            </article>
          </div>

          <article className="panel">
            <h2>Alertas</h2>
            {stats.conflicts.length === 0 && stats.repeated.length === 0 && Object.keys(stats.rejected).length === 0 && (
              <p className="muted">Sin alertas en la última hora.</p>
            )}
            {stats.conflicts.length > 0 && (
              <>
                <h3 className="bad">Conflictos: la misma entrada entró por dos puertas ({stats.conflicts.length})</h3>
                <ul className="alerts">
                  {stats.conflicts.map((c) => (
                    <li key={`${c.ticketId}${c.laterAt}`}>
                      <strong>{c.holder}</strong>: entró por {c.firstCheckpoint} a las {time(c.firstAt)} y otra vez por {c.laterCheckpoint}{' '}
                      a las {time(c.laterAt)}. Revise con el titular.
                    </li>
                  ))}
                </ul>
              </>
            )}
            {stats.repeated.length > 0 && (
              <>
                <h3>Intentos con una entrada ya usada (última hora)</h3>
                <ul className="alerts">
                  {stats.repeated.map((r) => (
                    <li key={`${r.holder}${r.at}`}>
                      <strong>{r.holder}</strong> en {r.checkpoint} a las {time(r.at)}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {Object.keys(stats.rejected).length > 0 && (
              <>
                <h3>Rechazos de la última hora</h3>
                <ul className="rejections">
                  {Object.entries(stats.rejected).map(([k, v]) => (
                    <li key={k}>
                      <span className="pill bad">Rechazada</span>
                      <span>{REASON[k] ?? k}</span>
                      <strong className="num">{v}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </article>
          <p className="muted">Actualizado {time(stats.at)}</p>
        </>
      )}
    </section>
  );
}
