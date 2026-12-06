import { SectorPlate, sectorIndex } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MoneyInput } from '../components/MoneyInput';
import { Skeleton } from '../components/Skeleton';
import { TicketSheet } from '../components/TicketSheet';
import { ApiProblem, api, fmtInt, gs, type PrintableTicket } from '../lib/api';
import {
  change,
  emptyDraft,
  holdersFor,
  idempotencyKey,
  type Method,
  type Person,
  type Rate,
  type SaleDraft,
  toRequest,
  total,
  validate,
} from '../lib/sale';

interface SaleEvent {
  id: string;
  name: string;
  maxTicketsPerDocument: number;
  rates: Rate[];
}
interface Done {
  orderId: string;
  total: number;
  replayed: boolean;
  tickets: PrintableTicket[];
}

/** Billetes que más se reciben en caja; con "Exacto" son 4 opciones a la vista. */
const QUICK_BILLS = [20_000, 50_000, 100_000] as const;

const METHODS: Record<Method, string> = {
  cash: 'Efectivo',
  pos: 'Tarjeta (POS)',
  transfer: 'Transferencia / QR de pago',
  courtesy: 'Cortesía',
};

export function Sell({
  canCourtesy,
  shiftOpen,
  shiftUnverified,
  onGoShift,
  onSold,
}: {
  canCourtesy: boolean;
  shiftOpen: boolean;
  shiftUnverified?: boolean;
  onGoShift: () => void;
  onSold: () => void;
}) {
  const [events, setEvents] = useState<SaleEvent[]>();
  const [draft, setDraft] = useState<SaleDraft>(emptyDraft());
  const [received, setReceived] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done>();
  /** Lo que el cajero necesita a mano tras cobrar: se queda en pantalla hasta "Nueva venta". */
  const [receipt, setReceipt] = useState<{ method: Method; received?: number; change?: number }>();
  const [printing, setPrinting] = useState(false);
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string }>();
  const nonce = useRef(crypto.randomUUID());

  const load = useCallback(async () => {
    const { events } = await api<{ events: SaleEvent[] }>('/v1/catalog/sale');
    setEvents(events);
    setDraft((d) => (d.eventId || events.length !== 1 ? d : { ...d, eventId: events[0]?.id ?? '' }));
  }, []);
  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  const event = events?.find((e) => e.id === draft.eventId);
  const rates = event?.rates ?? [];
  const sum = total(draft, rates);
  const problem =
    validate(draft, rates) ??
    (shiftOpen
      ? null
      : shiftUnverified
        ? 'No se pudo verificar el turno de caja: reintente desde Caja'
        : 'Abra su turno de caja para vender');
  const holders = holdersFor(draft, rates);
  const vuelto = draft.method === 'cash' && received ? change(Number(received), sum) : null;

  const set = (patch: Partial<SaleDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setQty = (rate: Rate, delta: number) =>
    setDraft((d) => ({ ...d, qty: { ...d.qty, [rate.id]: Math.max(0, Math.min(rate.available, 50, (d.qty[rate.id] ?? 0) + delta)) } }));
  const setHolder = (i: number, patch: Partial<Person>) =>
    setDraft((d) => {
      const list = holdersFor(d, rates).map((h) => ({ ...h }));
      list[i] = { ...(list[i] as Person), ...patch };
      return { ...d, holders: list };
    });

  async function charge() {
    setBusy(true);
    setError('');
    try {
      const body = toRequest(draft, rates);
      const key = await idempotencyKey(nonce.current, body);
      setDone(await api<Done>('/v1/sales', { body, headers: { 'Idempotency-Key': key } }));
      setReceipt({
        method: draft.method,
        ...(draft.method === 'cash' && received ? { received: Number(received), ...(vuelto !== null ? { change: vuelto } : {}) } : {}),
      });
      nonce.current = crypto.randomUUID(); // la próxima venta, aunque sea igual, es otra
      onSold();
      void load();
    } catch (e) {
      setError(
        e instanceof ApiProblem
          ? e.status === 0
            ? `${e.message} Puede reintentar: la venta no se duplica.`
            : e.message
          : 'Error inesperado',
      );
    }
    setBusy(false);
  }

  function reset() {
    setDone(undefined);
    setReceipt(undefined);
    setReceived('');
    setDraft(emptyDraft(draft.eventId));
  }

  const availableBySector = [
    ...rates.reduce((m, r) => m.set(r.sectorName, (m.get(r.sectorName) ?? 0) + r.available), new Map<string, number>()),
  ];
  const holderSectors = rates
    .filter((r) => (draft.qty[r.id] ?? 0) > 0)
    .flatMap((r) => Array(draft.qty[r.id] ?? 0).fill(r.sectorName) as string[]);
  const breakdown = rates
    .filter((r) => (draft.qty[r.id] ?? 0) > 0)
    .map((r) => `${draft.qty[r.id]} ${r.sectorName}`)
    .join(' · ');
  const canCharge = !problem && !busy && !(draft.method === 'cash' && received !== '' && vuelto === null);
  // Atajo para el cajero que cobra todo el día: Ctrl + Enter desde cualquier campo. Se reasigna en cada render para usar el estado vigente.
  const chargeRef = useRef(charge);
  chargeRef.current = charge;
  useEffect(() => {
    if (done || !canCharge) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void chargeRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [done, canCharge]);

  if (done) {
    return (
      <section className="sold">
        <div className="panel success">
          <h2>{done.replayed ? 'Esta venta ya estaba registrada' : 'Venta registrada'}</h2>
          <p>
            {done.tickets.length} entrada{done.tickets.length > 1 ? 's' : ''} · <strong>{gs(done.total)}</strong>
          </p>
          <dl className="sum">
            <div>
              <dt>Orden N.º</dt>
              <dd>{done.orderId.slice(-8)}</dd>
            </div>
            {receipt && (
              <div>
                <dt>Medio de pago</dt>
                <dd>{METHODS[receipt.method]}</dd>
              </div>
            )}
            {receipt?.received !== undefined && (
              <div>
                <dt>Recibido</dt>
                <dd>{gs(receipt.received)}</dd>
              </div>
            )}
            {receipt?.change !== undefined && (
              <div className="strong">
                <dt>Vuelto a entregar</dt>
                <dd>{gs(receipt.change)}</dd>
              </div>
            )}
          </dl>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={printing}
              onClick={async () => {
                setPrinting(true);
                setPrintMsg(undefined);
                try {
                  const r = await api<{ printed: number }>(`/v1/orders/${done.orderId}/print`, { body: {} });
                  setPrintMsg({ ok: true, text: `Se enviaron ${r.printed} entrada${r.printed === 1 ? '' : 's'} a la impresora.` });
                } catch (e) {
                  setPrintMsg({ ok: false, text: e instanceof ApiProblem ? e.message : 'No se pudo imprimir' });
                }
                setPrinting(false);
              }}
            >
              {printing ? 'Imprimiendo…' : 'Imprimir en la impresora'}
            </button>
            <button type="button" onClick={() => window.print()}>
              Imprimir desde el navegador
            </button>
            <button type="button" onClick={reset}>
              Nueva venta
            </button>
          </div>
          {printMsg && (
            <p className={printMsg.ok ? 'success-line' : 'error'} role="status">
              {printMsg.text}
              {!printMsg.ok && ' Puede usar “Imprimir desde el navegador” o reintentar: la venta ya está registrada.'}
            </p>
          )}
        </div>
        <TicketSheet tickets={done.tickets} />
      </section>
    );
  }

  if (!events)
    return error ? (
      <p className="error" role="alert">
        {error}
      </p>
    ) : (
      <Skeleton />
    );
  if (events.length === 0) return <p className="panel">No hay eventos a la venta.</p>;

  return (
    <div className="sell">
      <header className="event-strip">
        <h1>{event?.name ?? 'Elija un evento'}</h1>
        {availableBySector.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: lista de datos con nombre, no un conjunto de campos de formulario
          <div className="avail" role="group" aria-label="Entradas disponibles por sector">
            <span>Disponibles</span>
            {availableBySector.map(([name, n]) => (
              <span key={name} className="avail-item" title={name}>
                <SectorPlate name={name} size="sm" />
                <span className="num">{fmtInt(n)}</span>
                <span className="sr-only"> {name}</span>
              </span>
            ))}
          </div>
        )}
      </header>
      <div className="stack">
        {!shiftOpen && (
          <div className="notice" role="status">
            Necesita un turno de caja abierto para vender.{' '}
            <button type="button" className="link" onClick={onGoShift}>
              Abrir turno
            </button>
          </div>
        )}

        <section className="panel">
          <h2>1. Entradas</h2>
          {events.length > 1 && (
            <label>
              Evento
              <select value={draft.eventId} onChange={(e) => set({ ...emptyDraft(e.target.value) })}>
                <option value="">Elegir…</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {event && (
            <p className="muted">
              {event.name} · máximo {event.maxTicketsPerDocument} entradas por documento
            </p>
          )}
          <ul className="rates">
            {rates.map((r) => (
              <li key={r.id}>
                <SectorPlate name={r.sectorName} />
                <div className="rate-info">
                  <strong>{r.sectorName}</strong>
                  {r.stage.trim().toLowerCase() !== r.sectorName.trim().toLowerCase() && <span className="muted"> · {r.stage}</span>}
                  <div className="rate-price">
                    <span className="rate-left">Quedan {fmtInt(r.available)}</span>
                    {r.available <= 20 && <span className="pill warn">Quedan pocas</span>}
                  </div>
                </div>
                <span className="rate-amount num">{gs(r.price)}</span>
                <div className="stepper">
                  <button type="button" aria-label={`Quitar una ${r.sectorName}`} onClick={() => setQty(r, -1)} disabled={!draft.qty[r.id]}>
                    <Icon name="minus" />
                  </button>
                  <output aria-label={`Cantidad ${r.sectorName}`} style={{ color: `var(--sector-${sectorIndex(r.sectorName)})` }}>
                    {draft.qty[r.id] ?? 0}
                  </output>
                  <button
                    type="button"
                    aria-label={`Agregar una ${r.sectorName}`}
                    onClick={() => setQty(r, 1)}
                    disabled={(draft.qty[r.id] ?? 0) >= Math.min(r.available, 50)}
                  >
                    <Icon name="plus" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <h2>2. Comprador</h2>
          <div className="two">
            <label>
              Nombre y apellido
              <input
                value={draft.buyer.name}
                onChange={(e) => set({ buyer: { ...draft.buyer, name: e.target.value } })}
                autoComplete="off"
              />
            </label>
            <label>
              Documento
              <input
                value={draft.buyer.document}
                onChange={(e) => set({ buyer: { ...draft.buyer, document: e.target.value } })}
                inputMode="numeric"
                autoComplete="off"
              />
            </label>
          </div>
        </section>

        {holders.length > 0 && (
          <section className="panel">
            <h2>3. A nombre de quién va cada entrada</h2>
            <label className="check">
              <input type="checkbox" checked={draft.firstIsBuyer} onChange={(e) => set({ firstIsBuyer: e.target.checked })} /> La primera
              entrada es del comprador
            </label>
            {holders.map((h, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: las filas se identifican por su posición en la compra
              <div className="holder-row" key={i}>
                <SectorPlate name={holderSectors[i] ?? ''} size="sm" />
                <label>
                  <span className="sr-only">Entrada {i + 1} · </span>Nombre
                  <input
                    value={h.name}
                    disabled={i === 0 && draft.firstIsBuyer}
                    onChange={(e) => setHolder(i, { name: e.target.value })}
                    autoComplete="off"
                  />
                </label>
                <label>
                  <span className="sr-only">Entrada {i + 1} · </span>Documento
                  <input
                    value={h.document}
                    disabled={i === 0 && draft.firstIsBuyer}
                    onChange={(e) => setHolder(i, { document: e.target.value })}
                    inputMode="numeric"
                    autoComplete="off"
                  />
                </label>
                {i === 0 && draft.firstIsBuyer ? (
                  <span className="pill ink">Comprador</span>
                ) : (
                  <span className="holder-tag">Entrada {i + 1}</span>
                )}
              </div>
            ))}
          </section>
        )}
      </div>

      <aside className="checkout">
        <section className="total-plate" aria-label="Resumen de la venta">
          <p className="total-label">Total de la venta</p>
          <p className="total" aria-live="polite">
            {gs(sum)}
          </p>
          <p className="total-meta">{breakdown || 'Sin entradas todavía'}</p>
        </section>
        <h2>Cobro</h2>
        <label>
          Medio de pago
          <select value={draft.method} onChange={(e) => set({ method: e.target.value as Method, reference: '' })}>
            {(Object.keys(METHODS) as Method[])
              .filter((m) => m !== 'courtesy' || canCourtesy)
              .map((m) => (
                <option key={m} value={m}>
                  {METHODS[m]}
                </option>
              ))}
          </select>
        </label>
        {(draft.method === 'pos' || draft.method === 'transfer') && (
          <label>
            N.º de operación
            <input value={draft.reference} onChange={(e) => set({ reference: e.target.value })} autoComplete="off" />
          </label>
        )}
        {draft.method === 'cash' && (
          <label>
            Recibido (₲)
            <MoneyInput value={received} onChange={setReceived} />
          </label>
        )}
        {draft.method === 'cash' && sum > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: grupo de botones con nombre, no un conjunto de campos de formulario
          <div className="quick-cash" role="group" aria-label="Recibido rápido">
            <button type="button" onClick={() => setReceived(String(sum))}>
              Exacto
            </button>
            {QUICK_BILLS.map((b) => (
              <button type="button" key={b} onClick={() => setReceived(String(b))}>
                {gs(b)}
              </button>
            ))}
          </div>
        )}
        {draft.method === 'cash' && received !== '' && (
          <p className={vuelto === null ? 'vuelto bad' : 'vuelto'} role="status">
            {vuelto === null ? (
              'El monto recibido no alcanza'
            ) : (
              <>
                <span>Vuelto:</span> <span className="num">{gs(vuelto)}</span>
              </>
            )}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {problem && sum >= 0 && (
          <p className="muted" role="status">
            {problem}
          </p>
        )}
        <button
          type="button"
          className="primary big"
          disabled={!!problem || busy || (draft.method === 'cash' && received !== '' && vuelto === null)}
          onClick={charge}
        >
          {busy ? 'Registrando…' : `Cobrar ${gs(sum)}`}
        </button>
        <p className="kbd-hint">Ctrl + Enter para cobrar</p>
      </aside>
      <div className="charge-bar">
        <div className="charge-info">
          <p className="total">{gs(sum)}</p>
          {problem && <p className="charge-why">{problem}</p>}
        </div>
        <button type="button" disabled={!canCharge} onClick={charge}>
          {busy ? 'Registrando…' : 'Cobrar'}
        </button>
      </div>
    </div>
  );
}

/** Iconos dibujados, de un solo trazo y mismo grosor, para los controles de cantidad. */
function Icon({ name }: { name: 'plus' | 'minus' }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path d={name === 'plus' ? 'M9 3v12M3 9h12' : 'M3 9h12'} stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="square" />
    </svg>
  );
}
