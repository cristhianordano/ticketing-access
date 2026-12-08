import type { Permission } from '@acceso/contracts';
import { useCallback, useEffect, useState } from 'react';
import { LoadError } from '../components/LoadError';
import { Skeleton } from '../components/Skeleton';
import { TableScroll } from '../components/TableScroll';
import { ApiProblem, api, gs } from '../lib/api';
import { formatRanges, parseNumbers } from '../lib/numbers';

interface SaleEvent {
  id: string;
  name: string;
  status: string;
}
interface Board {
  pool: { available: number; assigned: number; sold: number; void: number; printed: number };
  cashiers: {
    userId: string;
    name: string;
    pending: number;
    sold: number;
    soldAmount: number;
    pendingFrom: number | null;
    pendingTo: number | null;
    openShift: boolean;
  }[];
}
interface UserRow {
  id: string;
  name: string;
  grants: { role: string }[];
  active: boolean;
}

const errText = (e: unknown) => (e instanceof ApiProblem ? e.message : 'Error inesperado');

/** Control de entradas físicas: qué números tiene cada cajero, cuántos vendió y cuánto debe rendir. */
export function Control({ permissions }: { permissions: Permission[] }) {
  // Para elegir a quién entregar hace falta ver la lista de usuarios.
  const canAssign = permissions.includes('user.manage');
  const [events, setEvents] = useState<SaleEvent[]>();
  const [eventId, setEventId] = useState('');
  const [board, setBoard] = useState<Board>();
  const [people, setPeople] = useState<UserRow[]>([]);
  const [cashierId, setCashierId] = useState('');
  const [numbersText, setNumbersText] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tries solo existe para forzar el reintento
  useEffect(() => {
    api<{ events: SaleEvent[] }>('/v1/admin/events')
      .then(({ events }) => {
        const open = events.filter((e) => e.status !== 'closed');
        setEvents(open);
        if (open[0]) setEventId(open[0].id);
      })
      .catch((e) => setMsg({ ok: false, text: errText(e) }));
    if (canAssign) {
      api<{ users: UserRow[] }>('/v1/admin/users')
        .then(({ users }) =>
          setPeople(users.filter((u) => u.active && u.grants.some((g) => g.role === 'cashier' || g.role === 'supervisor'))),
        )
        .catch(() => setPeople([]));
    }
  }, [canAssign, tries]);

  const refresh = useCallback(async (id: string) => {
    if (!id) return;
    setBoard(await api<Board>(`/v1/physical/control?eventId=${id}`));
  }, []);

  useEffect(() => {
    refresh(eventId).catch((e) => setMsg({ ok: false, text: errText(e) }));
  }, [eventId, refresh]);

  const parsed = parseNumbers(numbersText);

  async function assign() {
    if (!('numbers' in parsed)) return setMsg({ ok: false, text: parsed.error });
    setBusy(true);
    setMsg(undefined);
    try {
      const r = await api<{ assigned: number; numbers: number[] }>('/v1/physical/assign', {
        body: { eventId, cashierId, numbers: parsed.numbers },
      });
      setMsg({ ok: true, text: `Asignadas ${r.assigned} entradas (${formatRanges(r.numbers)}) al puesto.` });
      setNumbersText('');
      await refresh(eventId);
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
    setBusy(false);
  }

  if (!events)
    return msg && !msg.ok ? (
      <LoadError
        text={`No se pudo cargar la pantalla. ${msg.text}`}
        onRetry={() => {
          setMsg(undefined);
          setTries((t) => t + 1);
        }}
      />
    ) : (
      <Skeleton />
    );
  if (events.length === 0) return <p className="panel">No hay eventos abiertos.</p>;

  return (
    <section className="stack">
      <div className="panel">
        <h2>Control de entradas físicas</h2>
        <label>
          Evento
          <select value={eventId} onChange={(e) => setEventId(e.target.value)}>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {board && (
        <div className="kpis">
          <div className="kpi">
            <span>Impresas</span>
            <strong className="num">{board.pool.printed}</strong>
          </div>
          <div className="kpi">
            <span>En bodega</span>
            <strong className="num">{board.pool.available}</strong>
          </div>
          <div className="kpi">
            <span>En puestos</span>
            <strong className="num">{board.pool.assigned}</strong>
          </div>
          <div className="kpi">
            <span>Vendidas</span>
            <strong className="num">{board.pool.sold}</strong>
          </div>
          <div className="kpi">
            <span>Anuladas</span>
            <strong className="num">{board.pool.void}</strong>
          </div>
        </div>
      )}

      {msg && (
        <p className={msg.ok ? 'success-line' : 'error'} role="status">
          {msg.text}
        </p>
      )}

      <article className="panel">
        <h2>Entregar números a un puesto</h2>
        {people.length === 0 && canAssign && <p className="muted">No hay cajeros activos. Cree los usuarios en Usuarios.</p>}
        {!canAssign && <p className="muted">Solo administración puede entregar números a un puesto.</p>}
        {canAssign && (
          <>
            <div className="two">
              <label>
                Cajero
                <select value={cashierId} onChange={(e) => setCashierId(e.target.value)}>
                  <option value="">Elegir…</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Números
                <input value={numbersText} onChange={(e) => setNumbersText(e.target.value)} placeholder="1-50" inputMode="numeric" />
              </label>
            </div>
            <p className="muted" role="status">
              {'numbers' in parsed ? `${parsed.numbers.length} entradas para entregar` : numbersText.trim() ? parsed.error : ''}
            </p>
            <div className="row">
              <button type="button" className="primary" disabled={busy || !cashierId || !('numbers' in parsed)} onClick={assign}>
                Asignar al puesto
              </button>
            </div>
          </>
        )}
      </article>

      <article className="panel">
        <h2>Por cajero</h2>
        {board && board.cashiers.length === 0 && <p className="muted">Ningún puesto tiene entradas todavía.</p>}
        {board && board.cashiers.length > 0 && (
          <TableScroll label="Por cajero">
            <table className="table">
              <thead>
                <tr>
                  <th>Cajero</th>
                  <th>Turno</th>
                  <th className="num">Sin vender en el puesto</th>
                  <th>Números</th>
                  <th className="num">Vendidas</th>
                  <th className="num">Monto vendido</th>
                </tr>
              </thead>
              <tbody>
                {board.cashiers.map((c) => (
                  <tr key={c.userId}>
                    <td>{c.name}</td>
                    <td>{c.openShift ? <span className="pill good">Abierto</span> : <span className="pill">Cerrado</span>}</td>
                    <td className="num strong">{c.pending}</td>
                    <td>{c.pendingFrom !== null && c.pendingTo !== null ? `${c.pendingFrom}–${c.pendingTo}` : '—'}</td>
                    <td className="num">{c.sold}</td>
                    <td className="num">{gs(c.soldAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </article>
    </section>
  );
}
