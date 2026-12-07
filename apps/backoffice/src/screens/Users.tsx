import { ROLE_NAMES, type Role, roles } from '@acceso/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { Dialog } from '../components/Dialog';
import { ApiProblem, api, when } from '../lib/api';
import { toIso } from '../lib/dates';

interface GrantRow {
  role: Role;
  eventId: string | null;
  expiresAt?: string | null;
}
interface UserRow {
  id: string;
  name: string;
  email: string | null;
  document: string | null;
  linked: boolean;
  grants: GrantRow[];
  active: boolean;
  expiresAt: string | null;
}
type EventOption = { id: string; name: string };

const errText = (e: unknown) => (e instanceof ApiProblem ? e.message : 'Error inesperado');

/** Una fila por permiso: qué rol y dónde. */
function GrantsEditor({ value, events, onChange }: { value: GrantRow[]; events: EventOption[]; onChange: (g: GrantRow[]) => void }) {
  const set = (i: number, patch: Partial<GrantRow>) => onChange(value.map((g, k) => (k === i ? { ...g, ...patch } : g)));
  return (
    <fieldset className="stack">
      <legend>Permisos</legend>
      {value.map((g, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: las filas no tienen identidad propia
        <div className="two" key={i}>
          <label>
            Rol
            <select value={g.role} onChange={(e) => set(i, { role: e.target.value as Role })}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_NAMES[r]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Alcance
            <select value={g.eventId ?? ''} onChange={(e) => set(i, { eventId: e.target.value || null })}>
              <option value="">Todo el organizador</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  Solo {ev.name}
                </option>
              ))}
            </select>
          </label>
          {value.length > 1 && (
            <button type="button" onClick={() => onChange(value.filter((_, k) => k !== i))}>
              Quitar
            </button>
          )}
        </div>
      ))}
      <button type="button" onClick={() => onChange([...value, { role: 'cashier', eventId: null }])}>
        Agregar otro permiso
      </button>
    </fieldset>
  );
}

const emptyForm = () => ({ name: '', email: '', expiresAt: '', grants: [{ role: 'cashier', eventId: null }] as GrantRow[] });

export function Users({ selfId }: { selfId: string }) {
  const [users, setUsers] = useState<UserRow[]>();
  const [events, setEvents] = useState<EventOption[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [editing, setEditing] = useState<{ user: UserRow; grants: GrantRow[] } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  const load = useCallback(async () => setUsers((await api<{ users: UserRow[] }>('/v1/admin/users')).users), []);
  useEffect(() => {
    load().catch((e) => setError(errText(e)));
    api<{ events: EventOption[] }>('/v1/admin/events').then(
      (r) => setEvents(r.events),
      (e) => setError(errText(e)),
    );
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

  const eventName = (id: string) => events.find((e) => e.id === id)?.name ?? 'un evento';
  const describe = (grants: GrantRow[]) =>
    grants.length === 0
      ? 'Sin permisos'
      : grants.map((g) => `${ROLE_NAMES[g.role]}${g.eventId ? ` en ${eventName(g.eventId)}` : ''}`).join(', ');

  return (
    <section className="stack">
      <form
        className="panel stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const r = await api<{ link: string }>('/v1/admin/invitations', {
              body: {
                name: form.name,
                email: form.email,
                grants: form.grants,
                expiresAt: form.expiresAt ? toIso(form.expiresAt) : null,
              },
            });
            setLink({ email: form.email, url: r.link });
            setForm(emptyForm());
          });
        }}
      >
        <h2>Invitar usuario</h2>
        <div className="two">
          <label>
            Nombre
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoComplete="off" />
          </label>
          <label>
            Correo de su cuenta Google
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
              autoComplete="off"
            />
          </label>
          <label>
            Vence (personal eventual, opcional)
            <input type="datetime-local" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
          </label>
        </div>
        <GrantsEditor value={form.grants} events={events} onChange={(grants) => setForm({ ...form, grants })} />
        <button type="submit" className="primary">
          Crear invitación
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}
      <ul className="results">
        {users?.map((u) => (
          <li key={u.id} className="panel line">
            <div>
              <strong>{u.name}</strong> <span className="muted">· {u.email ?? `doc. ${u.document}`}</span>
              <div>{describe(u.grants)}</div>
              <div className="muted">{u.expiresAt ? `Vence ${when(u.expiresAt)}` : 'Sin vencimiento'}</div>
            </div>
            <div className="row">
              {!u.active && <span className="pill bad">Desactivado</span>}
              {u.email && !u.linked && <span className="pill warn">Invitación pendiente</span>}
              <button
                type="button"
                disabled={u.id === selfId}
                title={u.id === selfId ? 'No puede cambiar sus propios permisos' : undefined}
                onClick={() => setEditing({ user: u, grants: u.grants.length ? u.grants : [{ role: 'cashier', eventId: null }] })}
              >
                Permisos
              </button>
              {u.email && (
                <button
                  type="button"
                  disabled={u.id === selfId}
                  onClick={() =>
                    setConfirm({
                      title: 'Nuevo enlace de invitación',
                      label: 'Generar enlace',
                      body: (
                        <p>
                          <strong>{u.name}</strong> queda desvinculado de su cuenta actual y se cierran sus sesiones. Tendrá que entrar con
                          el enlace nuevo.
                        </p>
                      ),
                      onConfirm: async () => {
                        const r = await api<{ link: string }>(`/v1/admin/users/${u.id}/invitation`, { method: 'POST' });
                        setLink({ email: u.email ?? '', url: r.link });
                        await load();
                      },
                    })
                  }
                >
                  Nuevo enlace
                </button>
              )}
              <button
                type="button"
                className={u.active ? 'danger' : ''}
                disabled={u.id === selfId}
                title={u.id === selfId ? 'No puede desactivar su propio usuario' : undefined}
                onClick={() => {
                  const toggle = async () => {
                    await api(`/v1/admin/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } });
                    await load();
                  };
                  if (!u.active) return void run(toggle);
                  setConfirm({
                    title: 'Desactivar usuario',
                    label: 'Desactivar',
                    danger: true,
                    body: (
                      <p>
                        <strong>{u.name}</strong> ya no podrá iniciar sesión y se cierran sus sesiones abiertas. Puede volver a activarlo
                        después.
                      </p>
                    ),
                    onConfirm: toggle,
                  });
                }}
              >
                {u.active ? 'Desactivar' : 'Activar'}
              </button>
            </div>
          </li>
        ))}
      </ul>

      {link && (
        <Dialog title="Enlace de invitación" onClose={() => setLink(null)}>
          <div className="stack">
            <p>
              Envíelo a <strong>{link.email}</strong>. Sirve una sola vez, durante 72 horas, y solo con esa cuenta. No se volverá a mostrar.
            </p>
            <label>
              Enlace
              <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
            </label>
            <div className="row">
              <button type="button" className="primary" onClick={() => void navigator.clipboard.writeText(link.url)}>
                Copiar
              </button>
              <button type="button" onClick={() => setLink(null)}>
                Cerrar
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {editing && (
        <Dialog title={`Permisos de ${editing.user.name}`} onClose={() => setEditing(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api(`/v1/admin/users/${editing.user.id}/grants`, { method: 'PUT', body: { grants: editing.grants } });
                setEditing(null);
              });
            }}
          >
            <GrantsEditor value={editing.grants} events={events} onChange={(grants) => setEditing({ ...editing, grants })} />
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
    </section>
  );
}
