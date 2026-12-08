import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { LoadError } from '../components/LoadError';
import { Skeleton } from '../components/Skeleton';
import { TableScroll } from '../components/TableScroll';
import { ApiProblem, api, gs } from '../lib/api';

interface EventRow {
  id: string;
  name: string;
  status: string;
}
interface RateRow {
  id: string;
  sectorName: string;
  stage: string;
  price: number;
}
interface StockRow {
  rateId: string;
  sector: string;
  stage: string;
  emitted: number;
  sold: number;
  available: number;
  batches: number;
}
interface BatchResult {
  batchId: string;
  quantity: number;
  firstNumber: number;
  lastNumber: number;
  printed: boolean;
  printError?: string;
}

const errText = (e: unknown) => (e instanceof ApiProblem ? e.message : 'Error inesperado');

/** Registro de lotes de entradas físicas: cuántas numeradas hay para vender, y su impresión automática. */
export function Batches() {
  const [events, setEvents] = useState<EventRow[]>();
  const [eventId, setEventId] = useState('');
  const [rates, setRates] = useState<RateRow[]>([]);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [print, setPrint] = useState(true);
  const [last, setLast] = useState<BatchResult>();
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const [confirm, setConfirm] = useState<ConfirmSpec>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: tries solo existe para forzar el reintento
  useEffect(() => {
    api<{ events: EventRow[] }>('/v1/admin/events')
      .then(({ events }) => {
        setEvents(events.filter((e) => e.status !== 'closed'));
        const first = events.find((e) => e.status !== 'closed');
        if (first) setEventId(first.id);
      })
      .catch((e) => setMsg({ ok: false, text: errText(e) }));
  }, [tries]);

  const refresh = useCallback(async (id: string) => {
    const [ev, st] = await Promise.all([
      api<{ rates: RateRow[] }>(`/v1/admin/events/${id}`),
      api<{ stock: StockRow[] }>(`/v1/batches/stock?eventId=${id}`),
    ]);
    setRates(ev.rates);
    setStock(st.stock);
  }, []);

  useEffect(() => {
    if (!eventId) return;
    setLast(undefined);
    setMsg(undefined);
    refresh(eventId).catch((e) => setMsg({ ok: false, text: errText(e) }));
  }, [eventId, refresh]);

  /** Lanza el error si falla: el diálogo de confirmación lo muestra y sigue abierto. */
  async function register(rateId: string, quantity: number) {
    setBusy(true);
    setMsg(undefined);
    try {
      const r = await api<BatchResult>(`/v1/admin/rates/${rateId}/batches`, { body: { quantity, print } });
      setLast(r);
      setQty((q) => ({ ...q, [rateId]: '' }));
      setMsg(
        r.printed
          ? { ok: true, text: `Lote registrado: números ${r.firstNumber} a ${r.lastNumber}. Se imprimieron ${r.quantity} entradas.` }
          : {
              ok: false,
              text: `Lote registrado (números ${r.firstNumber} a ${r.lastNumber}), pero no se imprimió: ${r.printError ?? 'revise la impresora'}. Puede reimprimirlo abajo.`,
            },
      );
      // El lote ya existe: si falla solo la recarga, no se ofrece registrarlo otra vez.
      await refresh(eventId).catch((e) => setMsg({ ok: false, text: errText(e) }));
    } finally {
      setBusy(false);
    }
  }

  /** Cantidad, sector y monto a la vista antes de emitir: un cero de más se ve antes de gastar papel. */
  function ask(r: RateRow) {
    const quantity = Number(qty[r.id]);
    const what = `${quantity} entrada${quantity === 1 ? '' : 's'}`;
    setConfirm({
      title: 'Registrar lote',
      label: print ? `Registrar e imprimir ${what}` : `Registrar ${what}`,
      body: (
        <p>
          Se emiten <strong>{what}</strong> de {r.sectorName} ({r.stage}) a {gs(r.price)} cada una, por un total de{' '}
          <strong>{gs(quantity * r.price)}</strong>.{print ? ' Se imprimen ahora.' : ' No se imprimen.'}
        </p>
      ),
      onConfirm: () => register(r.id, quantity),
    });
  }

  async function reprint() {
    if (!last) return;
    setBusy(true);
    try {
      const r = await api<{ printed: number }>(`/v1/batches/${last.batchId}/print`, { body: {} });
      setMsg({ ok: true, text: `Se reimprimieron ${r.printed} etiquetas disponibles.` });
      setLast({ ...last, printed: true, printError: undefined });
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
  if (events.length === 0) return <p className="panel">No hay eventos abiertos para registrar lotes.</p>;

  return (
    <section className="stack">
      <div className="panel">
        <h2>Lotes de entradas físicas</h2>
        <p className="muted">
          Registre cuántas entradas numeradas tiene para vender. Se imprimen al registrarlas y esa cantidad es el stock disponible: cada
          venta toma la siguiente entrada impresa.
        </p>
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
        <label className="check">
          <input type="checkbox" checked={print} onChange={(e) => setPrint(e.target.checked)} />
          Imprimir en la impresora al registrar
        </label>
      </div>

      {msg && (
        <p className={msg.ok ? 'success-line' : 'error'} role="status">
          {msg.text}
        </p>
      )}
      {last && !last.printed && (
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={reprint}>
            Reimprimir lote {last.firstNumber}–{last.lastNumber}
          </button>
        </div>
      )}

      <article className="panel">
        <h2>Registrar un lote por tarifa</h2>
        <TableScroll label="Registrar un lote por tarifa">
          <table className="table">
            <thead>
              <tr>
                <th>Sector</th>
                <th>Etapa</th>
                <th className="num">Precio</th>
                <th>Cantidad del lote</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="with-plate">
                      <SectorPlate name={r.sectorName} size="sm" />
                      {r.sectorName}
                    </span>
                  </td>
                  <td>{r.stage}</td>
                  <td className="num">{gs(r.price)}</td>
                  <td>
                    <input
                      inputMode="numeric"
                      aria-label={`Cantidad de entradas para ${r.sectorName} ${r.stage}`}
                      value={qty[r.id] ?? ''}
                      onChange={(e) => setQty((q) => ({ ...q, [r.id]: e.target.value.replace(/\D/g, '') }))}
                      placeholder="0"
                      style={{ maxWidth: 140 }}
                    />
                  </td>
                  <td>
                    <button type="button" disabled={busy || !Number(qty[r.id])} onClick={() => ask(r)}>
                      Registrar lote
                    </button>
                  </td>
                </tr>
              ))}
              {rates.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    Este evento no tiene tarifas todavía.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableScroll>
      </article>

      <article className="panel">
        <h2>Stock</h2>
        {stock.length === 0 && <p className="muted">Todavía no hay lotes registrados en este evento.</p>}
        {stock.length > 0 && (
          <TableScroll label="Stock">
            <table className="table">
              <thead>
                <tr>
                  <th>Sector</th>
                  <th>Etapa</th>
                  <th className="num">Emitidas</th>
                  <th className="num">Vendidas</th>
                  <th className="num">Disponibles</th>
                </tr>
              </thead>
              <tbody>
                {stock.map((s) => (
                  <tr key={s.rateId}>
                    <td>{s.sector}</td>
                    <td>{s.stage}</td>
                    <td className="num">{s.emitted}</td>
                    <td className="num">{s.sold}</td>
                    <td className="num strong">{s.available}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </article>
      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}
    </section>
  );
}
