import type { GateDB } from './db';

// PIN local: impide que quien levante un celular desatendido siga operando. Funciona sin conexión.
// No cifra los datos guardados (ver el hallazgo H12 en docs/PLAN-MEJORAS.md).

export const MAX_ATTEMPTS = 5;

interface Pin {
  salt: Uint8Array;
  hash: Uint8Array;
  failed: number;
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
export const clearPin = (db: GateDB) => db.meta.delete('pin');

export async function setPin(db: GateDB, pin: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await db.setMeta('pin', { salt, hash: await derive(pin, salt), failed: 0 });
}

/** 'locked': demasiados intentos; hay que volver a iniciar sesión (lo pendiente de subir no se pierde). */
export async function tryPin(db: GateDB, pin: string): Promise<'ok' | 'wrong' | 'locked'> {
  const saved = await db.getMeta<Pin>('pin');
  if (!saved || saved.failed >= MAX_ATTEMPTS) return 'locked';
  // El intento se cuenta antes de comprobar: recargar la página no regala intentos.
  await db.setMeta('pin', { ...saved, failed: saved.failed + 1 });
  const hash = await derive(pin, saved.salt);
  if (hash.every((byte, i) => byte === saved.hash[i])) {
    await db.setMeta('pin', { ...saved, failed: 0 });
    return 'ok';
  }
  return saved.failed + 1 >= MAX_ATTEMPTS ? 'locked' : 'wrong';
}
