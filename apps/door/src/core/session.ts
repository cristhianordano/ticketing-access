import { httpApi } from './api';
import { GateDB } from './db';
import { Gate } from './gate';

/** Una sola base y una sola puerta por pestaña. */
export const db = new GateDB();

export interface Auth {
  token: string;
  name: string;
  organizer: string;
}

export const loadAuth = () => db.getMeta<Auth>('auth');
export const saveAuth = (a: Auth) => db.setMeta('auth', a);
export const clearAuth = () => db.meta.delete('auth');

/** La puerta usa el token vigente; al volver a iniciar sesión se crea una nueva con el mismo almacenamiento local. */
export const makeGate = (token: string) => new Gate(db, httpApi(token));

export async function login(organizer: string, document: string, secret: string): Promise<Auth> {
  const res = await fetch('/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ organizer, document, secret }),
  }).catch(() => {
    throw new Error('No hay conexión con el servidor');
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail ?? 'No se pudo iniciar sesión');
  if (!['gate', 'supervisor'].includes(body.user.role)) throw new Error('Este usuario no puede operar la puerta');
  return { token: body.token, name: body.user.name, organizer };
}

export interface GateContext {
  id: string;
  name: string;
  sessions: { id: string; idx: number; startsAt: string; endsAt: string }[];
  checkpoints: { id: string; name: string }[];
}

export async function loadContext(token: string): Promise<GateContext[]> {
  const res = await fetch('/v1/sync/context', { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(res.status === 401 ? 'Sesión vencida' : 'No se pudo cargar la lista de eventos');
  return (await res.json()).events;
}
