import { ROLE_NAMES, type Role, roles } from '@acceso/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { Dialog } from '../components/Dialog';
import { FormDialog } from '../components/FormDialog';
import { LoadError } from '../components/LoadError';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { api, errText, when } from '../lib/api';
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

/** Qué puede hacer cada rol, en una línea (según los permisos de `@acceso/contracts`). */
const ROLE_HINTS: Record<Role, string> = {
  admin: 'Todo: eventos, usuarios, ventas y reportes.',
  supervisor: 'Vende, anula, controla puertas y ve reportes.',
  cashier: 'Vende y cierra su caja.',
  support: 'Busca, reimprime y cambia titulares.',
  gate: 'Controla el ingreso con el celular.',
  auditor: 'Ve y descarga reportes.',
  external_organizer: 'Ve las ventas de un evento.',
};

/** El organizador externo siempre se limita a un evento: el servidor rechaza darle todos. */
const missingEvent = (grants: GrantRow[]) =>
  grants.some((g) => g.role === 'external_organizer' && !g.eventId) && 'Elija el evento del organizador externo.';

/** Una fila por permiso: qué rol y dónde. */
function GrantsEditor({ value, events, onChange }: { value: GrantRow[]; events: EventOption[]; onChange: (g: GrantRow[]) => void }) {
  const set = (i: number, patch: Partial<GrantRow>) => onChange(value.map((g, k) => (k === i ? { ...g, ...patch } : g)));
  return (
    <div className="stack">
      {value.map((g, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: las filas no tienen identidad propia
        <fieldset key={i}>
          <legend className="sr-only">Permiso {i + 1}</legend>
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
          <p className="muted">{ROLE_HINTS[g.role]}</p>
          <label>
            Dónde
            <select value={g.eventId ?? ''} onChange={(e) => set(i, { eventId: e.target.value || null })}>
              <option value="">Todos los eventos</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
          </label>
          {value.length > 1 && (
            <button type="button" className="link start" onClick={() => onChange(value.filter((_, k) => k !== i))}>
              Quitar este rol
            </button>
          )}
        </fieldset>
      ))}
      <button type="button" className="link start" onClick={() => onChange([...value, { role: 'cashier', eventId: null }])}>
        Agregar otro rol
      </button>
    </div>
  );
}

const emptyForm = () => ({ name: '', email: '', expiresAt: '', grants: [{ role: 'cashier', eventId: null }] as GrantRow[] });

/** El enlace se muestra una sola vez: se puede copiar o compartir, y se confirma que se copió. */
function InviteLink({ link, onClose }: { link: { email: string; url: string }; onClose: () => void }) {
  const [copied, setCopied] = useState('');
  return (
    <Dialog title="Enlace de invitación" onClose={onClose}>
      <div className="stack">
        <p className="wrap">
          Para <strong>{link.email}</strong>. Un solo uso, 72 horas.
        </p>
        <label>
          Enlace
          <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
        </label>
        <p className="success-line" role="status">
          {copied}
        </p>
        <div className="row">
          <button
            type="button"
            className="primary"
            data-autofocus
            onClick={() =>
              void (navigator.clipboard?.writeText(link.url) ?? Promise.reject()).then(
                () => setCopied('Copiado'),
                () => setCopied('No se pudo copiar: mantenga presionado el enlace.'),
              )
            }
          >
            Copiar
          </button>
          {'share' in navigator && (
            <button type="button" onClick={() => void navigator.share({ url: link.url }).catch(() => {})}>
              Compartir
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function Users({ selfId }: { selfId: string }) {
  const [users, setUsers] = useState<UserRow[]>();
  const [events, setEvents] = useState<EventOption[]>([]);
  const [error, setError] = useState('');
  const [invite, setInvite] = useState<ReturnType<typeof emptyForm>>();
  const [link, setLink] = useState<{ email: string; url: string }>();
  const [editing, setEditing] = useState<{ user: UserRow; grants: GrantRow[] }>();
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  const [say, toast] = useToast();
  const load = useCallback(async () => {
    setError('');
    try {
      const [u, e] = await Promise.all([api<{ users: UserRow[] }>('/v1/admin/users'), api<{ events: EventOption[] }>('/v1/admin/events')]);
      setUsers(u.users);
      setEvents(e.events);
    } catch (err) {
      setError(errText(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!users) return error ? <LoadError text={error} onRetry={load} /> : <Skeleton />;

  const eventName = (id: string) => events.find((e) => e.id === id)?.name ?? 'un evento';
  const describe = (grants: GrantRow[]) =>
    grants.length === 0
      ? 'Sin permisos'
      : grants.map((g) => `${ROLE_NAMES[g.role]}${g.eventId ? ` · ${eventName(g.eventId)}` : ''}`).join(', ');
  const summary = (u: UserRow) => (
    <>
      <strong>{u.name}</strong>
      <span className="muted">{describe(u.grants)}</span>
      {(u.id === selfId || !u.active || (u.email && !u.linked) || u.expiresAt) && (
        <span className="item-foot">
          {u.id === selfId && <span className="pill ink">Usted</span>}
          {!u.active && <span className="pill bad">Desactivado</span>}
          {u.email && !u.linked && <span className="pill warn">Invitación pendiente</span>}
          {u.expiresAt && <span className="muted">Vence {when(u.expiresAt)}</span>}
        </span>
      )}
    </>
  );

  async function toggle(u: UserRow) {
    await api(`/v1/admin/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } });
    setEditing(undefined);
    await load();
    say(u.active ? 'Usuario desactivado' : 'Usuario activado');
  }

  return (
    <section className="stack">
      {toast}
      <button type="button" className="primary start" onClick={() => setInvite(emptyForm())}>
        Invitar
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ul className="rows">
        {users.map((u) => (
          <li key={u.id}>
            {u.id === selfId ? (
              // El propio usuario no se puede cambiar: no se ofrece.
              <div className="item">{summary(u)}</div>
            ) : (
              <button
                type="button"
                className="item"
                onClick={() => setEditing({ user: u, grants: u.grants.length ? u.grants : [{ role: 'cashier', eventId: null }] })}
              >
                {summary(u)}
              </button>
            )}
          </li>
        ))}
      </ul>

      {invite && (
        <FormDialog
          title="Invitar"
          submit="Crear invitación"
          blocked={missingEvent(invite.grants)}
          onClose={() => setInvite(undefined)}
          onSubmit={async () => {
            const r = await api<{ link: string }>('/v1/admin/invitations', {
              body: {
                name: invite.name,
                email: invite.email,
                grants: invite.grants,
                expiresAt: invite.expiresAt ? toIso(invite.expiresAt) : null,
              },
            });
            setLink({ email: invite.email, url: r.link });
            await load();
          }}
        >
          <label>
            Nombre
            <input value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} required autoComplete="off" />
          </label>
          <label>
            Correo de Google
            <input
              type="email"
              value={invite.email}
              onChange={(e) => setInvite({ ...invite, email: e.target.value })}
              required
              autoComplete="off"
            />
          </label>
          <GrantsEditor value={invite.grants} events={events} onChange={(grants) => setInvite({ ...invite, grants })} />
          <details className="more">
            <summary>Personal eventual</summary>
            <label>
              Vence
              <input type="datetime-local" value={invite.expiresAt} onChange={(e) => setInvite({ ...invite, expiresAt: e.target.value })} />
            </label>
          </details>
        </FormDialog>
      )}

      {editing && (
        <FormDialog
          title={editing.user.name}
          submit="Guardar"
          blocked={missingEvent(editing.grants)}
          onClose={() => setEditing(undefined)}
          onSubmit={async () => {
            await api(`/v1/admin/users/${editing.user.id}/grants`, { method: 'PUT', body: { grants: editing.grants } });
            await load();
            say('Guardado');
          }}
        >
          <p className="muted wrap">{editing.user.email ?? `Documento ${editing.user.document}`}</p>
          <GrantsEditor value={editing.grants} events={events} onChange={(grants) => setEditing({ ...editing, grants })} />
          <div className="row account">
            {editing.user.email && (
              <button
                type="button"
                onClick={() => {
                  const u = editing.user;
                  setEditing(undefined);
                  setConfirm({
                    title: 'Reenviar invitación',
                    label: 'Crear enlace nuevo',
                    body: <p>{u.name} saldrá de su sesión y deberá entrar con el enlace nuevo.</p>,
                    onConfirm: async () => {
                      const r = await api<{ link: string }>(`/v1/admin/users/${u.id}/invitation`, { method: 'POST' });
                      setLink({ email: u.email ?? '', url: r.link });
                      await load();
                    },
                  });
                }}
              >
                Reenviar invitación
              </button>
            )}
            <button
              type="button"
              className={editing.user.active ? 'danger' : ''}
              onClick={() => {
                const u = editing.user;
                setEditing(undefined);
                setConfirm({
                  title: u.active ? 'Desactivar usuario' : 'Activar usuario',
                  label: u.active ? 'Desactivar' : 'Activar',
                  danger: u.active,
                  body: <p>{u.active ? `${u.name} no podrá entrar. Puede reactivarlo.` : `${u.name} podrá volver a entrar.`}</p>,
                  onConfirm: () => toggle(u),
                });
              }}
            >
              {editing.user.active ? 'Desactivar' : 'Activar'}
            </button>
          </div>
        </FormDialog>
      )}

      {confirm && <Confirm spec={confirm} onClose={() => setConfirm(undefined)} />}
      {link && <InviteLink link={link} onClose={() => setLink(undefined)} />}
    </section>
  );
}
