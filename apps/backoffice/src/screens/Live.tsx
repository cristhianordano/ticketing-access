import { SectorPlate } from '@acceso/design/SectorPlate';
import { useEffect, useState } from 'react';
import { EventPicker } from '../components/EventPicker';
import { Skeleton } from '../components/Skeleton';
import { TableScroll } from '../components/TableScroll';
import { api, errText, fmtInt } from '../lib/api';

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
/** Sin una respuesta en este tiempo, las cifras ya no son "en vivo". */
const STALE_MS = 12_000;
/** Una puerta sin escaneos en este tiempo, con gente por llegar, hay que mirarla. */
const IDLE_MS = 120_000;
const REASON: Record<string, string> = {
  already_used: 'Entrada ya usada',
  not_sold: 'No vendida',
  rejected_by_device: 'Rechazada en el celular',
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
const time = (iso: string) => new Date(iso).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ago = (iso: string | null, now: number) => {
  if (!iso) return 'sin datos';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`;
};

export function Live({ onFind }: { onFind?: (name: string) => void }) {
  const [ids, setIds] = useState<{ eventId: string; sessionId: string }>();
  const [stats, setStats] = useState<Stats>();
  const [error, setError] = useState('');
  /** Reloj del equipo en la última respuesta buena, y ahora: así los datos envejecen aunque el servidor no conteste. */
  const [seen, setSeen] = useState(0);
  const [clock, setClock] = useState(Date.now);

  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Consulta cada pocos segundos (suficiente para mirar un evento; sube a SSE solo si hace falta más inmediatez).
  useEffect(() => {
    if (!ids?.sessionId) return;
    let stop = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      // Pestaña oculta: no se consulta. Y nunca dos a la vez.
      if (document.hidden || running || stop) return;
      running = true;
      clearTimeout(timer);
      try {
        const next = await api<Stats>(`/v1/reports/live?eventId=${ids.eventId}&sessionId=${ids.sessionId}`, { timeoutMs: 8000 });
        if (!stop) {
          setStats(next);
          setSeen(Date.now());
          setError('');
        }
      } catch (e) {
        if (!stop) setError(errText(e));
      }
      running = false;
      if (!stop) timer = setTimeout(tick, REFRESH_MS);
    };
    const onVisible = () => void tick();
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ids]);

  return (
    <section className="stack">
      <EventPicker
        withSession
        onChange={(eventId, sessionId) => {
          setStats(undefined);
          setError('');
          setIds({ eventId, sessionId });
        }}
      />
      {!stats && error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!stats && !error && ids?.sessionId && <Skeleton />}
      {stats && <Board stats={stats} age={clock - seen} failed={error !== ''} onFind={onFind} />}
    </section>
  );
}

function Board({ stats, age, failed, onFind }: { stats: Stats; age: number; failed: boolean; onFind?: (name: string) => void }) {
  // `key` es lo que se busca: el id de la entrada si se conoce (los homónimos no se mezclan), si no el nombre.
  const who = (name: string, key = name) =>
    onFind ? (
      <button type="button" className="link" onClick={() => onFind(key)}>
        {name}
      </button>
    ) : (
      <strong>{name}</strong>
    );
  const stale = failed || age > STALE_MS;
  // Hora del servidor más lo que pasó desde que contestó.
  const now = Date.parse(stats.at) + Math.max(0, age);
  const { entered, issued, pending, lastMinute } = stats.totals;
  const pct = issued > 0 ? Math.min(100, Math.round((entered / issued) * 100)) : 0;
  const max = Math.max(0, ...stats.perMinute.map((m) => m.count));

  // Antes de que entre nadie, ninguna puerta es un problema.
  const gates = stats.checkpoints
    .map((c) => ({
      ...c,
      idle: entered > 0 && pending > 0 && (c.lastActivity === null || now - Date.parse(c.lastActivity) > IDLE_MS),
    }))
    .sort((a, b) => Number(b.idle) - Number(a.idle));
  const problems = [
    ...gates.filter((g) => g.idle).map((g) => `${g.name}: ${g.lastActivity ? `nada ${ago(g.lastActivity, now)}` : 'sin datos'}`),
    ...(stats.conflicts.length ? [`${stats.conflicts.length} ${stats.conflicts.length === 1 ? 'doble ingreso' : 'dobles ingresos'}`] : []),
  ];

  // Una persona que insiste ocupa una línea, no veinte.
  const repeated = new Map<string, { holder: string; checkpoint: string; at: string; times: number }>();
  for (const r of stats.repeated) {
    const key = `${r.holder}|${r.checkpoint}`;
    const prior = repeated.get(key);
    if (prior) prior.times++;
    else repeated.set(key, { ...r, times: 1 });
  }
  const rejected = Object.entries(stats.rejected);

  return (
    <>
      <div className={`live-status ${stale ? 'bad' : problems.length ? 'warn' : entered ? 'good' : ''}`}>
        {stale ? (
          <p role="alert">
            <strong>Sin conexión</strong> · datos de las {time(stats.at)}. Se reintenta solo.
          </p>
        ) : problems.length ? (
          <p role="status">
            <strong>Revisar:</strong> {problems.join(' · ')}
          </p>
        ) : (
          <p role="status">
            <strong>{entered ? 'Todo en orden' : 'Sin ingresos todavía'}</strong> · actualizado {time(stats.at)}
          </p>
        )}
      </div>

      <div className={stale ? 'stack stale' : 'stack'}>
        <section className="total-plate" aria-label="Ingresos">
          <p className="total-label">Ingresaron</p>
          <p className="total">{n(entered)}</p>
          <p className="total-meta">
            de {n(issued)} ({pct} %) · faltan {n(pending)} · {n(lastMinute)} en el último minuto
          </p>
        </section>

        <div className="two-col">
          <article className="panel">
            <h2>Puertas</h2>
            {gates.length === 0 && <p className="muted">Esta sede no tiene puertas.</p>}
            <ul className="gate-list">
              {gates.map((c) => (
                <li key={c.id}>
                  <strong>{c.name}</strong>
                  <span className="num">{n(c.entered)}</span>
                  <span className={c.idle ? 'bad' : 'muted'}>
                    {ago(c.lastActivity, now)}
                    {c.idle ? ' · revisar' : ''}
                  </span>
                </li>
              ))}
            </ul>
          </article>
          <article className="panel">
            <h2>Sectores</h2>
            {stats.sectors.map((s) => (
              <div key={s.id} className="meter">
                <div className="line">
                  <span className="with-plate">
                    <SectorPlate name={s.name} size="sm" />
                    <strong>{s.name}</strong>
                  </span>
                  <span>
                    {n(s.entered)} de {n(s.issued)}
                  </span>
                </div>
                <progress value={s.entered} max={Math.max(1, s.issued)} aria-label={`Ingresos en ${s.name}`} />
              </div>
            ))}
          </article>
        </div>

        {(stats.conflicts.length > 0 || repeated.size > 0 || rejected.length > 0) && (
          <article className="panel">
            <h2>Alertas</h2>
            {stats.conflicts.length > 0 && (
              <>
                <h3 className="bad">Entró dos veces</h3>
                <ul className="alerts">
                  {stats.conflicts.map((c) => (
                    <li key={`${c.ticketId}${c.laterAt}`}>
                      {who(c.holder, c.ticketId)} · {c.firstCheckpoint} {time(c.firstAt)} y {c.laterCheckpoint} {time(c.laterAt)}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {repeated.size > 0 && (
              <>
                <h3>Quiso entrar con una entrada ya usada</h3>
                <ul className="alerts">
                  {[...repeated.values()].map((r) => (
                    <li key={`${r.holder}${r.checkpoint}`}>
                      {who(r.holder)} · {r.checkpoint} {time(r.at)}
                      {r.times > 1 ? ` · ${r.times} veces` : ''}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {rejected.length > 0 && (
              <>
                <h3>Rechazos, última hora</h3>
                <ul className="rejections">
                  {rejected.map(([k, v]) => (
                    <li key={k}>
                      <span>{REASON[k] ?? 'Otro motivo'}</span>
                      <strong className="num">{v}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </article>
        )}

        <article className="panel">
          <h2>Ingresos por minuto</h2>
          {max === 0 ? (
            <p className="muted">Nadie en los últimos 30 minutos.</p>
          ) : (
            <>
              <svg
                viewBox={`0 0 ${stats.perMinute.length * 10} 60`}
                className="spark"
                role="img"
                aria-label={`Ingresos por minuto, últimos 30 minutos. Máximo ${max}, ahora ${lastMinute}.`}
                preserveAspectRatio="none"
              >
                {stats.perMinute.map((m, i) => (
                  <rect
                    key={m.minute}
                    x={i * 10 + 1}
                    width={8}
                    y={60 - (m.count / max) * 56}
                    height={(m.count / max) * 56 || 1.5}
                    rx={1}
                    className={m.count ? 'bar-on' : 'bar-off'}
                  />
                ))}
              </svg>
              <p className="spark-axis muted">
                <span>hace 30 min</span>
                <span>máximo {max}</span>
                <span>ahora</span>
              </p>
            </>
          )}
        </article>
      </div>
    </>
  );
}
