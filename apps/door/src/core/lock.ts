import type { GateDB } from './db';

// PIN local: impide que quien levante un celular desatendido siga operando. Funciona sin conexión.
// No cifra los datos guardados (ver el hallazgo H12 en docs/PLAN-MEJORAS.md).

export const MAX_ATTEMPTS = 5;

interface Pin {
  salt: Uint8Array;
  hash: Uint8Array;
  failed: number;
  /** Hasta cuándo no se aceptan intentos (solo si no se pudo cerrar la sesión). */
  waitUntil?: number;
}

async function derive(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 200_000 },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export const validPin = (pin: string) => /^\d{4,8}$/.test(pin);
export const hasPin = async (db: GateDB) => !!(await db.getMeta<Pin>('pin'));
export const pinAttempts = async (db: GateDB) => (await db.getMeta<Pin>('pin'))?.failed ?? 0;
/** Milisegundos que faltan para poder probar otra vez. */
export const pinWait = async (db: GateDB) => Math.max(0, ((await db.getMeta<Pin>('pin'))?.waitUntil ?? 0) - Date.now());
export const clearPin = (db: GateDB) => db.meta.delete('pin');

export async function setPin(db: GateDB, pin: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await db.setMeta('pin', { salt, hash: await derive(pin, salt), failed: 0 });
}

/** Sin el servidor no se puede volver a entrar: cerrar la sesión dejaría la puerta sin escanear. */
export const serverReachable = () =>
  fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(4000) }).then(
    (r) => r.ok,
    () => false,
  );

/** 30 s tras el quinto error, el doble en cada uno siguiente, hasta 15 minutos. */
const delay = (failed: number) => Math.min(30_000 * 2 ** (failed - MAX_ATTEMPTS), 15 * 60_000);

/**
 * 'locked': demasiados intentos; hay que volver a iniciar sesión (lo pendiente de subir no se pierde).
 * 'wait': demasiados intentos y sin servidor; se puede probar de nuevo más tarde.
 */
export async function tryPin(db: GateDB, pin: string, canRelogin = serverReachable): Promise<'ok' | 'wrong' | 'locked' | 'wait'> {
  const saved = await db.getMeta<Pin>('pin');
  if (!saved) return 'locked';
  if (saved.failed >= MAX_ATTEMPTS) {
    if (await canRelogin()) return 'locked';
    if (Date.now() < (saved.waitUntil ?? 0)) return 'wait';
  }
  // El intento y la espera se anotan antes de comprobar: recargar la página no regala intentos.
  const failed = saved.failed + 1;
  await db.setMeta('pin', { ...saved, failed, ...(failed >= MAX_ATTEMPTS && { waitUntil: Date.now() + delay(failed) }) });
  const hash = await derive(pin, saved.salt);
  if (hash.every((byte, i) => byte === saved.hash[i])) {
    await db.setMeta('pin', { salt: saved.salt, hash: saved.hash, failed: 0 });
    return 'ok';
  }
  if (failed < MAX_ATTEMPTS) return 'wrong';
  return (await canRelogin()) ? 'locked' : 'wait';
}
