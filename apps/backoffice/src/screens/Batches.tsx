import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { Dialog } from '../components/Dialog';
import { LoadError } from '../components/LoadError';
import { Skeleton } from '../components/Skeleton';
import { api, errText, fmtInt, gs } from '../lib/api';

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
  sold: number;
  physical: boolean;
}
interface Data {
  rates: RateRow[];
  stock: { rateId: string; available: number }[];
  batches: { batchId: string; sector: string; stage: string; firstNumber: number; lastNumber: number; available: number }[];
}
interface BatchResult {
  batchId: string;
  quantity: number;
  firstNumber: number;
  lastNumber: number;
  printed: boolean;
  replayed?: boolean;
}
const MAX = 1000;

/** Lotes de entradas físicas: crear las numeradas, imprimirlas y volver a imprimirlas. */
export function Batches() {
  const [events, setEvents] = useState<EventRow[]>();
  const [eventId, setEventId] = useState('');
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tries solo existe para forzar el reintento
  useEffect(() => {
    setError('');
    api<{ events: EventRow[] }>('/v1/admin/events').then(
      ({ events }) => {
        const open = events.filter((e) => e.status !== 'closed');
        setEvents(open);
        setEventId(open[0]?.id ?? '');
      },
      (e) => setError(errText(e)),
    );
  }, [tries]);

  if (error) return <LoadError text={`No se pudo cargar la pantalla. ${error}`} onRetry={() => setTries((t) => t + 1)} />;
  if (!events) return <Skeleton />;
  if (events.length === 0) return <p className="panel">No hay eventos abiertos.</p>;

  return (
    <section className="stack narrow">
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
      <p className="muted">Cree el lote y después entregue los números en Control físico.</p>
      <EventBatches key={eventId} eventId={eventId} />
    </section>
  );
}

function EventBatches({ eventId }: { eventId: string }) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [creating, setCreating] = useState<RateRow>();
  const [printing, setPrinting] = useState('');
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  const [note, setNote] = useState<{ batchId: string; ok: boolean; text: string }>();

  const load = useCallback(async () => {
    setError('');
    try {
      const [ev, st] = await Promise.all([
        api<{ rates: RateRow[] }>(`/v1/admin/events/${eventId}`),
        api<Omit<Data, 'rates'>>(`/v1/batches/stock?eventId=${eventId}`),
      ]);
      // Una tarifa que ya se vendió como digital no admite papel: no se ofrece.
      setData({ rates: ev.rates.filter((r) => r.physical || r.sold === 0), stock: st.stock, batches: st.batches });
    } catch (e) {
      setError(errText(e));
    }
  }, [eventId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function reprint(batchId: string) {
    setPrinting(batchId);
    setNote(undefined);
    try {
      const r = await api<{ printed: number }>(`/v1/batches/${batchId}/print`, { body: {} });
      setNote({ batchId, ok: true, text: `Se enviaron ${r.printed} a la impresora.` });
    } catch (e) {
      setNote({ batchId, ok: false, text: errText(e) });
    }
    setPrinting('');
  }

  if (!data) return error ? <LoadError text={error} onRetry={load} /> : <Skeleton />;

  return (
    <>
      {error && <LoadError text={`No se pudo actualizar. ${error}`} onRetry={load} />}
      <article className="panel">
        <h2>Crear lote</h2>
        {data.rates.length === 0 && (
          <p className="muted">
            No hay tarifas para papel. Cree una tarifa nueva en Eventos: las que ya se vendieron como digitales no sirven.
          </p>
        )}
        <ul className="batch-list">
          {data.rates.map((r) => (
            <li key={r.id}>
              <SectorPlate name={r.sectorName} size="sm" />
              <div>
                <strong>{r.sectorName}</strong> · {r.stage}
                <div className="muted">
                  {gs(r.price)} · {fmtInt(data.stock.find((s) => s.rateId === r.id)?.available ?? 0)} sin vender
                </div>
              </div>
              <button type="button" onClick={() => setCreating(r)} aria-label={`Crear lote de ${r.sectorName} ${r.stage}`}>
                Crear
              </button>
            </li>
          ))}
        </ul>
      </article>

      {data.batches.length > 0 && (
        <article className="panel">
          <h2>Lotes creados</h2>
          <ul className="batch-list">
            {data.batches.map((b) => (
              <li key={b.batchId}>
                <SectorPlate name={b.sector} size="sm" />
                <div>
                  <strong>
                    N.º {b.firstNumber}–{b.lastNumber}
                  </strong>
                  <div className="muted">
                    {b.sector} · {b.stage}
                  </div>
                  {note?.batchId === b.batchId && (
                    <div className={note.ok ? 'success-line' : 'error'} role="status">
                      {note.text}
                    </div>
                  )}
                </div>
                {b.available > 0 && (
                  <button
                    type="button"
                    disabled={printing !== ''}
                    onClick={() =>
                      setConfirm({
                        title: 'Reimprimir lote',
                        label: `Imprimir ${fmtInt(b.available)}`,
                        body: (
                          <>
                            <p>
                              Etiquetas a imprimir: {fmtInt(b.available)}, las que siguen en bodega del lote N.º {b.firstNumber}–
                              {b.lastNumber}.
                            </p>
                            <p className="muted">Son copias con el mismo QR: no deje circular dos juegos del mismo número.</p>
                          </>
                        ),
                        onConfirm: () => reprint(b.batchId),
                      })
                    }
                    aria-label={`Reimprimir ${b.firstNumber} a ${b.lastNumber}`}
                  >
                    {printing === b.batchId ? 'Enviando…' : 'Reimprimir'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </article>
      )}

      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}

      {creating && (
        <NewBatch
          rate={creating}
          onClose={() => {
            setCreating(undefined);
            void load();
          }}
        />
      )}
    </>
  );
}

function NewBatch({ rate, onClose }: { rate: RateRow; onClose: () => void }) {
  // Un id por ventana: reintentar tras un corte no crea otro lote.
  const [id] = useState(() => crypto.randomUUID());
  const [qty, setQty] = useState('');
  const [print, setPrint] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<BatchResult & { asked: boolean }>();
  const [reprinted, setReprinted] = useState('');
  const [review, setReview] = useState(false);
  const quantity = Number(qty);
  const valid = quantity >= 1 && quantity <= MAX;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    // Un lote no se borra: el primer envío solo muestra lo que se va a crear.
    if (!review) return setReview(true);
    setBusy(true);
    setError('');
    try {
      const r = await api<BatchResult>(`/v1/admin/rates/${rate.id}/batches`, { body: { id, quantity, print } });
      setDone({ ...r, asked: print });
    } catch (err) {
      setError(errText(err));
    }
    setBusy(false);
  }

  async function reprint(batchId: string) {
    setBusy(true);
    setError('');
    try {
      await api(`/v1/batches/${batchId}/print`, { body: {} });
      setReprinted('Enviado a la impresora.');
    } catch (err) {
      setError(errText(err));
    }
    setBusy(false);
  }

  return (
    <Dialog title={`${rate.sectorName} · ${rate.stage}`} onClose={onClose} locked={busy}>
      {done ? (
        <div className="stack" key="hecho">
          <p className="success-line" role="status">
            {done.replayed ? 'El lote ya estaba creado' : 'Lote creado'}
          </p>
          <p className="cash-result">
            N.º {done.firstNumber}–{done.lastNumber}
          </p>
          {done.asked && !done.printed && !reprinted && (
            <>
              <p className="error" role="alert">
                {done.replayed ? 'Si no salieron las etiquetas, imprímalas.' : 'No se imprimió. Revise la impresora.'}
              </p>
              <button type="button" disabled={busy} onClick={() => reprint(done.batchId)}>
                {busy ? 'Enviando…' : 'Imprimir'}
              </button>
            </>
          )}
          {reprinted && <p role="status">{reprinted}</p>}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="primary" onClick={onClose} ref={(b) => b?.focus()}>
            Listo
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={create}>
          <label>
            Cantidad (máximo {fmtInt(MAX)})
            <input
              inputMode="numeric"
              value={qty}
              onChange={(e) => {
                setQty(e.target.value.replace(/\D/g, ''));
                setReview(false);
              }}
              autoComplete="off"
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={print} onChange={(e) => setPrint(e.target.checked)} />
            Imprimir ahora
          </label>
          {quantity > MAX && (
            <p className="error" role="status">
              Máximo {fmtInt(MAX)} por lote.
            </p>
          )}
          {valid && (
            <p>
              {fmtInt(quantity)} entradas de {gs(rate.price)} cada una. Un lote no se puede borrar.
            </p>
          )}
          {review && (
            <p className="notice" role="status">
              {rate.sectorName} · {rate.stage}: {fmtInt(quantity)} entradas, {print ? 'se imprimen ahora' : 'sin imprimir'}. ¿Está bien?
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="primary big" disabled={!valid || busy}>
            {busy ? 'Creando…' : !valid ? 'Crear' : review ? `Sí, crear ${fmtInt(quantity)} entradas` : 'Revisar'}
          </button>
        </form>
      )}
    </Dialog>
  );
}
