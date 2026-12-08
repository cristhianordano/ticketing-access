import { httpApi } from './api';
import { GateDB } from './db';
import { deviceKeys, doorFetch } from './device';
import { Gate } from './gate';
import { clearPin } from './lock';

/** Una sola base y una sola puerta por pestaña. */
export const db = new GateDB();

export interface Auth {
  name: string;
  /** Solo con el acceso de desarrollo; con Google la sesión viaja en una cookie que la app no puede leer. */
  token?: string;
}

export const loadAuth = () => db.getMeta<Auth>('auth');

/** Olvida la sesión. Los escaneos pendientes de subir se conservan. */
export async function clearAuth() {
  await db.meta.delete('auth');
  await clearPin(db);
}

export async function logout(auth: Auth) {
  await doorFetch(db, auth.token)('/v1/auth/logout', { method: 'POST' }).catch(() => {});
  await clearAuth();
}

export const makeApi = (auth: Auth) => httpApi(doorFetch(db, auth.token));
/** Al volver a iniciar sesión se crea una puerta nueva con el mismo almacenamiento local. */
export const makeGate = (auth: Auth) => new Gate(db, makeApi(auth));

/**
 * Toma la sesión que quedó tras entrar: comprueba que pueda operar la puerta, registra este celular y la guarda.
 * Devuelve `null` si no hay sesión.
 */
export async function adoptSession(token?: string): Promise<Auth | null> {
  const send = doorFetch(db, token);
  const res = await send('/v1/auth/me').catch(() => null);
  if (!res?.ok) return null;
  const me = await res.json();
  if (!me.permissions.includes('gate.scan')) throw new Error('Este usuario no puede operar la puerta');
  if (!me.device && me.authMethod === 'google') {
    const publicKey = await crypto.subtle.exportKey('jwk', (await deviceKeys(db)).publicKey);
    const bound = await send('/v1/devices', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publicKey, label: navigator.userAgent.slice(0, 120) }),
    });
    if (!bound.ok) throw new Error('No se pudo registrar este celular');
  }
  const auth: Auth = { name: me.name, token };
  await db.setMeta('auth', auth);
  return auth;
}

/** Documento y PIN: el servidor solo lo ofrece en desarrollo. */
export async function login(organizer: string, document: string, secret: string): Promise<Auth> {
  const res = await doorFetch(db)('/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ organizer, document, secret }),
  }).catch(() => {
    throw new Error('No hay conexión con el servidor');
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail ?? 'No se pudo iniciar sesión');
  const auth = await adoptSession(body.token);
  if (!auth) throw new Error('No se pudo iniciar sesión');
  return auth;
}

export interface GateContext {
  id: string;
  name: string;
  sessions: { id: string; idx: number; startsAt: string; endsAt: string }[];
  checkpoints: { id: string; name: string }[];
}

export async function loadContext(auth: Auth): Promise<GateContext[]> {
  const res = await doorFetch(db, auth.token)('/v1/sync/context');
  if (!res.ok) throw new Error(res.status === 401 ? 'Sesión vencida' : 'No se pudo cargar la lista de eventos');
  return (await res.json()).events;
}
