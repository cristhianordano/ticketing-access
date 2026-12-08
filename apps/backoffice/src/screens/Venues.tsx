import { SectorPlate, setSectorColors } from '@acceso/design/SectorPlate';
import { useCallback, useEffect, useState } from 'react';
import { FormDialog } from '../components/FormDialog';
import { LoadError } from '../components/LoadError';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { api, errText, fmtInt } from '../lib/api';

interface Venue {
  id: string;
  name: string;
  address: string | null;
  sectors: { id: string; name: string; capacity: number; color: number }[];
  checkpoints: { id: string; name: string; kind: string; sectorIds: string[] }[];
}
type Form =
  | { kind: 'venue'; id?: string; name: string; address: string }
  | { kind: 'sector'; id?: string; name: string; capacity: string; color?: number }
  | { kind: 'gate'; id?: string; name: string; sectorIds: string[] };

const COLOR_NAMES = ['Azul', 'Naranja', 'Violeta', 'Celeste', 'Magenta', 'Gris'];
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function Venues() {
  const [venues, setVenues] = useState<Venue[]>();
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string>();
  const [form, setForm] = useState<Form>();
  const [say, toast] = useToast();
  const load = useCallback(async () => {
    setError('');
    try {
      const { venues } = await api<{ venues: Venue[] }>('/v1/admin/venues');
      setSectorColors(Object.fromEntries(venues.flatMap((v) => v.sectors.map((s) => [s.name.trim().toLowerCase(), s.color]))));
      setVenues(venues);
    } catch (e) {
      setError(errText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!venues) return error ? <LoadError text={error} onRetry={load} /> : <Skeleton />;
  const venue = venues.find((v) => v.id === openId);
  const sectorName = (id: string) => venue?.sectors.find((s) => s.id === id)?.name ?? '?';

  const send = async (path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body: unknown, done: string) => {
    const result = await api<{ id: string }>(path, { method, ...(body ? { body } : {}) });
    await load();
    say(done);
    return result;
  };

  return (
    <section className="stack">
      {toast}
      {!venue ? (
        <>
          <button type="button" className="primary start" onClick={() => setForm({ kind: 'venue', name: '', address: '' })}>
            Nueva sede
          </button>
          {venues.length === 0 && <p className="panel muted">Todavía no hay sedes.</p>}
          <ul className="rows">
            {venues.map((v) => (
              <li key={v.id}>
                <button type="button" className="item" onClick={() => setOpenId(v.id)}>
                  <strong>{v.name}</strong>
                  <span className="muted">
                    {count(v.sectors.length, 'sector', 'sectores')} · {count(v.checkpoints.length, 'puerta', 'puertas')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <button type="button" className="link start" onClick={() => setOpenId(undefined)}>
            ‹ Sedes
          </button>
          <div className="row title-row">
            <div className="grow">
              <h2>{venue.name}</h2>
              {venue.address && <p className="muted">{venue.address}</p>}
            </div>
            <button type="button" onClick={() => setForm({ kind: 'venue', id: venue.id, name: venue.name, address: venue.address ?? '' })}>
              Editar
            </button>
          </div>

          <article className="panel">
            <h3>Sectores</h3>
            <ul className="rows">
              {venue.sectors.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="item"
                    onClick={() => setForm({ kind: 'sector', id: s.id, name: s.name, capacity: String(s.capacity), color: s.color })}
                  >
                    <span className="with-plate">
                      <SectorPlate name={s.name} size="sm" />
                      <strong>{s.name}</strong>
                    </span>
                    <span className="muted">{fmtInt(s.capacity)} lugares</span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="start" onClick={() => setForm({ kind: 'sector', name: '', capacity: '' })}>
              Agregar sector
            </button>
          </article>

          <article className="panel">
            <h3>Puertas</h3>
            <ul className="rows">
              {venue.checkpoints.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="item"
                    onClick={() => setForm({ kind: 'gate', id: c.id, name: c.name, sectorIds: c.sectorIds })}
                  >
                    <strong>{c.name}</strong>
                    <span className="muted">{c.sectorIds.map(sectorName).join(', ') || 'Sin sectores'}</span>
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="start"
              disabled={venue.sectors.length === 0}
              onClick={() => setForm({ kind: 'gate', name: '', sectorIds: [] })}
            >
              Agregar puerta
            </button>
            {venue.sectors.length === 0 && <p className="muted">Primero agregue un sector.</p>}
          </article>
        </>
      )}

      {form?.kind === 'venue' && (
        <FormDialog
          title={form.id ? 'Editar sede' : 'Nueva sede'}
          submit="Guardar"
          onClose={() => setForm(undefined)}
          onSubmit={async () => {
            const body = { name: form.name, ...(form.address.trim() ? { address: form.address } : {}) };
            const r = form.id
              ? await send(`/v1/admin/venues/${form.id}`, 'PATCH', body, 'Guardado')
              : await send('/v1/admin/venues', 'POST', body, 'Sede creada');
            setOpenId(r.id);
          }}
          remove={
            form.id
              ? {
                  label: 'Borrar la sede',
                  run: async () => {
                    await send(`/v1/admin/venues/${form.id}`, 'DELETE', null, 'Sede borrada');
                    setOpenId(undefined);
                  },
                }
              : undefined
          }
        >
          <label>
            Nombre
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <label>
            Dirección (opcional)
            <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </label>
        </FormDialog>
      )}

      {venue && form?.kind === 'sector' && (
        <FormDialog
          title={form.id ? 'Editar sector' : 'Nuevo sector'}
          submit="Guardar"
          onClose={() => setForm(undefined)}
          onSubmit={() => {
            const body = { name: form.name, capacity: Number(form.capacity), ...(form.color ? { color: form.color } : {}) };
            return form.id
              ? send(`/v1/admin/sectors/${form.id}`, 'PATCH', body, 'Guardado')
              : send(`/v1/admin/venues/${venue.id}/sectors`, 'POST', body, 'Sector agregado');
          }}
          remove={
            form.id
              ? { label: 'Borrar el sector', run: () => send(`/v1/admin/sectors/${form.id}`, 'DELETE', null, 'Sector borrado') }
              : undefined
          }
        >
          <label>
            Nombre
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <label>
            Capacidad
            <input
              value={form.capacity}
              onChange={(e) => setForm({ ...form, capacity: e.target.value.replace(/\D/g, '') })}
              inputMode="numeric"
              required
            />
          </label>
          <fieldset className="swatches">
            <legend>Color{form.color ? `: ${COLOR_NAMES[form.color - 1]}` : ' (automático)'}</legend>
            {COLOR_NAMES.map((label, i) => (
              <label key={label} style={{ background: `var(--sector-${i + 1})` }}>
                <input
                  type="radio"
                  name="color"
                  aria-label={label}
                  checked={form.color === i + 1}
                  onChange={() => setForm({ ...form, color: i + 1 })}
                />
              </label>
            ))}
          </fieldset>
        </FormDialog>
      )}

      {venue && form?.kind === 'gate' && (
        <FormDialog
          title={form.id ? 'Editar puerta' : 'Nueva puerta'}
          submit="Guardar"
          blocked={form.sectorIds.length === 0 && 'Marque al menos un sector.'}
          onClose={() => setForm(undefined)}
          onSubmit={() => {
            const body = { name: form.name, sectorIds: form.sectorIds };
            return form.id
              ? send(`/v1/admin/checkpoints/${form.id}`, 'PUT', body, 'Guardado')
              : send(`/v1/admin/venues/${venue.id}/checkpoints`, 'POST', body, 'Puerta agregada');
          }}
          remove={
            form.id
              ? { label: 'Borrar la puerta', run: () => send(`/v1/admin/checkpoints/${form.id}`, 'DELETE', null, 'Puerta borrada') }
              : undefined
          }
        >
          <label>
            Nombre
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <fieldset>
            <legend>Deja pasar a</legend>
            {venue.sectors.map((s) => (
              <label key={s.id} className="check">
                <input
                  type="checkbox"
                  checked={form.sectorIds.includes(s.id)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      sectorIds: e.target.checked ? [...form.sectorIds, s.id] : form.sectorIds.filter((x) => x !== s.id),
                    })
                  }
                />
                {s.name}
              </label>
            ))}
          </fieldset>
        </FormDialog>
      )}
    </section>
  );
}
