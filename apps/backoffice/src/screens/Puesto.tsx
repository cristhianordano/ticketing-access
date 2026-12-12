import type { Permission } from '@acceso/contracts';
import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { LoadError } from '../components/LoadError';
import { MoneyInput } from '../components/MoneyInput';
import { Skeleton } from '../components/Skeleton';
import { api, errText, fmtInt, gs } from '../lib/api';
import { formatRanges, parseNumbers } from '../lib/numbers';
import { idempotencyKey, quickCash } from '../lib/sale';

interface SaleEvent {
  id: string;
  name: string;
}
interface Mine {
  pending: number[];
  groups: { sector: string; stage: string; price: number; numbers: number[] }[];
  openShift: boolean;
  sold: number;
  soldAmount: number;
}
type Method = 'cash' | 'pos' | 'transfer' | 'courtesy';

const METHODS: [Method, string][] = [
  ['cash', 'Efectivo'],
  ['pos', 'Tarjeta'],
  ['transfer', 'Transferencia'],
];
/** Con más entradas que esto no se cargan nombres uno por uno. */
const MAX_NAMED = 20;
const entradas = (n: number) => `${n} entrada${n === 1 ? '' : 's'}`;

/**
 * Puesto del cajero: las entradas numeradas que tiene a su cargo, la venta física por números y lo que devuelve o daña.
 * La venta ocurre en el papel; aquí se registra para que la caja y el control central cuadren.
 */
export function Puesto({ permissions }: { permissions: Permission[] }) {
  const [events, setEvents] = useState<SaleEvent[]>();
  const [eventId, setEventId] = useState('');
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tries solo existe para forzar el reintento
  useEffect(() => {
    setError('');
    api<{ events: SaleEvent[] }>('/v1/catalog/sale').then(
      ({ events }) => {
        setEvents(events);
        setEventId(events[0]?.id ?? '');
      },
      (e) => setError(errText(e)),
    );
  }, [tries]);

  if (error) return <LoadError text={`No se pudo cargar su puesto. ${error}`} onRetry={() => setTries((t) => t + 1)} />;
  if (!events) return <Skeleton />;
  if (events.length === 0) return <p className="panel">No hay eventos a la venta.</p>;

  return (
    <section className="stack narrow">
      {events.length > 1 && (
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
      )}
      {/* Cambiar de evento empieza de cero: nada escrito ni cargado del anterior. */}
      <Stand
        key={eventId}
        eventId={eventId}
        eventName={events.find((e) => e.id === eventId)?.name ?? ''}
        canCourtesy={permissions.includes('sale.courtesy')}
      />
    </section>
  );
}

function Stand({ eventId, eventName, canCourtesy }: { eventId: string; eventName: string; canCourtesy: boolean }) {
  const [mine, setMine] = useState<Mine>();
  const [loadError, setLoadError] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [free, setFree] = useState<string | null>(null);
  const [method, setMethod] = useState<Method>('cash');
  const [reference, setReference] = useState('');
  const [received, setReceived] = useState('');
  const [names, setNames] = useState<Record<number, { name: string; document: string }>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ numbers: number[]; total: number; change?: number }>();
  const nonce = useRef(crypto.randomUUID());
  /** Tras una venta, el cursor vuelve a "Desde" para cargar la siguiente. */
  const next = useRef(false);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setMine(await api<Mine>(`/v1/physical/mine?eventId=${eventId}`));
    } catch (e) {
      // Un fallo al refrescar no borra el resultado de lo que ya se registró.
      setLoadError(errText(e));
    }
  }, [eventId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!mine) return loadError ? <LoadError text={loadError} onRetry={load} /> : <Skeleton />;

  // "Desde" solo = una entrada. El texto libre ("1-5, 8") es para tramos sueltos.
  const typed = free ?? (from ? (to && to !== from ? `${from}-${to}` : from) : '');
  const parsed = typed.trim() ? parseNumbers(typed) : undefined;
  const numbers = parsed && 'numbers' in parsed ? parsed.numbers : [];
  const priceOf = new Map(mine.groups.flatMap((g) => g.numbers.map((n) => [n, g] as const)));
  const foreign = numbers.filter((n) => !priceOf.has(n));
  const courtesy = method === 'courtesy';
  // Con un número ajeno no se muestra un total parcial: parecería que eso es lo que hay que cobrar.
  const chargeable = foreign.length ? [] : numbers;
  const total = courtesy ? 0 : chargeable.reduce((sum, n) => sum + (priceOf.get(n)?.price ?? 0), 0);
  const sectors = [...new Set(chargeable.map((n) => priceOf.get(n)?.sector).filter((s): s is string => !!s))];
  const needsReference = method === 'pos' || method === 'transfer';
  const short = method === 'cash' && received !== '' && Number(received) < total ? total - Number(received) : 0;
  const vuelto = method === 'cash' && received !== '' && !short ? Number(received) - total : null;
  const why = !mine.openShift
    ? 'Abra su turno en Caja para vender.'
    : parsed && 'error' in parsed
      ? parsed.error
      : foreign.length
        ? `No están en su puesto: ${formatRanges(foreign)}`
        : needsReference && numbers.length && !reference.trim()
          ? 'Falta el n.º de operación.'
          : short
            ? `Faltan ${gs(short)}`
            : '';

  async function sell(e: React.FormEvent) {
    e.preventDefault();
    if (busy || why || numbers.length === 0) return;
    const holders = numbers.some((n) => names[n]?.name.trim() || names[n]?.document.trim())
      ? numbers.map((n) => ({ name: names[n]?.name.trim() ?? '', document: names[n]?.document.trim() ?? '' }))
      : undefined;
    setBusy(true);
    setError('');
    try {
      const body = {
        eventId,
        numbers,
        payment: { method, amount: total, ...(needsReference ? { reference: reference.trim() } : {}) },
        ...(holders ? { holders } : {}),
      };
      // Mismo contenido y misma sesión de venta = misma clave: un reintento tras un corte de red no duplica la venta.
      const r = await api<{ total: number; numbers: number[] }>('/v1/physical/sales', {
        body,
        headers: { 'Idempotency-Key': await idempotencyKey(nonce.current, body) },
      });
      nonce.current = crypto.randomUUID();
      setDone({ ...r, ...(vuelto ? { change: vuelto } : {}) });
      void load();
    } catch (err) {
      setError(errText(err));
    }
    setBusy(false);
  }

  function again() {
    next.current = true;
    setDone(undefined);
    setFrom('');
    setTo('');
    setFree(null);
    setReference('');
    setReceived('');
    setNames({});
    setMethod('cash');
  }

  return (
    <>
      <div className="panel stand">
        <p>
          <strong className="stand-count">{mine.pending.length}</strong> sin vender
          {mine.pending.length > 0 && <span className="muted"> · {formatRanges(mine.pending)}</span>}
        </p>
        <p className="muted">
          En este turno: {mine.sold} · {gs(mine.soldAmount)}
        </p>
      </div>
      {loadError && <LoadError text={`No se pudo actualizar su puesto. ${loadError}`} onRetry={load} />}

      {done ? (
        <section className="panel stack" role="status">
          <p className="success-line">Venta registrada</p>
          <p className="cash-result">{gs(done.total)}</p>
          {done.change !== undefined && (
            <p className="change-due">
              Vuelto: <strong className="num">{gs(done.change)}</strong>
            </p>
          )}
          <p>
            {entradas(done.numbers.length)}: <strong>{formatRanges(done.numbers)}</strong>
          </p>
          <button type="button" className="primary big" onClick={again} ref={(b) => b?.focus()}>
            Nueva venta
          </button>
        </section>
      ) : (
        <form className="panel stack" onSubmit={sell}>
          <h2>Vender</h2>
          {free === null ? (
            <div className="two">
              <label>
                Desde n.º
                <input
                  ref={(el) => {
                    if (el && next.current) {
                      next.current = false;
                      el.focus();
                    }
                  }}
                  inputMode="numeric"
                  value={from}
                  onChange={(e) => setFrom(e.target.value.replace(/\D/g, ''))}
                  autoComplete="off"
                />
              </label>
              <label>
                Hasta (si son varias)
                <input inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, ''))} autoComplete="off" />
              </label>
            </div>
          ) : (
            <label>
              Números (ej.: 1-5, 8)
              <input value={free} onChange={(e) => setFree(e.target.value)} autoComplete="off" />
            </label>
          )}
          <button type="button" className="ghost small start" onClick={() => setFree(free === null ? typed : null)}>
            {free === null ? 'Son números salteados' : 'Volver a Desde / Hasta'}
          </button>

          <fieldset className="pay-methods">
            <legend>Cobro</legend>
            {[...METHODS, ...(canCourtesy ? [['courtesy', 'Cortesía'] as [Method, string]] : [])].map(([value, label]) => (
              <label key={value} className="pay-method">
                <input type="radio" name="method" checked={method === value} onChange={() => {
                    setMethod(value);
                    setReceived('');
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
          {method === 'cash' && total > 0 && (
            <>
              <label>
                Recibido (Gs.)
                <MoneyInput value={received} onChange={setReceived} />
              </label>
              {/* biome-ignore lint/a11y/useSemanticElements: grupo de botones con nombre, no un conjunto de campos de formulario */}
              <div className="quick-cash" role="group" aria-label="Recibido rápido">
                <button type="button" onClick={() => setReceived(String(total))}>
                  Justo
                </button>
                {quickCash(total).map((amount) => (
                  <button type="button" key={amount} onClick={() => setReceived(String(amount))}>
                    {fmtInt(amount)}
                  </button>
                ))}
              </div>
            </>
          )}
          {method === 'cash' && total > 0 && received !== '' && (
            <p className={short ? 'vuelto bad' : 'vuelto'} role="status">
              {short ? (
                `Faltan ${gs(short)}`
              ) : (
                <>
                  <span>Vuelto:</span> <span className="num">{gs(vuelto ?? 0)}</span>
                </>
              )}
            </p>
          )}
          {needsReference && (
            <label>
              N.º de operación
              <input value={reference} onChange={(e) => setReference(e.target.value)} autoComplete="off" />
            </label>
          )}

          {numbers.length > 0 && numbers.length <= MAX_NAMED && (
            <details className="more">
              <summary>Poner nombres (opcional)</summary>
              <div className="stack">
                {numbers.map((n) => (
                  <div className="two" key={n}>
                    <label>
                      N.º {n}: nombre
                      <input
                        value={names[n]?.name ?? ''}
                        onChange={(e) => setNames({ ...names, [n]: { document: names[n]?.document ?? '', name: e.target.value } })}
                        autoComplete="off"
                      />
                    </label>
                    <label>
                      Documento
                      <input
                        value={names[n]?.document ?? ''}
                        onChange={(e) => setNames({ ...names, [n]: { name: names[n]?.name ?? '', document: e.target.value } })}
                        autoComplete="off"
                      />
                    </label>
                  </div>
                ))}
              </div>
            </details>
          )}

          <section className="total-plate" aria-label="Total a cobrar">
            <p className="total-label">Cobrar</p>
            <p className="total" aria-live="polite">
              {gs(total)}
            </p>
            {chargeable.length > 0 && (
              <p className="total-meta with-plate">
                {sectors.map((s) => (
                  <SectorPlate key={s} name={s} size="sm" />
                ))}
                {entradas(chargeable.length)} · {sectors.join(', ')}
              </p>
            )}
          </section>
          {why && (
            <p className="error" role="status">
              {why}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="primary big stand-go" disabled={busy || !!why || numbers.length === 0}>
            {busy ? 'Registrando…' : chargeable.length ? `Registrar ${entradas(chargeable.length)} · ${gs(total)}` : 'Registrar venta'}
          </button>
        </form>
      )}

      <GiveBack eventId={eventId} eventName={eventName} onDone={load} />
    </>
  );
}

/** Devolver lo no vendido o anular lo dañado. Plegado: no compite con la venta. */
function GiveBack({ eventId, eventName, onDone }: { eventId: string; eventName: string; onDone: () => void }) {
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [confirm, setConfirm] = useState<ConfirmSpec>();

  /** Antes de devolver o anular se muestra exactamente qué números se tocan: un 9 por un 10 se ve antes de confirmar. */
  function ask(kind: 'return' | 'void') {
    const p = parseNumbers(text);
    if (!('numbers' in p)) return setMsg({ ok: false, text: p.error });
    setMsg(undefined);
    const list = formatRanges(p.numbers);
    const what = entradas(p.numbers.length);
    const voiding = kind === 'void';
    setConfirm({
      title: voiding ? 'Anular entradas' : 'Devolver a bodega',
      label: voiding ? `Anular ${what}` : `Devolver ${what}`,
      danger: voiding,
      body: (
        <>
          <p>
            {what}: <strong>{list}</strong> · {eventName}
          </p>
          {voiding ? (
            <>
              <p>
                Motivo: <strong>{reason.trim()}</strong>
              </p>
              <p className="muted">No se puede deshacer: su QR deja de valer.</p>
            </>
          ) : (
            <p className="muted">Vuelven a bodega y se pueden entregar de nuevo.</p>
          )}
        </>
      ),
      // Si falla, lanza: el diálogo lo muestra y sigue abierto.
      onConfirm: async () => {
        await api(`/v1/physical/${kind}`, { body: { eventId, numbers: p.numbers, ...(voiding ? { reason } : {}) } });
        setMsg({ ok: true, text: `${voiding ? 'Anuladas' : 'Devueltas'}: ${list}.` });
        setText('');
        setReason('');
        onDone();
      },
    });
  }

  return (
    <details className="panel more">
      <summary>Devolver o anular</summary>
      <div className="stack">
        <label>
          Números (ej.: 9-10)
          <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
        </label>
        <label>
          Motivo (solo para anular)
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Papel dañado" autoComplete="off" />
        </label>
        <div className="row">
          <button type="button" disabled={!text.trim()} onClick={() => ask('return')}>
            Devolver
          </button>
          <button type="button" className="danger" disabled={!text.trim() || reason.trim().length < 3} onClick={() => ask('void')}>
            Anular
          </button>
        </div>
        {msg && (
          <p className={msg.ok ? 'success-line' : 'error'} role="status">
            {msg.text}
          </p>
        )}
      </div>
      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}
    </details>
  );
}
