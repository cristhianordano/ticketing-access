import { SectorPlate } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { FormDialog } from '../components/FormDialog';
import { LoadError } from '../components/LoadError';
import { MoneyInput } from '../components/MoneyInput';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { api, errText, fmtInt, gs } from '../lib/api';
import { maskToIdxs, range, shortDate, shortWhen, suggestEnd, toIso, toLocalInput } from '../lib/dates';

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
  requireHolderName: boolean;
  requireHolderDocument: boolean;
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
const pill = (status: string) => `pill ${status === 'on_sale' ? 'good' : status === 'closed' ? 'bad' : 'warn'}`;
const digits = (v: string) => v.replace(/\D/g, '');

export function Events() {
  const [events, setEvents] = useState<EventRow[]>();
  const [venues, setVenues] = useState<Venue[]>();
  const [openId, setOpenId] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      const [e, v] = await Promise.all([api<{ events: EventRow[] }>('/v1/admin/events'), api<{ venues: Venue[] }>('/v1/admin/venues')]);
      setEvents(e.events);
      setVenues(v.venues);
    } catch (err) {
      setError(errText(err));
    }
  }, []);
  useEffect(() => {
    void load();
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
  if (!events || !venues) return error ? <LoadError text={error} onRetry={load} /> : <Skeleton />;

  return (
    <section className="stack">
      <button type="button" className="primary start" onClick={() => setCreating(true)} disabled={venues.length === 0}>
        Nuevo evento
      </button>
      {venues.length === 0 && <p className="muted">Primero cree una sede en Sedes.</p>}
      {events.length === 0 && <p className="panel muted">Todavía no hay eventos.</p>}
      <ul className="rows">
        {events.map((e) => (
          <li key={e.id}>
            <button type="button" className="item" onClick={() => setOpenId(e.id)}>
              <strong>{e.name}</strong>
              <span className="muted">
                {e.firstStart ? `${shortWhen(e.firstStart)} · ` : ''}
                {e.venueName}
              </span>
              <span className="item-foot">
                <span className={pill(e.status)}>{STATUS[e.status]}</span>
                <span className="num">
                  {fmtInt(e.sold)} de {fmtInt(e.quota)} vendidas
                </span>
              </span>
            </button>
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

type DateRow = { key: number; from: string; to: string };

/** Inicio y fin de una fecha; el fin se sugiere solo. */
function DateFields({ value, onChange }: { value: { from: string; to: string }; onChange: (v: { from: string; to: string }) => void }) {
  return (
    <div className="two">
      <label>
        Empieza
        <input
          type="datetime-local"
          value={value.from}
          onChange={(e) => onChange({ from: e.target.value, to: suggestEnd(e.target.value, value.to) })}
          required
        />
      </label>
      <label>
        Termina
        <input
          type="datetime-local"
          value={value.to}
          min={value.from}
          onChange={(e) => onChange({ ...value, to: e.target.value })}
          required
        />
      </label>
    </div>
  );
}

function CreateEvent({ venues, onClose, onCreated }: { venues: Venue[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [venueId, setVenueId] = useState(venues[0]?.id ?? '');
  const [max, setMax] = useState('10');
  const [requireName, setRequireName] = useState(true);
  const [requireDocument, setRequireDocument] = useState(true);
  const [dates, setDates] = useState<DateRow[]>([{ key: 0, from: '', to: '' }]);

  return (
    <FormDialog
      title="Nuevo evento"
      submit="Crear evento"
      onClose={onClose}
      onSubmit={async () => {
        const r = await api<{ id: string }>('/v1/admin/events', {
          body: {
            name,
            venueId,
            maxTicketsPerDocument: Number(max),
            requireHolderName: requireName,
            requireHolderDocument: requireDocument,
            sessions: dates.map((d) => ({ startsAt: toIso(d.from), endsAt: toIso(d.to) })),
          },
        });
        onCreated(r.id);
      }}
    >
      <label>
        Nombre
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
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
        Máximo por comprador
        <input value={max} onChange={(e) => setMax(digits(e.target.value))} inputMode="numeric" required />
      </label>
      <label className="check">
        <input type="checkbox" checked={requireName} onChange={(e) => setRequireName(e.target.checked)} />
        Pedir el nombre en cada entrada
      </label>
      <label className="check">
        <input type="checkbox" checked={requireDocument} onChange={(e) => setRequireDocument(e.target.checked)} />
        Pedir la cédula en cada entrada
      </label>
      <fieldset>
        <legend>Fechas</legend>
        {dates.map((d) => (
          <div key={d.key} className="date-row">
            <DateFields value={d} onChange={(v) => setDates(dates.map((x) => (x.key === d.key ? { ...x, ...v } : x)))} />
            {dates.length > 1 && (
              <button type="button" className="link" onClick={() => setDates(dates.filter((x) => x.key !== d.key))}>
                Quitar fecha
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="start"
          disabled={dates.length >= 16}
          onClick={() => setDates([...dates, { key: Math.max(...dates.map((d) => d.key)) + 1, from: '', to: '' }])}
        >
          Agregar otra fecha
        </button>
      </fieldset>
    </FormDialog>
  );
}

type Form =
  | { kind: 'data'; name: string; max: string; requireName: boolean; requireDocument: boolean }
  | { kind: 'session'; id?: string; from: string; to: string }
  | {
      kind: 'rate';
      id?: string;
      sectorId: string;
      stage: string;
      price: string;
      quota: string;
      idxs: number[];
      from: string;
      until: string;
      sold: number;
    };

function EventDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<Detail>();
  const [error, setError] = useState('');
  const [form, setForm] = useState<Form>();
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  /** Resultado del control de documento, junto a la casilla que se tocó. */
  const [policy, setPolicyState] = useState<{ sectorId: string; ok: boolean; text: string }>();
  const [say, toast] = useToast();
  const load = useCallback(async () => {
    setError('');
    try {
      setD(await api<Detail>(`/v1/admin/events/${id}`));
    } catch (e) {
      setError(errText(e));
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  const send = async (path: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown, done: string) => {
    await api(path, { method, ...(body ? { body } : {}) });
    await load();
    say(done);
  };

  /** Se marca al instante y, si el servidor lo rechaza, vuelve a como estaba y lo dice. */
  async function setPolicy(sectorId: string, requireDocument: boolean) {
    const mark = (value: boolean) =>
      setD((cur) => cur && { ...cur, sectors: cur.sectors.map((x) => (x.id === sectorId ? { ...x, requireDocument: value } : x)) });
    mark(requireDocument);
    setPolicyState(undefined);
    try {
      await api(`/v1/admin/events/${id}/sectors/${sectorId}`, { method: 'PUT', body: { requireDocument } });
      setPolicyState({ sectorId, ok: true, text: 'Guardado' });
    } catch (e) {
      mark(!requireDocument);
      setPolicyState({ sectorId, ok: false, text: `No se guardó: ${errText(e)}` });
    }
  }

  if (!d)
    return (
      <section className="stack">
        <button type="button" className="link start" onClick={onBack}>
          ‹ Eventos
        </button>
        {error ? <LoadError text={error} onRetry={load} /> : <Skeleton />}
      </section>
    );
  const editable = d.status !== 'closed';
  const newRate = () =>
    setForm({
      kind: 'rate',
      sectorId: d.sectors[0]?.id ?? '',
      stage: 'General',
      price: '',
      quota: '',
      idxs: d.sessions.map((s) => s.idx),
      from: '',
      until: '',
      sold: 0,
    });
  /** Solo se dice lo que restringe la tarifa: lo normal (todas las fechas, siempre) no se escribe. */
  const limits = (r: Detail['rates'][number]) => {
    const parts: string[] = [];
    const idxs = maskToIdxs(r.sessionMask);
    if (idxs.length < d.sessions.length)
      parts.push(
        `Solo ${d.sessions
          .filter((s) => idxs.includes(s.idx))
          .map((s) => shortDate(s.startsAt))
          .join(', ')}`,
      );
    if (r.validFrom) parts.push(`Desde ${shortWhen(r.validFrom)}`);
    if (r.validUntil) parts.push(`Hasta ${shortWhen(r.validUntil)}`);
    return parts.join(' · ');
  };

  return (
    <section className="stack">
      {toast}
      <button type="button" className="link start" onClick={onBack}>
        ‹ Eventos
      </button>
      <div className="row title-row">
        <div className="grow">
          <h2>{d.name}</h2>
          <p className="item-foot">
            <span className={pill(d.status)}>{STATUS[d.status]}</span>
            <span className="muted">Máximo {d.maxTicketsPerDocument} por comprador</span>
            <span className="muted">
              {[d.requireHolderName && 'nombre', d.requireHolderDocument && 'cédula'].filter(Boolean).join(' y ') ||
                'Sin datos de la persona'}
            </span>
          </p>
        </div>
        {editable && (
          <button
            type="button"
            onClick={() =>
              setForm({
                kind: 'data',
                name: d.name,
                max: String(d.maxTicketsPerDocument),
                requireName: d.requireHolderName,
                requireDocument: d.requireHolderDocument,
              })
            }
          >
            Editar
          </button>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {d.status === 'draft' && (
        <div className="stack tight">
          <button
            type="button"
            className="primary start"
            disabled={d.rates.length === 0}
            onClick={() =>
              setConfirm({
                title: 'Poner a la venta',
                label: 'Poner a la venta',
                body: <p>Taquilla podrá vender desde ahora.</p>,
                onConfirm: () => send(`/v1/admin/events/${id}`, 'PATCH', { status: 'on_sale' }, 'Evento a la venta'),
              })
            }
          >
            Poner a la venta
          </button>
          {d.rates.length === 0 && <p className="muted">Falta una tarifa.</p>}
        </div>
      )}

      <article className="panel">
        <h3>Tarifas</h3>
        <ul className="rows">
          {d.rates.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="item"
                disabled={!editable}
                onClick={() =>
                  setForm({
                    kind: 'rate',
                    id: r.id,
                    sectorId: r.sectorId,
                    stage: r.stage,
                    price: String(r.price),
                    quota: String(r.quota),
                    idxs: maskToIdxs(r.sessionMask),
                    from: toLocalInput(r.validFrom),
                    until: toLocalInput(r.validUntil),
                    sold: r.sold,
                  })
                }
              >
                <span className="with-plate">
                  <SectorPlate name={r.sectorName} size="sm" />
                  <strong>{r.sectorName}</strong>
                  <span className="muted">{r.stage}</span>
                </span>
                <span className="item-foot num">
                  <strong>{gs(r.price)}</strong>
                  <span className="muted">
                    {fmtInt(r.sold)} de {fmtInt(r.quota)} vendidas
                  </span>
                </span>
                {limits(r) && <span className="muted">{limits(r)}</span>}
              </button>
            </li>
          ))}
        </ul>
        {editable && (
          <button type="button" className="start" onClick={newRate} disabled={d.sectors.length === 0}>
            Agregar tarifa
          </button>
        )}
        {d.sectors.length === 0 && <p className="muted">La sede no tiene sectores.</p>}
      </article>

      <article className="panel">
        <h3>Fechas</h3>
        <ul className="rows">
          {d.sessions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="item"
                disabled={!editable}
                onClick={() => setForm({ kind: 'session', id: s.id, from: toLocalInput(s.startsAt), to: toLocalInput(s.endsAt) })}
              >
                <span>{range(s.startsAt, s.endsAt)}</span>
              </button>
            </li>
          ))}
        </ul>
        {editable && (
          <button type="button" className="start" onClick={() => setForm({ kind: 'session', from: '', to: '' })}>
            Agregar fecha
          </button>
        )}
      </article>

      <article className="panel">
        <h3>Pedir documento en la puerta</h3>
        {d.sectors.map((s) => (
          <div key={s.id}>
            <label className="check">
              <input
                type="checkbox"
                checked={s.requireDocument}
                disabled={!editable}
                onChange={(e) => void setPolicy(s.id, e.target.checked)}
              />
              {s.name}
            </label>
            {policy?.sectorId === s.id && (
              <p className={policy.ok ? 'success-line' : 'error'} role="status">
                {policy.text}
              </p>
            )}
          </div>
        ))}
        <p className="muted">Las puertas lo aplican al actualizar sus datos.</p>
      </article>

      {editable && (
        <button
          type="button"
          className="danger start"
          onClick={() =>
            setConfirm({
              title: 'Cerrar evento',
              label: 'Cerrar evento',
              danger: true,
              body: <p>No se podrá vender ni reabrir.</p>,
              onConfirm: () => send(`/v1/admin/events/${id}`, 'PATCH', { status: 'closed' }, 'Evento cerrado'),
            })
          }
        >
          Cerrar evento
        </button>
      )}
      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}

      {form?.kind === 'data' && (
        <FormDialog
          title="Editar evento"
          submit="Guardar"
          onClose={() => setForm(undefined)}
          onSubmit={() =>
            send(
              `/v1/admin/events/${id}`,
              'PATCH',
              {
                name: form.name,
                maxTicketsPerDocument: Number(form.max),
                requireHolderName: form.requireName,
                requireHolderDocument: form.requireDocument,
              },
              'Guardado',
            )
          }
        >
          <label>
            Nombre
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <label>
            Máximo por comprador
            <input value={form.max} onChange={(e) => setForm({ ...form, max: digits(e.target.value) })} inputMode="numeric" required />
          </label>
          <label className="check">
            <input type="checkbox" checked={form.requireName} onChange={(e) => setForm({ ...form, requireName: e.target.checked })} />
            Pedir el nombre en cada entrada
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.requireDocument}
              onChange={(e) => setForm({ ...form, requireDocument: e.target.checked })}
            />
            Pedir la cédula en cada entrada
          </label>
        </FormDialog>
      )}

      {form?.kind === 'session' && (
        <FormDialog
          title={form.id ? 'Editar fecha' : 'Nueva fecha'}
          submit="Guardar"
          onClose={() => setForm(undefined)}
          onSubmit={() => {
            const body = { startsAt: toIso(form.from), endsAt: toIso(form.to) };
            return form.id
              ? send(`/v1/admin/events/${id}/sessions/${form.id}`, 'PATCH', body, 'Guardado')
              : send(`/v1/admin/events/${id}/sessions`, 'POST', body, 'Fecha agregada');
          }}
          remove={
            form.id
              ? {
                  label: 'Borrar la fecha',
                  run: () => send(`/v1/admin/events/${id}/sessions/${form.id}`, 'DELETE', null, 'Fecha borrada'),
                }
              : undefined
          }
        >
          <DateFields value={form} onChange={(v) => setForm({ ...form, ...v })} />
        </FormDialog>
      )}

      {form?.kind === 'rate' && (
        <FormDialog
          title={form.id ? 'Editar tarifa' : 'Nueva tarifa'}
          submit="Guardar"
          blocked={form.idxs.length === 0 && 'Marque al menos una fecha.'}
          onClose={() => setForm(undefined)}
          onSubmit={() => {
            const shared = {
              price: Number(form.price),
              quota: Number(form.quota),
              validFrom: form.from ? toIso(form.from) : null,
              validUntil: form.until ? toIso(form.until) : null,
            };
            return form.id
              ? send(`/v1/admin/rates/${form.id}`, 'PATCH', shared, 'Guardado')
              : send(
                  `/v1/admin/events/${id}/rates`,
                  'POST',
                  { ...shared, sectorId: form.sectorId, stage: form.stage, sessionIdxs: form.idxs },
                  'Tarifa creada',
                );
          }}
          remove={
            form.id
              ? { label: 'Borrar la tarifa', run: () => send(`/v1/admin/rates/${form.id}`, 'DELETE', null, 'Tarifa borrada') }
              : undefined
          }
        >
          {form.id ? (
            <p className="muted">{fmtInt(form.sold)} vendidas. El precio nuevo vale desde ahora.</p>
          ) : (
            <label>
              Sector
              <select value={form.sectorId} onChange={(e) => setForm({ ...form, sectorId: e.target.value })}>
                {d.sectors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({fmtInt(s.capacity)} lugares)
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="two">
            <label>
              Precio (Gs.)
              <MoneyInput value={form.price} onChange={(price) => setForm({ ...form, price })} required />
            </label>
            <label>
              Cupo
              <input
                value={form.quota}
                onChange={(e) => setForm({ ...form, quota: digits(e.target.value) })}
                inputMode="numeric"
                required
              />
            </label>
          </div>
          {!form.id && (
            <label>
              Etapa (General, Preventa…)
              <input value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })} required />
            </label>
          )}
          <details className="more">
            <summary>Más opciones</summary>
            <div className="stack">
              <div className="two">
                <label>
                  Vender desde
                  <input type="datetime-local" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
                </label>
                <label>
                  Vender hasta
                  <input type="datetime-local" value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} />
                </label>
              </div>
              {!form.id && d.sessions.length > 1 && (
                <fieldset>
                  <legend>Vale para</legend>
                  {d.sessions.map((s) => (
                    <label key={s.id} className="check">
                      <input
                        type="checkbox"
                        checked={form.idxs.includes(s.idx)}
                        onChange={(e) =>
                          setForm({ ...form, idxs: e.target.checked ? [...form.idxs, s.idx] : form.idxs.filter((x) => x !== s.idx) })
                        }
                      />
                      {shortWhen(s.startsAt)}
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
          </details>
        </FormDialog>
      )}
    </section>
  );
}
