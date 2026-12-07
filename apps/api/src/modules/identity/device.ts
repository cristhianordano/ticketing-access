import { webcrypto } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, withTenant } from '../../db/client';
import { device, eventSession, session } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';
import type { AuthUser } from './auth';

// Prueba de posesión al estilo DPoP (RFC 9449): el celular firma cada petición con una clave que no se puede extraer,
// así una cookie copiada a otro equipo no sirve.

/** Margen para el reloj del celular. */
const WINDOW_SECONDS = 300;
const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;

export interface DeviceKey {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

const importKey = (k: DeviceKey) => webcrypto.subtle.importKey('jwk', { kty: k.kty, crv: k.crv, x: k.x, y: k.y }, ALG, false, ['verify']);

/**
 * `proof` = `<segundos>.<identificador>.<firma>` sobre método, ruta con consulta, segundos e identificador.
 * shortcut: no se recuerdan los identificadores usados (haría falta almacenamiento compartido entre réplicas); una prueba
 * interceptada podría repetirse dentro de la ventana, y las operaciones de puerta son idempotentes.
 */
export async function verifyProof(key: DeviceKey, proof: unknown, method: string, url: string, now = Date.now()): Promise<boolean> {
  if (typeof proof !== 'string') return false;
  const [iat, jti, signature, extra] = proof.split('.');
  if (!iat || !jti || !signature || extra !== undefined) return false;
  if (!(Math.abs(now / 1000 - Number(iat)) <= WINDOW_SECONDS)) return false;
  const data = new TextEncoder().encode(`${method}\n${url}\n${iat}\n${jti}`);
  return webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await importKey(key), Buffer.from(signature, 'base64url'), data);
}

/** Ata la sesión a un celular. Solo una vez: para cambiar de equipo hay que volver a entrar. */
export async function bindDevice(db: Db, user: AuthUser, i: { publicKey: DeviceKey; label: string }): Promise<{ deviceId: string }> {
  await importKey(i.publicKey).catch(() => {
    throw new DomainError('INVALID_REQUEST', 'La clave del celular no es válida');
  });
  const publicKey = { kty: i.publicKey.kty, crv: i.publicKey.crv, x: i.publicKey.x, y: i.publicKey.y };
  return withTenant(db, user.organizerId, async (tx) => {
    // El mismo celular conserva su identidad entre inicios de sesión.
    const [known] = await tx
      .select({ id: device.id })
      .from(device)
      .where(and(eq(device.status, 'active'), sql`${device.publicKey} = ${JSON.stringify(publicKey)}::jsonb`))
      .limit(1);
    const deviceId = known?.id ?? uuidv7();
    if (!known) await tx.insert(device).values({ id: deviceId, organizerId: user.organizerId, label: i.label, publicKey });
    const bound = await tx
      .update(session)
      .set({ deviceId })
      .where(and(eq(session.id, user.sessionId), isNull(session.deviceId)))
      .returning({ id: session.id });
    if (!bound.length) throw new DomainError('DUPLICATE', 'La sesión ya está registrada en un celular');
    await record(tx, {
      organizerId: user.organizerId,
      actorId: user.userId,
      action: 'device.bound',
      entity: 'device',
      entityId: deviceId,
      after: { label: i.label },
    });
    return { deviceId };
  });
}

const HOUR = 3_600_000;

/** La sesión de puerta dura lo que el evento: hasta 6 horas después de su última fecha (como máximo 8 días). */
export function extendForEvent(db: Db, user: AuthUser, sessionId: string): Promise<void> {
  return withTenant(db, user.organizerId, async (tx) => {
    const [chosen] = await tx.select({ eventId: eventSession.eventId }).from(eventSession).where(eq(eventSession.id, sessionId));
    if (!chosen) return;
    const dates = await tx.select({ endsAt: eventSession.endsAt }).from(eventSession).where(eq(eventSession.eventId, chosen.eventId));
    const last = Math.max(...dates.map((d) => d.endsAt.getTime())) + 6 * HOUR;
    const expiresAt = new Date(Math.min(Math.max(last, Date.now() + HOUR), Date.now() + 8 * 24 * HOUR));
    await tx.update(session).set({ expiresAt }).where(eq(session.id, user.sessionId));
  });
}
