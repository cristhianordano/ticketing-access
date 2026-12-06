import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { Dialog } from '../components/Dialog';
import { MoneyInput } from '../components/MoneyInput';
import { Skeleton } from '../components/Skeleton';
import { TableScroll } from '../components/TableScroll';
import { ApiProblem, api, fmtInt, gs } from '../lib/api';
import { dateTime, maskToIdxs, suggestEnd, toIso, toLocalInput } from '../lib/dates';

interface EventRow {
  id: string;
  name: string;
  status: string;
  venueName: string;
  firstStart: string | null;
  sold: number;
  quota: number;
}
interface Venue {
  id: string;
  name: string;
}
interface Detail {
  id: string;
  name: string;
  status: 'draft' | 'on_sale' | 'closed';
  maxTicketsPerDocument: number;
  sessions: { id: string; idx: number; startsAt: string; endsAt: string }[];
  sectors: { id: string; name: string; capacity: number; requireDocument: boolean }[];
  rates: {
    id: string;
    sectorId: string;
    sectorName: string;
    stage: string;
    price: number;
    quota: number;
    sold: number;
    sessionMask: number;
    validFrom: string | null;
    validUntil: string | null;
  }[];
}

const STATUS: Record<string, string> = { draft: 'Borrador', on_sale: 'A la venta', closed: 'Cerrado' };
const errText = (e: unknown) => (e instanceof ApiProblem ? e.message : 'Error inesperado');

export function Events() {
  const [events, setEvents] = useState<EventRow[]>();
  const [venues, setVenues] = useState<Venue[]>([]);
  const [openId, setOpenId] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setEvents((await api<{ events: EventRow[] }>('/v1/admin/events')).events);
    setVenues((await api<{ venues: Venue[] }>('/v1/admin/venues')).venues);
  }, []);
  useEffect(() => {
    load().catch((e) => setError(errText(e)));
  }, [load]);

  if (openId)
    return (
      <EventDetail
        id={openId}
        onBack={() => {
          setOpenId(undefined);
          void load();
        }}
      />
    );

  return (
    <section className="stack">
      <div className="row">
        <button type="button" className="primary" onClick={() => setCreating(true)} disabled={venues.length === 0}>
          Nuevo evento
        </button>
        {venues.length === 0 && <span className="muted">Primero cree una sede con sus sectores y puertas.</span>}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {events?.length === 0 && <p className="panel muted">Todavía no hay eventos.</p>}
      <ul className="results">
        {events?.map((e) => (
          <li key={e.id} className="panel line">
            <div>
              <strong>{e.name}</strong>{' '}
              <span className="muted">
                · {e.venueName}
                {e.firstStart ? ` · ${dateTime(e.firstStart)}` : ''}
              </span>
              <div className="muted">
                Vendidas {fmtInt(e.sold)} de {fmtInt(e.quota)}
              </div>
            </div>
            <div className="row">
              <span className={`pill ${e.status === 'on_sale' ? 'good' : e.status === 'closed' ? 'bad' : 'warn'}`}>{STATUS[e.status]}</span>
              <button type="button" onClick={() => setOpenId(e.id)}>
                Abrir
              </button>
            </div>
          </li>
        ))}
      </ul>
      {creating && (
        <CreateEvent
          venues={venues}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
        />
      )}
    </section>
  );
}

function CreateEvent({ venues, onClose, onCreated }: { venues: Venue[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [venueId, setVenueId] = useState(venues[0]?.id ?? '');
  const [max, setMax] = useState('10');
  const [dates, setDates] = useState([{ from: '', to: '' }]);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const r = await api<{ id: string }>('/v1/admin/events', {
        body: {
          name,
          venueId,
          maxTicketsPerDocument: Number(max),
          sessions: dates.map((d) => ({ startsAt: toIso(d.from), endsAt: toIso(d.to) })),
        },
      });
      onCreated(r.id);
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <Dialog title="Nuevo evento" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label>
          Nombre
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <div className="two">
          <label>
            Sede
            <select value={venueId} onChange={(e) => setVenueId(e.target.value)}>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Máximo de entradas por documento
            <input value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} inputMode="numeric" required />
          </label>
        </div>
        <fieldset>
          <legend>Fechas (una por día; un abono vale para varias)</legend>
          {dates.map((d, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: las fechas se identifican por su posición
            <div className="two" key={i}>
              <label>
                Empieza
                <input
                  type="datetime-local"
                  value={d.from}
                  onChange={(e) =>
                    setDates(dates.map((x, j) => (j === i ? { ...x, from: e.target.value, to: suggestEnd(e.target.value, x.to) } : x)))
                  }
                  required
                />
              </label>
              <label>
                Termina
                <input
                  type="datetime-local"
                  value={d.to}
                  min={d.from}
                  onChange={(e) => setDates(dates.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))}
                  required
                />
              </label>
            </div>
          ))}
          <button type="button" onClick={() => setDates([...dates, { from: '', to: '' }])} disabled={dates.length >= 16}>
            Agregar otra fecha
          </button>
        </fieldset>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="submit" className="primary">
            Crear evento
          </button>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function EventDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<Detail>();
  const [error, setError] = useState('');
  const [rateForm, setRateForm] = useState<null | {
    sectorId: string;
    stage: string;
    price: string;
    quota: string;
    idxs: number[];
    from: string;
    until: string;
  }>(null);
  const [editing, setEditing] = useState<null | { id: string; price: string; quota: string; from: string; until: string; sold: number }>(
    null,
  );
  const [session, setSession] = useState<null | { from: string; to: string }>(null);
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  const load = useCallback(async () => setD(await api<Detail>(`/v1/admin/events/${id}`)), [id]);
  useEffect(() => {
    load().catch((e) => setError(errText(e)));
  }, [load]);

  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setError('');
    try {
      await fn();
      after?.();
      await load();
    } catch (e) {
      setError(errText(e));
    }
  }

  /** Se marca al instante y, si el servidor lo rechaza, vuelve a como estaba. */
  function setPolicy(sectorId: string, requireDocument: boolean) {
    setD((cur) => cur && { ...cur, sectors: cur.sectors.map((x) => (x.id === sectorId ? { ...x, requireDocument } : x)) });
    void run(() => api(`/v1/admin/events/${id}/sectors/${sectorId}`, { method: 'PUT', body: { requireDocument } }), undefined).then(() =>
      load(),
    );
  }

  if (!d)
    return error ? (
      <p className="error" role="alert">
        {error}
      </p>
    ) : (
      <Skeleton />
    );
  const editable = d.status !== 'closed';

  return (
    <section className="stack">
      <div className="row">
        <button type="button" onClick={onBack}>
          Volver a eventos
        </button>
        <h2 className="grow">{d.name}</h2>
        <span className={`pill ${d.status === 'on_sale' ? 'good' : d.status === 'closed' ? 'bad' : 'warn'}`}>{STATUS[d.status]}</span>
        {d.status === 'draft' && (
          <button
            type="button"
            className="primary"
            onClick={() =>
              setConfirm({
                title: 'Poner a la venta',
                label: 'Poner a la venta',
                body: <p>Taquilla podrá vender entradas de “{d.name}” desde este momento.</p>,
                onConfirm: async () => {
                  await api(`/v1/admin/events/${id}`, { method: 'PATCH', body: { status: 'on_sale' } });
                  await load();
                },
              })
            }
          >
            Poner a la venta
          </button>
        )}
        {d.status !== 'closed' && (
          <button
            type="button"
            className="danger"
            onClick={() =>
              setConfirm({
                title: 'Cerrar evento',
                label: 'Cerrar evento',
                danger: true,
                body: <p>“{d.name}” se cierra y no se puede reabrir ni vender. Esto no se puede deshacer.</p>,
                onConfirm: async () => {
                  await api(`/v1/admin/events/${id}`, { method: 'PATCH', body: { status: 'closed' } });
                  await load();
                },
              })
            }
          >
            Cerrar evento
          </button>
        )}
      </div>
      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <article className="panel">
        <h3>Fechas</h3>
        <ul className="chips">
          {d.sessions.map((s) => (
            <li key={s.id}>
              {s.idx + 1}. {dateTime(s.startsAt)} hasta {dateTime(s.endsAt)}
            </li>
          ))}
        </ul>
        {editable && (
          <button type="button" onClick={() => setSession({ from: '', to: '' })}>
            Agregar fecha
          </button>
        )}
      </article>

      <article className="panel">
        <h3>Tarifas</h3>
        <p className="muted">
          Cada tarifa es un sector con un precio y un cupo. Para precios por etapa (preventa, general) cree una tarifa por etapa.
        </p>
        <TableScroll label="Tarifas">
          <table className="table">
            <thead>
              <tr>
                <th>Sector</th>
                <th>Etapa</th>
                <th>Precio</th>
                <th>Vendidas / cupo</th>
                <th>Fechas</th>
                <th>Vigencia</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.rates.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="with-plate">
                      <SectorPlate name={r.sectorName} size="sm" />
                      {r.sectorName}
                    </span>
                  </td>
                  <td>{r.stage}</td>
                  <td>{gs(r.price)}</td>
                  <td>
                    {r.sold} / {r.quota}
                  </td>
                  <td>
                    {maskToIdxs(r.sessionMask)
                      .map((i) => i + 1)
                      .join(', ')}
                  </td>
                  <td className="muted">
                    {r.validFrom || r.validUntil
                      ? `${r.validFrom ? dateTime(r.validFrom) : '…'} hasta ${r.validUntil ? dateTime(r.validUntil) : '…'}`
                      : 'Siempre'}
                  </td>
                  <td>
                    {editable && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditing({
                            id: r.id,
                            price: String(r.price),
                            quota: String(r.quota),
                            from: toLocalInput(r.validFrom),
                            until: toLocalInput(r.validUntil),
                            sold: r.sold,
                          })
                        }
                      >
                        Editar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {d.rates.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted">
                    Sin tarifas: el evento no se puede poner a la venta.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableScroll>
        {editable && (
          <button
            type="button"
            onClick={() =>
              setRateForm({
                sectorId: d.sectors[0]?.id ?? '',
                stage: 'General',
                price: '',
                quota: '',
                idxs: d.sessions.map((s) => s.idx),
                from: '',
                until: '',
              })
            }
          >
            Agregar tarifa
          </button>
        )}
      </article>

      <article className="panel">
        <h3>Control de documento en la puerta</h3>
        <p className="muted">
          Si se activa, la pantalla de la puerta pide comprobar el documento y muestra los últimos 3 dígitos. Se aplica en las puertas que
          descarguen los datos después del cambio.
        </p>
        {d.sectors.map((s) => (
          <label key={s.id} className="check">
            <input type="checkbox" checked={s.requireDocument} disabled={!editable} onChange={(e) => setPolicy(s.id, e.target.checked)} />
            {s.name}: pedir documento
          </label>
        ))}
      </article>

      {rateForm && (
        <Dialog title="Nueva tarifa" onClose={() => setRateForm(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  api(`/v1/admin/events/${id}/rates`, {
                    body: {
                      sectorId: rateForm.sectorId,
                      stage: rateForm.stage,
                      price: Number(rateForm.price),
                      quota: Number(rateForm.quota),
                      sessionIdxs: rateForm.idxs,
                      validFrom: rateForm.from ? toIso(rateForm.from) : null,
                      validUntil: rateForm.until ? toIso(rateForm.until) : null,
                    },
                  }),
                () => setRateForm(null),
              );
            }}
          >
            <div className="two">
              <label>
                Sector
                <select value={rateForm.sectorId} onChange={(e) => setRateForm({ ...rateForm, sectorId: e.target.value })}>
                  {d.sectors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (capacidad {s.capacity})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Etapa
                <input value={rateForm.stage} onChange={(e) => setRateForm({ ...rateForm, stage: e.target.value })} required />
              </label>
              <label>
                Precio (₲)
                <MoneyInput value={rateForm.price} onChange={(v) => setRateForm({ ...rateForm, price: v })} required />
              </label>
              <label>
                Cupo
                <input
                  value={rateForm.quota}
                  onChange={(e) => setRateForm({ ...rateForm, quota: e.target.value.replace(/\D/g, '') })}
                  inputMode="numeric"
                  required
                />
              </label>
              <label>
                Vende desde (opcional)
                <input type="datetime-local" value={rateForm.from} onChange={(e) => setRateForm({ ...rateForm, from: e.target.value })} />
              </label>
              <label>
                Vende hasta (opcional)
                <input type="datetime-local" value={rateForm.until} onChange={(e) => setRateForm({ ...rateForm, until: e.target.value })} />
              </label>
            </div>
            <fieldset>
              <legend>Vale para las fechas</legend>
              {d.sessions.map((s) => (
                <label key={s.id} className="check">
                  <input
                    type="checkbox"
                    checked={rateForm.idxs.includes(s.idx)}
                    onChange={(e) =>
                      setRateForm({
                        ...rateForm,
                        idxs: e.target.checked ? [...rateForm.idxs, s.idx] : rateForm.idxs.filter((x) => x !== s.idx),
                      })
                    }
                  />
                  {s.idx + 1}. {dateTime(s.startsAt)}
                </label>
              ))}
            </fieldset>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="row">
              <button type="submit" className="primary" disabled={rateForm.idxs.length === 0}>
                Crear tarifa
              </button>
              <button type="button" onClick={() => setRateForm(null)}>
                Cancelar
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {editing && (
        <Dialog title="Editar tarifa" onClose={() => setEditing(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  api(`/v1/admin/rates/${editing.id}`, {
                    method: 'PATCH',
                    body: {
                      price: Number(editing.price),
                      quota: Number(editing.quota),
                      validFrom: editing.from ? toIso(editing.from) : null,
                      validUntil: editing.until ? toIso(editing.until) : null,
                    },
                  }),
                () => setEditing(null),
              );
            }}
          >
            <p className="muted">
              El precio nuevo rige para las próximas ventas; lo ya vendido conserva el precio que pagó. Ya se vendieron {editing.sold}.
            </p>
            <div className="two">
              <label>
                Precio (₲)
                <MoneyInput value={editing.price} onChange={(v) => setEditing({ ...editing, price: v })} required />
              </label>
              <label>
                Cupo
                <input
                  value={editing.quota}
                  onChange={(e) => setEditing({ ...editing, quota: e.target.value.replace(/\D/g, '') })}
                  inputMode="numeric"
                  required
                />
              </label>
              <label>
                Vende desde
                <input type="datetime-local" value={editing.from} onChange={(e) => setEditing({ ...editing, from: e.target.value })} />
              </label>
              <label>
                Vende hasta
                <input type="datetime-local" value={editing.until} onChange={(e) => setEditing({ ...editing, until: e.target.value })} />
              </label>
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="row">
              <button type="submit" className="primary">
                Guardar
              </button>
              <button type="button" onClick={() => setEditing(null)}>
                Cancelar
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {session && (
        <Dialog title="Nueva fecha" onClose={() => setSession(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () => api(`/v1/admin/events/${id}/sessions`, { body: { startsAt: toIso(session.from), endsAt: toIso(session.to) } }),
                () => setSession(null),
              );
            }}
          >
            <div className="two">
              <label>
                Empieza
                <input
                  type="datetime-local"
                  value={session.from}
                  onChange={(e) => setSession({ ...session, from: e.target.value, to: suggestEnd(e.target.value, session.to) })}
                  required
                />
              </label>
              <label>
                Termina
                <input
                  type="datetime-local"
                  value={session.to}
                  min={session.from}
                  onChange={(e) => setSession({ ...session, to: e.target.value })}
                  required
                />
              </label>
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="row">
              <button type="submit" className="primary">
                Agregar
              </button>
              <button type="button" onClick={() => setSession(null)}>
                Cancelar
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
