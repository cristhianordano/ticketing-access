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

/**
 * Olvida la sesión y borra la copia de las entradas (nombres y cédulas). Los escaneos pendientes de subir se conservan.
 * Sin la configuración, al volver a entrar hay que elegir la puerta y bajar la copia otra vez.
 */
export async function clearAuth() {
  await Promise.all([db.tickets.clear(), db.entered.clear(), db.meta.bulkDelete(['config', 'review'])]);
  await db.meta.delete('auth');
  await clearPin(db);
}

/**
 * Cierra la sesión en el celular y en el servidor. La salida queda anotada hasta que el servidor la confirme:
 * si no, recargar la página recuperaría la sesión y se saltaría el PIN.
 */
export async function logout(auth?: Auth) {
  await db.setMeta('signOut', { token: auth?.token });
  await clearAuth();
  await finishSignOut();
}

/** Completa una salida pendiente. `false` si todavía no se pudo avisar al servidor. */
export async function finishSignOut(): Promise<boolean> {
  const pending = await db.getMeta<{ token?: string }>('signOut');
  if (!pending) return true;
  const res = await doorFetch(db, pending.token)('/v1/auth/logout', { method: 'POST', signal: AbortSignal.timeout(5000) }).catch(
    () => null,
  );
  if (!res?.ok && res?.status !== 401) return false;
  await db.meta.delete('signOut');
  return true;
}

/** La sesión con la que arranca la app: ninguna si hay una salida pendiente. */
export async function resume(): Promise<Auth | null> {
  if (await db.getMeta('signOut')) {
    await finishSignOut();
    return null;
  }
  // Sin sesión guardada puede haber una recién creada al volver de Google.
  return (await loadAuth()) ?? (await adoptSession());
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
  // Entrar con credenciales reemplaza cualquier salida que haya quedado pendiente.
  await db.meta.delete('signOut');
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
