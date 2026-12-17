import { SectorPlate, sectorIndex } from '@acceso/design/SectorPlate';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { CashTender } from '../components/CashTender';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { Help } from '../components/Help';
import { Holders } from '../components/Holders';
import { LoadError } from '../components/LoadError';
import { PersonFields } from '../components/PersonFields';
import { Skeleton } from '../components/Skeleton';
import { TicketSheet } from '../components/TicketSheet';
import { ApiProblem, api, fmtInt, gs, type PrintableTicket } from '../lib/api';
import {
  change,
  emptyDraft,
  holdersFor,
  idempotencyKey,
  METHOD_LABEL,
  type Method,
  type Person,
  type Rate,
  type SaleDraft,
  ticketCount,
  toRequest,
  total,
  validate,
} from '../lib/sale';

interface SaleEvent {
  id: string;
  name: string;
  maxTicketsPerDocument: number;
  requireHolderName: boolean;
  requireHolderDocument: boolean;
  rates: Rate[];
}
interface Done {
  orderId: string;
  total: number;
  replayed: boolean;
  tickets: PrintableTicket[];
}

/** Hasta aquí los titulares se ven todos juntos; con más, de a uno. */
const MAX_LISTED = 3;

const METHODS = METHOD_LABEL;

interface Receipt {
  method: Method;
  received?: number;
  change?: number;
}
/** En celular la venta va en tres pasos; en escritorio se ven juntos. */
type Step = 'pick' | 'buyer' | 'pay';
/** Lo que sobrevive al cambiar de pantalla: la venta a medio cargar, o el vuelto por entregar. */
export interface SaleMemory {
  draft: SaleDraft;
  received: string;
  step: Step;
  done: Done | undefined;
  receipt: Receipt | undefined;
  /** Se conserva para que reintentar un cobro cortado no duplique la venta. */
  nonce: string;
}

const SALE_KEY = 'acceso-venta';

export function loadSale(): SaleMemory | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(SALE_KEY) ?? '') as SaleMemory;
  } catch {
    return undefined;
  }
}

/** Al salir no quedan datos del comprador en el equipo. */
export function forgetSale(memory: RefObject<SaleMemory | undefined>) {
  memory.current = undefined;
  sessionStorage.removeItem(SALE_KEY);
}

export function Sell({
  canCourtesy,
  canConfirmIdentity,
  shiftOpen,
  shiftUnverified,
  shiftLoading,
  memory,
  onGoShift,
  onSold,
  onCart,
}: {
  canCourtesy: boolean;
  /** Supervisor o administrador: puede aceptar un documento que ya figura con otro nombre. */
  canConfirmIdentity: boolean;
  shiftOpen: boolean;
  shiftUnverified?: boolean;
  shiftLoading: boolean;
  memory: RefObject<SaleMemory | undefined>;
  onGoShift: () => void;
  onSold: () => void;
  /** Avisa si hay una venta en curso: en celular la barra de cobro reemplaza al acceso rápido. */
  onCart: (active: boolean) => void;
}) {
  const [saved] = useState(() => memory.current);
  const [events, setEvents] = useState<SaleEvent[]>();
  const [draft, setDraft] = useState<SaleDraft>(saved?.draft ?? emptyDraft());
  const [received, setReceived] = useState(saved?.received ?? '');
  const [step, setStep] = useState<Step>(saved?.step ?? 'pick');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | undefined>(saved?.done);
  /** Lo que el cajero necesita a mano tras cobrar: se queda en pantalla hasta "Nueva venta". */
  const [receipt, setReceipt] = useState<Receipt | undefined>(saved?.receipt);
  const [printing, setPrinting] = useState(false);
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string }>();
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  const nonce = useRef(saved?.nonce ?? crypto.randomUUID());
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    memory.current = { draft, received, step, done, receipt, nonce: nonce.current };
    sessionStorage.setItem(SALE_KEY, JSON.stringify(memory.current));
  }, [memory, draft, received, step, done, receipt]);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const { events } = await api<{ events: SaleEvent[] }>('/v1/catalog/sale');
      setEvents(events);
      // Un borrador de un evento que ya no está a la venta se descarta.
      setDraft((d) => (events.some((e) => e.id === d.eventId) ? d : emptyDraft(events.length === 1 ? events[0]?.id : '')));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Algo falló. Intente de nuevo; si se repite, avise al administrador.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const event = events?.find((e) => e.id === draft.eventId);
  const rates = event?.rates ?? [];
  const sum = total(draft, rates);
  const count = ticketCount(draft, rates);
  const shiftProblem = shiftOpen ? null : shiftUnverified ? 'Turno sin verificar: reintente en Caja' : 'Abra su turno de caja';
  /** Para pasar a los datos solo hace falta haber elegido bien las entradas. */
  const cartProblem =
    count > (event?.maxTicketsPerDocument ?? count) ? `Máximo ${event?.maxTicketsPerDocument} entradas por comprador` : shiftProblem;
  /** Lo que falta antes de pasar a cobrar: todo menos el pago. */
  const need = { name: event?.requireHolderName ?? true, document: event?.requireHolderDocument ?? true };
  const buyerProblem = validate({ ...draft, method: 'cash' }, rates, event?.maxTicketsPerDocument, need) ?? shiftProblem;
  const short = draft.method === 'cash' && received !== '' && Number(received) < sum ? sum - Number(received) : 0;
  const problem = validate(draft, rates, event?.maxTicketsPerDocument, need) ?? shiftProblem ?? (short ? `Faltan ${gs(short)}` : null);
  const holders = holdersFor(draft, rates);
  const vuelto = draft.method === 'cash' && received ? change(Number(received), sum) : null;
  const selling = !done && count > 0;
  useEffect(() => {
    onCart(selling);
    return () => onCart(false);
  }, [selling, onCart]);
  // Sin entradas no hay nada que cobrar: se vuelve al primer paso.
  useEffect(() => {
    if (events && count === 0) setStep('pick');
  }, [events, count]);

  // Al cambiar de paso o terminar la venta, se empieza desde arriba y el foco va al título.
  const view = done ? 'done' : step;
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    window.scrollTo(0, 0);
    document.querySelector('.page')?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [view]);

  const set = (patch: Partial<SaleDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setQty = (rate: Rate, delta: number) =>
    setDraft((d) => ({ ...d, qty: { ...d.qty, [rate.id]: Math.max(0, Math.min(rate.available, 50, (d.qty[rate.id] ?? 0) + delta)) } }));
  const setBuyer = (patch: Partial<Person>) => setDraft((d) => ({ ...d, buyer: { ...d.buyer, ...patch } }));
  const setHolder = (i: number, patch: Partial<Person>) =>
    setDraft((d) => {
      const list = holdersFor(d, rates).map((h) => ({ ...h }));
      list[i] = { ...(list[i] as Person), ...patch };
      return { ...d, holders: list };
    });

  async function charge(confirmIdentity = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const body = { ...toRequest(draft, rates), ...(confirmIdentity && { confirmIdentity: true }) };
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
      if (e instanceof ApiProblem && e.code === 'IDENTITY_CONFLICT' && canConfirmIdentity) {
        setConfirm({
          title: 'Nombre y documento no coinciden',
          label: 'Confirmar y cobrar',
          danger: true,
          body: <p>{e.message.replace(/ Corríjalo.*$/, '')} Si lo confirma, la venta sigue y queda anotada en la auditoría.</p>,
          onConfirm: () => charge(true),
        });
        setBusy(false);
        return;
      }
      setError(
        e instanceof ApiProblem
          ? e.status === 0
            ? `${e.message} Puede reintentar: la venta no se duplica.`
            : e.message
          : 'Algo falló. Intente de nuevo; si se repite, avise al administrador.',
      );
    }
    setBusy(false);
  }

  function reset() {
    setDone(undefined);
    setReceipt(undefined);
    setPrintMsg(undefined);
    setReceived('');
    setStep('pick');
    setError('');
    nonce.current = crypto.randomUUID();
    setDraft(emptyDraft(draft.eventId));
  }

  const typed = [draft.buyer, ...draft.holders].some((p) => p?.name || p?.document);
  function discard() {
    if (!typed) return reset();
    setConfirm({
      title: 'Vaciar venta',
      label: 'Vaciar',
      danger: true,
      body: <p>Se borran las entradas elegidas y los datos cargados.</p>,
      onConfirm: reset,
    });
  }

  async function print(orderId: string) {
    setPrinting(true);
    setPrintMsg(undefined);
    try {
      const r = await api<{ printed: number }>(`/v1/orders/${orderId}/print`, { body: {} });
      setPrintMsg({ ok: true, text: `${r.printed} entrada${r.printed === 1 ? '' : 's'} en la impresora.` });
    } catch (e) {
      setPrintMsg({ ok: false, text: `${e instanceof ApiProblem ? e.message : 'No se pudo imprimir'} La venta ya está registrada.` });
    }
    setPrinting(false);
  }

  const holderSectors = rates
    .filter((r) => (draft.qty[r.id] ?? 0) > 0)
    .flatMap((r) => Array(draft.qty[r.id] ?? 0).fill(r.sectorName) as string[]);
  const breakdown = rates
    .filter((r) => (draft.qty[r.id] ?? 0) > 0)
    .map((r) => `${draft.qty[r.id]} ${r.sectorName}`)
    .join(' · ');
  const canCharge = !problem && !busy;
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

  // Teclas 1 a 9: suma una entrada de esa tarifa, sin sacar la mano del teclado.
  const pick = useRef<(n: number) => void>(() => {});
  pick.current = (n) => {
    const r = rates[n];
    if (!done && r) setQty(r, 1);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, select, textarea, dialog');
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) pick.current(Number(e.key) - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (done) {
    return (
      <section className="sold">
        <div className="panel success">
          <h2 ref={heading} tabIndex={-1}>
            {done.replayed ? 'Esta venta ya estaba registrada' : 'Venta registrada'}
          </h2>
          {receipt?.change !== undefined && (
            <p className="change-due">
              Vuelto: <strong className="num">{gs(receipt.change)}</strong>
            </p>
          )}
          <p>
            {done.tickets.length} entrada{done.tickets.length > 1 ? 's' : ''} · <strong>{gs(done.total)}</strong>
            {receipt && ` · ${METHODS[receipt.method]}`}
            {receipt?.received !== undefined && ` · recibido ${gs(receipt.received)}`}
          </p>
          <p className="muted">Orden N.º {done.orderId.slice(-8)}</p>
          <div className="row sold-actions">
            <button type="button" className="primary" disabled={printing} onClick={() => print(done.orderId)}>
              {printing ? 'Imprimiendo…' : 'Imprimir'}
            </button>
            <button type="button" onClick={reset}>
              Nueva venta
            </button>
            <button type="button" className="link" onClick={() => window.print()}>
              Otra impresora
            </button>
          </div>
          {printMsg && (
            <p className={printMsg.ok ? 'success-line' : 'error'} role="status">
              {printMsg.text}
            </p>
          )}
        </div>
        <TicketSheet tickets={done.tickets} />
      </section>
    );
  }

  if (shiftLoading) return <Skeleton />;
  if (!shiftOpen && !shiftUnverified)
    return (
      <section className="panel narrow stack">
        <div className="title-row">
          <h1>Caja cerrada</h1>
          <Help topic="sell" />
        </div>
        <button type="button" className="primary big" onClick={onGoShift}>
          Abrir turno
        </button>
      </section>
    );
  if (!events) return loadError ? <LoadError text={loadError} onRetry={load} /> : <Skeleton />;
  if (events.length === 0) return <p className="panel">No hay eventos a la venta.</p>;

  // El comprador ya cargó sus datos: su fila no se repite.
  const others = holders.map((h, i) => ({ h, i })).slice(draft.firstIsBuyer ? 1 : 0);

  return (
    <div className={`sell step-${step}`}>
      <header className="event-strip">
        <div className="title-row">
          <h1 ref={heading} tabIndex={-1}>
            {step !== 'pick' ? <span className="narrow-only">{step === 'buyer' ? 'Comprador' : 'Cobro'}</span> : null}
            <span className={step !== 'pick' ? 'wide-only' : undefined}>{event?.name ?? 'Elija un evento'}</span>
          </h1>
          <Help topic="sell" />
        </div>
        {(count > 0 || typed) && (
          <button type="button" className="link" disabled={busy} onClick={discard}>
            Vaciar venta
          </button>
        )}
        {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}
      </header>
      <form className="stack" onSubmit={(e) => e.preventDefault()}>
        {shiftUnverified && (
          <div className="notice" role="status">
            No se pudo verificar el turno.{' '}
            <button type="button" className="link" onClick={onGoShift}>
              Ir a Caja
            </button>
          </div>
        )}

        <section className="panel pick-part">
          <h2>Entradas</h2>
          {events.length > 1 && (
            <label>
              Evento
              <select value={draft.eventId} onChange={(e) => set({ eventId: e.target.value, qty: {}, holders: [] })}>
                <option value="">Elegir…</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ul className="rates">
            {rates.map((r) => (
              <li key={r.id}>
                {/* El talón es la placa del sector alargada; el nombre se lee al lado. */}
                <div className="rate-stub" style={{ background: `var(--sector-${sectorIndex(r.sectorName)})` }} aria-hidden="true">
                  <span>{r.sectorName}</span>
                </div>
                <div className="rate-info">
                  <strong>{r.sectorName}</strong>
                  {r.stage.trim().toLowerCase() !== r.sectorName.trim().toLowerCase() && <span className="muted">{r.stage}</span>}
                  <div className="rate-price">
                    <span className={r.available <= 20 ? 'rate-left low' : 'rate-left'}>Quedan {fmtInt(r.available)}</span>
                  </div>
                </div>
                <span className="rate-amount num">{gs(r.price)}</span>
                <div className="stepper">
                  <button type="button" aria-label={`Quitar una ${r.sectorName}`} onClick={() => setQty(r, -1)} disabled={!draft.qty[r.id]}>
                    <Icon name="minus" />
                  </button>
                  <output aria-label={`Cantidad ${r.sectorName}`}>
                    {/* La clave reinicia la animación cada vez que cambia la cantidad. */}
                    <span key={draft.qty[r.id] ?? 0} className={draft.qty[r.id] ? 'tick' : undefined}>
                      {draft.qty[r.id] ?? 0}
                    </span>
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
                {/* Atajo para puntero y dedo: todo el bloque suma una. Teclado y lector de pantalla usan el botón "+". */}
                <button
                  type="button"
                  className="rate-add"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={() => setQty(r, 1)}
                  disabled={(draft.qty[r.id] ?? 0) >= Math.min(r.available, 50)}
                />
              </li>
            ))}
          </ul>
        </section>

        <section className="panel buyer-part">
          <h2 className="wide-only">Comprador</h2>
          <div className="two">
            <PersonFields eventId={draft.eventId} person={draft.buyer} onChange={setBuyer} need={need} />
          </div>
        </section>

        {holders.length > 0 && (
          <section className="panel buyer-part">
            {others.length > 0 && <h2>Quién entra</h2>}
            <label className="check">
              <input type="checkbox" checked={draft.firstIsBuyer} onChange={(e) => set({ firstIsBuyer: e.target.checked })} />
              {holders.length === 1 ? 'La entrada es del comprador' : 'Una entrada es del comprador'}
            </label>
            {others.length > MAX_LISTED ? (
              <Holders
                eventId={draft.eventId}
                items={others.map(({ h, i }) => ({ h, i, sector: holderSectors[i] ?? '' }))}
                onChange={setHolder}
                need={need}
              />
            ) : (
              others.map(({ h, i }) => (
                <div className="holder-row" key={i}>
                  <SectorPlate name={holderSectors[i] ?? ''} size="sm" />
                  <PersonFields
                    eventId={draft.eventId}
                    person={h}
                    onChange={(patch) => setHolder(i, patch)}
                    prefix={`Entrada ${i + 1} · `}
                    need={need}
                  />
                  <span className="holder-tag">Entrada {i + 1}</span>
                </div>
              ))
            )}
          </section>
        )}
      </form>

      <aside className="checkout">
        <section className="total-plate" aria-label="Resumen de la venta">
          <p className="total-label">Total</p>
          <p className="total" aria-live="polite">
            <span key={sum} className={sum ? 'tick' : undefined}>
              {gs(sum)}
            </span>
          </p>
          <p className="total-meta">{breakdown || 'Sin entradas todavía'}</p>
        </section>
        <fieldset className="pay-methods">
          <legend>Medio de pago</legend>
          {(Object.keys(METHODS) as Method[])
            .filter((m) => m !== 'courtesy' || canCourtesy)
            .map((m) => (
              <label key={m} className="pay-method">
                <input type="radio" name="method" checked={draft.method === m} onChange={() => set({ method: m, reference: '' })} />
                {METHODS[m]}
              </label>
            ))}
        </fieldset>
        {(draft.method === 'pos' || draft.method === 'transfer') && (
          <label>
            N.º de operación
            <input value={draft.reference} onChange={(e) => set({ reference: e.target.value })} autoComplete="off" />
          </label>
        )}
        {draft.method === 'cash' && <CashTender due={sum} received={received} onChange={setReceived} />}
        <div className="checkout-action">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {problem && !short && (
            <p className="muted" role="status">
              {problem}
            </p>
          )}
          <button type="button" className="primary big" disabled={!canCharge} onClick={() => charge()}>
            {busy ? 'Registrando…' : `Cobrar ${gs(sum)}`}
          </button>
          <p className="kbd-hint">Teclas 1 a 9: sumar entradas · Ctrl + Enter: cobrar</p>
        </div>
      </aside>

      {count > 0 && (
        <div className="charge-bar">
          {step === 'pick' ? (
            <>
              {cartProblem && <p className="charge-why">{cartProblem}</p>}
              <button type="button" className="charge-go" disabled={!!cartProblem} onClick={() => setStep('buyer')}>
                Continuar · {gs(sum)}
              </button>
            </>
          ) : step === 'buyer' ? (
            <>
              {buyerProblem && <p className="charge-why">{buyerProblem}</p>}
              <button type="button" className="charge-back" onClick={() => setStep('pick')}>
                Volver
              </button>
              <button type="button" className="charge-go" disabled={!!buyerProblem} onClick={() => setStep('pay')}>
                Ir a cobrar · {gs(sum)}
              </button>
            </>
          ) : (
            <>
              {error ? (
                <p className="charge-error" role="alert">
                  {error}
                </p>
              ) : (
                problem && <p className="charge-why">{problem}</p>
              )}
              <button
                type="button"
                className="charge-back"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep('buyer');
                }}
              >
                Volver
              </button>
              <button type="button" className="charge-go" disabled={!canCharge} onClick={() => charge()}>
                {busy ? 'Registrando…' : `Cobrar ${gs(sum)}`}
              </button>
            </>
          )}
        </div>
      )}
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
