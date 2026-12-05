import { useCallback, useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { ApiProblem, api, fmtInt } from '../lib/api';

interface Venue {
  id: string;
  name: string;
  address: string | null;
  sectors: { id: string; name: string; capacity: number }[];
  checkpoints: { id: string; name: string; kind: string; sectorIds: string[] }[];
}

const errText = (e: unknown) => (e instanceof ApiProblem ? e.message : 'Error inesperado');

export function Venues() {
  const [venues, setVenues] = useState<Venue[]>();
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const load = useCallback(async () => setVenues((await api<{ venues: Venue[] }>('/v1/admin/venues')).venues), []);
  useEffect(() => {
    load().catch((e) => setError(errText(e)));
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errText(e));
    }
  }

  return (
    <section className="stack">
      <form
        className="panel row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api('/v1/admin/venues', { body: { name, ...(address.trim() ? { address } : {}) } });
            setName('');
            setAddress('');
          });
        }}
      >
        <label className="grow">
          Nueva sede
          <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Estadio, teatro, club…" />
        </label>
        <label className="grow">
          Dirección
          <input value={address} onChange={(e) => setAddress(e.target.value)} />
        </label>
        <button type="submit" className="primary">
          Crear sede
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {venues?.length === 0 && <p className="panel muted">Todavía no hay sedes. Cree la primera para poder armar eventos.</p>}
      {venues?.map((v) => (
        <VenueCard key={v.id} venue={v} run={run} />
      ))}
    </section>
  );
}

function VenueCard({ venue, run }: { venue: Venue; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [sector, setSector] = useState({ name: '', capacity: '' });
  const [point, setPoint] = useState<{ id?: string; name: string; sectorIds: string[] } | null>(null);
  const sectorName = (id: string) => venue.sectors.find((s) => s.id === id)?.name ?? '?';

  return (
    <article className="panel">
      <h2>
        {venue.name} {venue.address && <span className="muted">· {venue.address}</span>}
      </h2>

      <h3>Sectores</h3>
      <ul className="chips">
        {venue.sectors.map((s) => (
          <li key={s.id}>
            {s.name} <span className="muted">· {fmtInt(s.capacity)}</span>
          </li>
        ))}
        {venue.sectors.length === 0 && <li className="muted">Sin sectores</li>}
      </ul>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api(`/v1/admin/venues/${venue.id}/sectors`, { body: { name: sector.name, capacity: Number(sector.capacity) } });
            setSector({ name: '', capacity: '' });
          });
        }}
      >
        <label className="grow">
          Sector
          <input
            value={sector.name}
            onChange={(e) => setSector({ ...sector, name: e.target.value })}
            required
            placeholder="General, Platea, VIP…"
          />
        </label>
        <label>
          Capacidad
          <input
            value={sector.capacity}
            onChange={(e) => setSector({ ...sector, capacity: e.target.value.replace(/\D/g, '') })}
            inputMode="numeric"
            required
          />
        </label>
        <button type="submit">Agregar sector</button>
      </form>

      <h3>Puertas</h3>
      <p className="muted">Cada puerta acepta solo los sectores que se marquen. Una entrada de otro sector se rechaza ahí.</p>
      <ul className="results">
        {venue.checkpoints.map((c) => (
          <li key={c.id} className="line">
            <div>
              <strong>{c.name}</strong> <span className="muted">· {c.sectorIds.map(sectorName).join(', ') || 'ningún sector'}</span>
            </div>
            <button type="button" onClick={() => setPoint({ id: c.id, name: c.name, sectorIds: c.sectorIds })}>
              Editar
            </button>
          </li>
        ))}
      </ul>
      <button type="button" disabled={venue.sectors.length === 0} onClick={() => setPoint({ name: '', sectorIds: [] })}>
        Agregar puerta
      </button>

      {point && (
        <Dialog title={point.id ? 'Editar puerta' : 'Nueva puerta'} onClose={() => setPoint(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const body = { name: point.name, sectorIds: point.sectorIds };
                if (point.id) await api(`/v1/admin/checkpoints/${point.id}`, { method: 'PUT', body });
                else await api(`/v1/admin/venues/${venue.id}/checkpoints`, { body });
                setPoint(null);
              });
            }}
          >
            <label>
              Nombre
              <input value={point.name} onChange={(e) => setPoint({ ...point, name: e.target.value })} required />
            </label>
            <fieldset>
              <legend>Sectores que acepta</legend>
              {venue.sectors.map((s) => (
                <label key={s.id} className="check">
                  <input
                    type="checkbox"
                    checked={point.sectorIds.includes(s.id)}
                    onChange={(e) =>
                      setPoint({
                        ...point,
                        sectorIds: e.target.checked ? [...point.sectorIds, s.id] : point.sectorIds.filter((x) => x !== s.id),
                      })
                    }
                  />
                  {s.name}
                </label>
              ))}
            </fieldset>
            <div className="row">
              <button type="submit" className="primary" disabled={point.sectorIds.length === 0}>
                Guardar
              </button>
              <button type="button" onClick={() => setPoint(null)}>
                Cancelar
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </article>
  );
}
