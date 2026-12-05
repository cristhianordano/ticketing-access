import { useCallback, useEffect, useState } from 'react';
import { Confirm, type ConfirmSpec } from '../components/Confirm';
import { Dialog } from '../components/Dialog';
import { ApiProblem, api, when } from '../lib/api';
import { toIso } from '../lib/dates';

interface UserRow {
  id: string;
  name: string;
  document: string;
  role: string;
  active: boolean;
  expiresAt: string | null;
}

const ROLES: Record<string, string> = {
  admin: 'Administrador',
  cashier: 'Cajero',
  gate: 'Puerta',
  supervisor: 'Supervisor',
  support: 'Soporte',
  auditor: 'Contador / auditor',
  external_organizer: 'Organizador externo',
};
const errText = (e: unknown) => (e instanceof ApiProblem ? e.message : 'Error inesperado');

export function Users({ selfId }: { selfId: string }) {
  const [users, setUsers] = useState<UserRow[]>();
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', document: '', role: 'cashier', secret: '', expiresAt: '' });
  const [reset, setReset] = useState<UserRow | null>(null);
  const [newSecret, setNewSecret] = useState('');
  const [confirm, setConfirm] = useState<ConfirmSpec>();
  const load = useCallback(async () => setUsers((await api<{ users: UserRow[] }>('/v1/admin/users')).users), []);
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
  const isGate = form.role === 'gate';

  return (
    <section className="stack">
      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api('/v1/admin/users', {
              body: {
                name: form.name,
                document: form.document,
                role: form.role,
                secret: form.secret,
                expiresAt: form.expiresAt ? toIso(form.expiresAt) : null,
              },
            });
            setForm({ ...form, name: '', document: '', secret: '', expiresAt: '' });
          });
        }}
      >
        <h2>Nuevo usuario</h2>
        <div className="two">
          <label>
            Nombre
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoComplete="off" />
          </label>
          <label>
            Documento (es su usuario)
            <input
              value={form.document}
              onChange={(e) => setForm({ ...form, document: e.target.value })}
              required
              inputMode="numeric"
              autoComplete="off"
            />
          </label>
          <label>
            Rol
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value, secret: '' })}>
              {Object.entries(ROLES).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            {isGate ? 'PIN (4 a 8 números)' : 'Contraseña (mínimo 8 caracteres)'}
            <input
              type="text"
              value={form.secret}
              onChange={(e) => setForm({ ...form, secret: e.target.value })}
              required
              autoComplete="off"
              inputMode={isGate ? 'numeric' : 'text'}
            />
          </label>
          <label>
            Vence (personal eventual, opcional)
            <input type="datetime-local" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
          </label>
        </div>
        <button type="submit" className="primary">
          Crear usuario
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
              <strong>{u.name}</strong>{' '}
              <span className="muted">
                · doc. {u.document} · {ROLES[u.role] ?? u.role}
              </span>
              <div className="muted">{u.expiresAt ? `Vence ${when(u.expiresAt)}` : 'Sin vencimiento'}</div>
            </div>
            <div className="row">
              {!u.active && <span className="pill bad">Desactivado</span>}
              <button
                type="button"
                onClick={() => {
                  setReset(u);
                  setNewSecret('');
                }}
              >
                Reiniciar clave
              </button>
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

      {reset && (
        <Dialog title={`Reiniciar clave de ${reset.name}`} onClose={() => setReset(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api(`/v1/admin/users/${reset.id}/reset-secret`, { body: { secret: newSecret } });
                setReset(null);
              });
            }}
          >
            <p className="muted">Se cierran todas sus sesiones abiertas. Entréguele la clave nueva en persona.</p>
            <label>
              {reset.role === 'gate' ? 'PIN nuevo (4 a 8 números)' : 'Contraseña nueva (mínimo 8 caracteres)'}
              <input value={newSecret} onChange={(e) => setNewSecret(e.target.value)} required autoComplete="off" />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="row">
              <button type="submit" className="primary">
                Reiniciar
              </button>
              <button type="button" onClick={() => setReset(null)}>
                Cancelar
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
