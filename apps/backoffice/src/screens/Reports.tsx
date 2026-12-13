import type { Permission } from '@acceso/contracts';
import { SectorPlate } from '@acceso/design/SectorPlate';
import { useEffect, useState } from 'react';
import { EventPicker } from '../components/EventPicker';
import { LoadError } from '../components/LoadError';
import { Skeleton } from '../components/Skeleton';
import { TableScroll } from '../components/TableScroll';
import { api, errText, fmtInt, gs, when } from '../lib/api';
import { dateTime } from '../lib/dates';

interface EventReport {
  event: { id: string; name: string; status: string };
  sessions: { id: string; idx: number; startsAt: string; issued: number; entered: number; absent: number }[];
  sectors: { name: string; issued: number; voided: number; courtesy: number; revenue: number }[];
  money: { gross: number; refunds: number; net: number; byMethod: Record<string, number>; refundsByMethod: Record<string, number> };
  access: { rejectedByReason: Record<string, number>; conflicts: number; manual: number };
}
interface CashRow {
  shiftId: string;
  user: string;
  openedAt: string;
  closedAt: string | null;
  opening: number;
  cashSales: number;
  otherSales: number;
  cashRefunds: number;
  expected: number;
  declared: number | null;
  difference: number | null;
}

const METHOD: Record<string, string> = { cash: 'Efectivo', pos: 'Tarjeta', transfer: 'Transferencia', courtesy: 'Cortesías' };
/** Siempre se muestran los tres medios de cobro, aunque no haya movimiento; cortesías solo si las hubo. */
const ALWAYS_SHOWN = ['cash', 'transfer', 'pos'];
const paidRows = (byMethod: Record<string, number>) =>
  [...ALWAYS_SHOWN, ...Object.keys(byMethod).filter((m) => !ALWAYS_SHOWN.includes(m))].map((m) => [m, byMethod[m] ?? 0] as const);
const REASON: Record<string, string> = {
  already_used: 'Entrada ya usada',
  void: 'Anulada',
  replaced: 'QR reemplazado',
  document_mismatch: 'Documento no coincide',
  not_sold: 'No vendida',
  rejected_by_device: 'Rechazada en el celular',
  wrong_sector: 'Sector incorrecto',
  wrong_session: 'Otra fecha',
  unknown_ticket: 'No existe',
};
const n = fmtInt;
/** Cierres que se muestran antes de "Ver todos". */
const CASH_SHOWN = 5;

export function Reports({ permissions }: { permissions: Permission[] }) {
  const [eventId, setEventId] = useState('');
  const [report, setReport] = useState<EventReport>();
  const [cash, setCash] = useState<CashRow[]>();
  const [cashFailed, setCashFailed] = useState(false);
  const [cashTries, setCashTries] = useState(0);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [allCash, setAllCash] = useState(false);
  // Solo administración y contabilidad bajan listas con nombres y documentos (la API también lo exige).
  const canExport = permissions.includes('report.export');
  const canSeeCash = permissions.includes('report.cash');
  // Un cierre que no cuadra no puede quedar escondido tras "Ver los N": van primero (el orden es estable).
  const hasDiff = (c: CashRow) => c.difference !== null && c.difference !== 0;
  const sortedCash = [...(cash ?? [])].sort((a, b) => Number(hasDiff(b)) - Number(hasDiff(a)));
  const offCount = sortedCash.filter(hasDiff).length;

  // biome-ignore lint/correctness/useExhaustiveDependencies: tries solo existe para forzar el reintento
  useEffect(() => {
    if (!eventId) return;
    setReport(undefined);
    setError('');
    let current = true; // si se cambia de evento antes de que llegue la respuesta, la vieja se descarta
    api<EventReport>(`/v1/reports/event/${eventId}`).then(
      (r) => current && setReport(r),
      (e) => current && setError(errText(e)),
    );
    return () => {
      current = false;
    };
  }, [eventId, tries]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: cashTries solo existe para forzar el reintento
  useEffect(() => {
    if (!canSeeCash) return;
    setCashFailed(false);
    api<{ shifts: CashRow[] }>('/v1/reports/cash').then(
      (r) => setCash(r.shifts),
      () => setCashFailed(true),
    );
  }, [canSeeCash, cashTries]);

  return (
    <section className="stack">
      <div className="toolbar">
        <EventPicker withSession={false} onChange={(id) => setEventId(id)} />
        {canExport && eventId && (
          <details className="menu-details">
            <summary className="btn small">Descargar Excel</summary>
            <div className="menu-details-list">
              <span className="muted small">Contiene datos personales</span>
              <a className="btn small" href={`/v1/reports/tickets.csv?eventId=${eventId}`} download>
                Entradas
              </a>
              <a className="btn small" href={`/v1/reports/sales.csv?eventId=${eventId}`} download>
                Ventas
              </a>
              <a className="btn small" href="/v1/reports/cash.csv" download>
                Cierres de caja
              </a>
            </div>
          </details>
        )}
      </div>
      {error && <LoadError text={error} onRetry={() => setTries((t) => t + 1)} />}
      {!report && !error && eventId && <Skeleton />}

      {report && (
        <div className="two-col">
          {/* Lo que se viene a mirar: cuánto entró en caja y cuánta gente fue. */}
          <article className="panel">
            <h2>Dinero</h2>
            <section className="total-plate" aria-label="Neto cobrado">
              <p className="total-label">Neto</p>
              <p className="total">{gs(report.money.net)}</p>
            </section>
            <dl className="sum">
              {paidRows(report.money.byMethod)
                .filter(([, v]) => v !== 0)
                .map(([m, v]) => (
                  <div key={m}>
                    <dt>{METHOD[m] ?? m}</dt>
                    <dd>{gs(v)}</dd>
                  </div>
                ))}
              {report.money.net > report.sectors.reduce((t, s) => t + s.revenue, 0) && (
                <div>
                  <dt>Incluye anuladas sin devolución</dt>
                  <dd>{gs(report.money.net - report.sectors.reduce((t, s) => t + s.revenue, 0))}</dd>
                </div>
              )}
              {Object.entries(report.money.refundsByMethod).map(([m, v]) => (
                <div key={m}>
                  <dt>Devuelto · {METHOD[m] ?? m}</dt>
                  <dd>−{gs(v)}</dd>
                </div>
              ))}
            </dl>
          </article>

          <article className="panel">
            <h2>Asistencia</h2>
            <ul className="report-list">
              {report.sessions.map((s) => (
                <li key={s.id}>
                  <strong>{dateTime(s.startsAt)}</strong>
                  {Date.parse(s.startsAt) > Date.now() && s.entered === 0 ? (
                    <span className="muted">{n(s.issued)} vendidas · todavía no empezó</span>
                  ) : (
                    <span>
                      Ingresaron {n(s.entered)} de {n(s.issued)} · faltaron {n(s.absent)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </article>

          <article className="panel">
            <h2>Por sector</h2>
            <ul className="report-list">
              {report.sectors.map((s) => (
                <li key={s.name}>
                  <span className="with-plate">
                    <SectorPlate name={s.name} size="sm" />
                    <strong>{s.name}</strong>
                  </span>
                  <span>
                    {n(s.issued)} vendidas · {gs(s.revenue)}
                  </span>
                  {(s.voided > 0 || s.courtesy > 0) && (
                    <span className="muted">
                      {[s.voided > 0 && `${n(s.voided)} anuladas`, s.courtesy > 0 && `${n(s.courtesy)} cortesías`]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </article>

          <details className="panel more">
            <summary>Problemas en las puertas</summary>
            <dl className="sum">
              <div>
                <dt>Entraron dos veces (sin conexión)</dt>
                <dd>{report.access.conflicts}</dd>
              </div>
              <div>
                <dt>Ingresos a mano</dt>
                <dd>{report.access.manual}</dd>
              </div>
              {Object.entries(report.access.rejectedByReason).map(([k, v]) => (
                <div key={k}>
                  <dt>{REASON[k] ?? (k.startsWith('invalid_qr') ? 'QR falso' : 'Otro motivo')}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      )}

      {canSeeCash && cashFailed && (
        <article className="panel">
          <h2>Cierres de caja</h2>
          <p className="error" role="alert">
            No se pudieron cargar los cierres de caja.
          </p>
          <button type="button" onClick={() => setCashTries((t) => t + 1)}>
            Reintentar
          </button>
        </article>
      )}

      {canSeeCash && cash && (
        <article className="panel">
          <h2>Cierres de caja</h2>
          <p className="muted">
            De todos los eventos.
            {offCount > 0 && ` ${offCount} con diferencia, primero.`}
          </p>
          {cash.length === 0 ? (
            <p className="muted">No hay turnos registrados.</p>
          ) : (
            <TableScroll label="Cierres de caja">
              <table className="table">
                <thead>
                  <tr>
                    <th>Cajero</th>
                    <th>Abrió</th>
                    <th>Cerró</th>
                    <th>Debería haber</th>
                    <th>Declaró</th>
                    <th>Diferencia</th>
                  </tr>
                </thead>
                <tbody>
                  {(allCash ? sortedCash : sortedCash.slice(0, CASH_SHOWN)).map((c) => (
                    <tr key={c.shiftId}>
                      <td>{c.user}</td>
                      <td>{when(c.openedAt)}</td>
                      <td>{c.closedAt ? when(c.closedAt) : <span className="pill warn">Abierto</span>}</td>
                      <td>{gs(c.expected)}</td>
                      <td>{c.declared === null ? '—' : gs(c.declared)}</td>
                      <td className={c.difference === null ? 'muted' : c.difference === 0 ? 'good' : 'bad'}>
                        {c.difference === null
                          ? '—'
                          : c.difference === 0
                            ? 'Cuadra'
                            : `${c.difference > 0 ? 'Sobra' : 'Falta'} ${gs(Math.abs(c.difference))}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
          {cash.length > CASH_SHOWN && (
            <button type="button" className="ghost small start" onClick={() => setAllCash(!allCash)}>
              {allCash ? 'Ver menos' : `Ver los ${cash.length}`}
            </button>
          )}
        </article>
      )}
    </section>
  );
}
