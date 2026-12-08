import type { Permission } from '@acceso/contracts';
import { SectorPlate } from '@acceso/design/SectorPlate';
import { useEffect, useState } from 'react';
import { EventPicker } from '../components/EventPicker';
import { TableScroll } from '../components/TableScroll';
import { ApiProblem, api, fmtInt, gs, when } from '../lib/api';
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

const METHOD: Record<string, string> = { cash: 'Efectivo', pos: 'Tarjeta (POS)', transfer: 'Transferencia', courtesy: 'Cortesías' };
/** Siempre se muestran los tres medios de cobro, aunque no haya movimiento; cortesías solo si las hubo. */
const ALWAYS_SHOWN = ['cash', 'transfer', 'pos'];
const paidRows = (byMethod: Record<string, number>) =>
  [...ALWAYS_SHOWN, ...Object.keys(byMethod).filter((m) => !ALWAYS_SHOWN.includes(m))].map((m) => [m, byMethod[m] ?? 0] as const);
const REASON: Record<string, string> = {
  already_used: 'Entrada ya usada',
  void: 'Anulada',
  replaced: 'QR reemplazado',
  document_mismatch: 'Documento no coincide',
  wrong_sector: 'Sector incorrecto',
  wrong_session: 'Otra fecha',
  unknown_ticket: 'No existe',
};
const n = fmtInt;

export function Reports({ permissions }: { permissions: Permission[] }) {
  const [eventId, setEventId] = useState('');
  const [report, setReport] = useState<EventReport>();
  const [cash, setCash] = useState<CashRow[]>();
  const [cashFailed, setCashFailed] = useState(false);
  const [cashTries, setCashTries] = useState(0);
  const [error, setError] = useState('');
  // Solo administración y contabilidad bajan listas con nombres y documentos (la API también lo exige).
  const canExport = permissions.includes('report.export');
  const canSeeCash = permissions.includes('report.cash');

  useEffect(() => {
    if (!eventId) return;
    setReport(undefined);
    let current = true; // si se cambia de evento antes de que llegue la respuesta, la vieja se descarta
    api<EventReport>(`/v1/reports/event/${eventId}`).then(
      (r) => current && setReport(r),
      (e) =>
        current && setError(e instanceof ApiProblem ? e.message : 'No se pudo cargar el reporte. Revise la conexión e intente de nuevo.'),
    );
    return () => {
      current = false;
    };
  }, [eventId]);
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
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {report && (
        <>
          <div className="two-col">
            <article className="panel">
              <h2>Asistencia por fecha</h2>
              <TableScroll label="Asistencia por fecha">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Vendidas</th>
                      <th>Ingresaron</th>
                      <th>No vinieron</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.sessions.map((s) => (
                      <tr key={s.id}>
                        <td>
                          {s.idx + 1}. {dateTime(s.startsAt)}
                        </td>
                        <td>{n(s.issued)}</td>
                        <td>{n(s.entered)}</td>
                        <td>{n(s.absent)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </article>

            <article className="panel">
              <h2>Por sector</h2>
              <TableScroll label="Por sector">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Sector</th>
                      <th>Vigentes</th>
                      <th>Anuladas</th>
                      <th>Cortesías</th>
                      <th>Recaudado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.sectors.map((s) => (
                      <tr key={s.name}>
                        <td>
                          <span className="with-plate">
                            <SectorPlate name={s.name} size="sm" />
                            {s.name}
                          </span>
                        </td>
                        <td>{n(s.issued)}</td>
                        <td>{n(s.voided)}</td>
                        <td>{n(s.courtesy)}</td>
                        <td>{gs(s.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </article>
            <article className="panel">
              <h2>Dinero</h2>
              <dl className="sum">
                {paidRows(report.money.byMethod).map(([m, v]) => (
                  <div key={m}>
                    <dt>Cobrado · {METHOD[m] ?? m}</dt>
                    <dd>{gs(v)}</dd>
                  </div>
                ))}
                <div>
                  <dt>Total cobrado</dt>
                  <dd>{gs(report.money.gross)}</dd>
                </div>
                {Object.entries(report.money.refundsByMethod).map(([m, v]) => (
                  <div key={m}>
                    <dt>Devuelto · {METHOD[m] ?? m}</dt>
                    <dd>−{gs(v)}</dd>
                  </div>
                ))}
              </dl>
              <section className="total-plate" aria-label="Neto cobrado">
                <p className="total-label">Neto</p>
                <p className="total">{gs(report.money.net)}</p>
              </section>
            </article>
            <article className="panel">
              <h2>En las puertas</h2>
              <ul className="chips">
                <li>
                  Conflictos sin conexión: <strong>{report.access.conflicts}</strong>
                </li>
                <li>
                  Ingresos manuales: <strong>{report.access.manual}</strong>
                </li>
                {Object.entries(report.access.rejectedByReason).map(([k, v]) => (
                  <li key={k}>
                    {REASON[k] ?? (k.startsWith('invalid_qr') ? 'QR falso' : k)}: <strong>{v}</strong>
                  </li>
                ))}
              </ul>
            </article>
          </div>
        </>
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
                  {cash.map((c) => (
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
        </article>
      )}
    </section>
  );
}
