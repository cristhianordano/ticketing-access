import type { Permission } from '@acceso/contracts';
import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { LoadError } from '../components/LoadError';
import { Skeleton } from '../components/Skeleton';
import { ApiProblem, api, gs } from '../lib/api';
import { formatRanges, parseNumbers } from '../lib/numbers';
import { idempotencyKey } from '../lib/sale';

interface SaleEvent {
  id: string;
  name: string;
  rates: { id: string; sectorName: string; stage: string; price: number; available: number }[];
}
interface Mine {
  pending: number[];
  sold: number;
  soldAmount: number;
}

const METHODS = [
  ['cash', 'Efectivo'],
  ['pos', 'Tarjeta (POS)'],
  ['transfer', 'Transferencia / QR'],
] as const;

const errText = (e: unknown) => (e instanceof ApiProblem ? e.message : 'Error inesperado');

/**
 * Puesto del cajero: las entradas numeradas que tiene a su cargo, la venta física por números y lo que devuelve o daña.
 * La venta ocurre en el papel; aquí se registra para que la caja y el control central cuadren.
 */
export function Puesto({ permissions }: { permissions: Permission[] }) {
  const [events, setEvents] = useState<SaleEvent[]>();
  const [eventId, setEventId] = useState('');
  const [mine, setMine] = useState<Mine>();
  const [rateId, setRateId] = useState('');
  const [numbersText, setNumbersText] = useState('');
  const [method, setMethod] = useState<'cash' | 'pos' | 'transfer' | 'courtesy'>('cash');
  const [reference, setReference] = useState('');
  const [namesText, setNamesText] = useState('');
  const [voidText, setVoidText] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const nonce = useRef(crypto.randomUUID());
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  const [tries, setTries] = useState(0);
  const canCourtesy = permissions.includes('sale.courtesy');

  // biome-ignore lint/correctness/useExhaustiveDependencies: tries solo existe para forzar el reintento
  useEffect(() => {
    api<{ events: SaleEvent[] }>('/v1/catalog/sale')
      .then(({ events }) => {
        setEvents(events);
        if (events[0]) {
          setEventId(events[0].id);
          setRateId(events[0].rates[0]?.id ?? '');
        }
      })
      .catch((e) => setMsg({ ok: false, text: errText(e) }));
  }, [tries]);

  const loadMine = useCallback(async (id: string) => {
    if (!id) return;
    setMine(await api<Mine>(`/v1/physical/mine?eventId=${id}`));
  }, []);

  useEffect(() => {
    loadMine(eventId).catch((e) => setMsg({ ok: false, text: errText(e) }));
  }, [eventId, loadMine]);

  const event = events?.find((e) => e.id === eventId);
  const rate = event?.rates.find((r) => r.id === rateId);
  const parsed = parseNumbers(numbersText);
  const count = 'numbers' in parsed ? parsed.numbers.length : 0;
  const total = rate ? count * rate.price : 0;

  async function sell() {
    if (!('numbers' in parsed)) return setMsg({ ok: false, text: parsed.error });
    const names = namesText.split('\n').map((l) => l.trim());
    const holders = names.some(Boolean)
      ? parsed.numbers.map((_, k) => {
          const [name = '', document = ''] = (names[k] ?? '').split(';').map((p) => p.trim());
          return { name, document };
        })
      : undefined;
    setBusy(true);
    setMsg(undefined);
    try {
      const body = {
        eventId,
        numbers: parsed.numbers,
        payment: { method, amount: method === 'courtesy' ? 0 : total, ...(reference.trim() ? { reference: reference.trim() } : {}) },
        ...(holders ? { holders } : {}),
      };
      // Mismo contenido y misma sesión de venta = misma clave: un reintento tras un corte de red no duplica la venta.
      const r = await api<{ total: number; numbers: number[] }>('/v1/physical/sales', {
        body,
        headers: { 'Idempotency-Key': await idempotencyKey(nonce.current, body) },
      });
      nonce.current = crypto.randomUUID();
      setMsg({ ok: true, text: `Venta registrada: ${formatRanges(r.numbers)} por ${gs(r.total)}.` });
      setNumbersText('');
      setNamesText('');
      setReference('');
      await loadMine(eventId);
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
    setBusy(false);
  }

  /** Lanza el error si falla: el diálogo de confirmación lo muestra y sigue abierto. */
  async function voidOrReturn(kind: 'return' | 'void') {
    const p = parseNumbers(voidText);
    if (!('numbers' in p)) throw new Error(p.error);
    setMsg(undefined);
    if (kind === 'return') {
      await api(`/v1/physical/return`, { body: { eventId, numbers: p.numbers } });
      setMsg({ ok: true, text: `Devueltas a bodega: ${formatRanges(p.numbers)}.` });
    } else {
      await api(`/v1/physical/void`, { body: { eventId, numbers: p.numbers, reason: voidReason } });
      setMsg({ ok: true, text: `Anuladas: ${formatRanges(p.numbers)}.` });
    }
    setVoidText('');
    setVoidReason('');
    await loadMine(eventId);
  }

  /** Antes de devolver o anular se muestra exactamente qué números se tocan: un 9 por un 10 se ve antes de confirmar. */
  function ask(kind: 'return' | 'void') {
    const p = parseNumbers(voidText);
    if (!('numbers' in p)) return setMsg({ ok: false, text: p.error });
    const list = formatRanges(p.numbers);
    const n = p.numbers.length;
    const what = `${n} entrada${n === 1 ? '' : 's'}`;
    setConfirm(
      kind === 'return'
        ? {
            title: 'Devolver a bodega',
            label: 'Devolver a bodega',
            body: (
              <p>
                Vuelven a bodega {what}: <strong>{list}</strong>. Quedan disponibles para entregarse de nuevo.
              </p>
            ),
            onConfirm: () => voidOrReturn('return'),
          }
        : {
            title: 'Anular entradas',
            label: `Anular ${what}`,
            danger: true,
            body: (
              <>
                <p>
                  Se anulan {what}: <strong>{list}</strong>.
                </p>
                <p>
                  Motivo: <strong>{voidReason.trim()}</strong>
                </p>
                <p className="muted">No se puede deshacer: esas entradas no vuelven a venderse y su QR deja de valer.</p>
              </>
            ),
            onConfirm: () => voidOrReturn('void'),
          },
    );
  }

  if (!events)
    return msg && !msg.ok ? (
      <LoadError
        text={`No se pudo cargar su puesto. ${msg.text}`}
        onRetry={() => {
          setMsg(undefined);
          setTries((t) => t + 1);
        }}
      />
    ) : (
      <Skeleton />
    );
  if (events.length === 0) return <p className="panel">No hay eventos a la venta.</p>;

  return (
    <section className="stack">
      <div className="panel puesto-top">
        <label>
          Evento
          <select
            value={eventId}
            onChange={(e) => {
              setEventId(e.target.value);
              setRateId(events.find((x) => x.id === e.target.value)?.rates[0]?.id ?? '');
            }}
          >
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        {mine && (
          <div className="kpis kpis-3">
            <div className="kpi">
              <span>En mi puesto, sin vender</span>
              <strong>{mine.pending.length}</strong>
              <small>{mine.pending.length > 0 ? `Números: ${formatRanges(mine.pending)}` : 'Sin números asignados'}</small>
            </div>
            <div className="kpi">
              <span>Vendidas en mi turno</span>
              <strong>{mine.sold}</strong>
            </div>
            <div className="kpi">
              <span>Monto vendido</span>
              <strong>{gs(mine.soldAmount)}</strong>
            </div>
          </div>
        )}
      </div>

      {msg && (
        <p className={msg.ok ? 'success-line' : 'error'} role="status">
          {msg.text}
        </p>
      )}

      <div className="puesto-grid">
        <article className="panel">
          <h2>Registrar venta</h2>
          <p className="muted">Indique los números que vendió del papel. Use rangos: 1-5, 8, 10-12.</p>
          <div className="sale-grid">
            <div className="stack">
              <div className="two">
                <label>
                  Tarifa
                  <select value={rateId} onChange={(e) => setRateId(e.target.value)}>
                    {event?.rates.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.sectorName} · {r.stage} · {gs(r.price)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Números vendidos
                  <input value={numbersText} onChange={(e) => setNumbersText(e.target.value)} placeholder="1-5, 8" inputMode="numeric" />
                </label>
              </div>
              {numbersText.trim() && !('numbers' in parsed) && (
                <p className="error" role="status">
                  {parsed.error}
                </p>
              )}
              <div className="two">
                <label>
                  Medio de pago
                  <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                    {METHODS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                    {canCourtesy && <option value="courtesy">Cortesía (sin costo)</option>}
                  </select>
                </label>
                {(method === 'pos' || method === 'transfer') && (
                  <label>
                    N.º de operación
                    <input value={reference} onChange={(e) => setReference(e.target.value)} />
                  </label>
                )}
              </div>
              <label>
                Titulares (opcional, una línea por número en orden: nombre; documento)
                <textarea
                  rows={3}
                  value={namesText}
                  onChange={(e) => setNamesText(e.target.value)}
                  placeholder={'Ana Gómez; 1234567\nLuis Pérez; 7654321'}
                />
              </label>
            </div>
            <aside className="sale-total">
              <section className="total-plate" aria-label="Resumen de la venta">
                <p className="total-label">Total de la venta</p>
                <p className="total" aria-live="polite">
                  {gs(total)}
                </p>
                <p className="total-meta">
                  {rate ? (
                    <span className="with-plate">
                      <SectorPlate name={rate.sectorName} size="sm" />
                      {count} {rate.sectorName}
                    </span>
                  ) : (
                    'Elija una tarifa'
                  )}
                </p>
              </section>
              <button type="button" className="primary big" disabled={busy || !('numbers' in parsed) || !rate} onClick={sell}>
                {count ? `Registrar venta de ${count} entrada${count === 1 ? '' : 's'}` : 'Registrar venta'}
              </button>
            </aside>
          </div>
        </article>

        <article className="panel">
          <h2>Devolver o anular</h2>
          <p className="muted">Lo no vendido vuelve a bodega. Lo dañado se anula con su motivo y no vuelve a venderse.</p>
          <label>
            Números
            <input value={voidText} onChange={(e) => setVoidText(e.target.value)} placeholder="9-10" />
          </label>
          <label>
            Motivo, si se anula
            <input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Papel dañado, error de impresión…" />
          </label>
          <div className="row">
            <button type="button" disabled={busy || !voidText.trim()} onClick={() => ask('return')}>
              Devolver a bodega
            </button>
            <button
              type="button"
              className="danger"
              disabled={busy || !voidText.trim() || voidReason.trim().length < 3}
              onClick={() => ask('void')}
            >
              Anular
            </button>
          </div>
        </article>
      </div>
      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}
    </section>
  );
}
