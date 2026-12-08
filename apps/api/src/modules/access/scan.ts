import { verifyTicket } from '@acceso/ticket-crypto';
import { and, eq } from 'drizzle-orm';
import { type Db, withTenant } from '../../db/client';
import { checkpoint, presence, scanAttempt, signingKey, ticket } from '../../db/schema';
import { DomainError } from '../../errors';
import { type CheckInResult, checkIn, type RejectReason } from './check-in';

export interface ScanInput {
  organizerId: string;
  scanId: string;
  qr: string;
  sessionId: string;
  checkpointId: string;
  deviceId?: string;
  operatorId?: string;
  occurredAt: Date;
  offline: boolean;
}

// shortcut: caché en memoria de 60 s por proceso; al rotar claves puede tardar hasta 1 minuto en verse. Subir a invalidación explícita en Fase 3.
const KEY_TTL_MS = 60_000;
const keyCache = new Map<string, { at: number; keys: Map<number, Uint8Array> }>();

async function publicKeys(db: Db, organizerId: string): Promise<Map<number, Uint8Array>> {
  const hit = keyCache.get(organizerId);
  if (hit && Date.now() - hit.at < KEY_TTL_MS) return hit.keys;
  const rows = await withTenant(db, organizerId, (tx) =>
    tx.select({ keyId: signingKey.keyId, publicKey: signingKey.publicKey }).from(signingKey),
  );
  const keys = new Map(rows.map((r) => [r.keyId, r.publicKey]));
  keyCache.set(organizerId, { at: Date.now(), keys });
  return keys;
}

/** Verifica la firma del QR y, si es auténtico, valida el ingreso. Un QR falso también queda registrado. */
export async function scanQr(db: Db, i: ScanInput): Promise<CheckInResult> {
  const verified = await verifyTicket(i.qr, await publicKeys(db, i.organizerId));
  if (verified.ok) {
    return checkIn(db, {
      organizerId: i.organizerId,
      scanId: i.scanId,
      ticketId: verified.claims.ticketId,
      revision: verified.claims.revision,
      sessionId: i.sessionId,
      checkpointId: i.checkpointId,
      deviceId: i.deviceId,
      operatorId: i.operatorId,
      occurredAt: i.occurredAt,
      offline: i.offline,
    });
  }

  await withTenant(db, i.organizerId, async (tx) => {
    const [cp] = await tx.select({ id: checkpoint.id }).from(checkpoint).where(eq(checkpoint.id, i.checkpointId));
    if (!cp) throw new DomainError('INVALID_REQUEST', 'Punto de control inexistente');
    const prior = await tx.query.scanAttempt.findFirst({ where: eq(scanAttempt.id, i.scanId) });
    if (prior) return;
    await tx.insert(scanAttempt).values({
      id: i.scanId,
      organizerId: i.organizerId,
      checkpointId: i.checkpointId,
      deviceId: i.deviceId,
      operatorId: i.operatorId,
      result: 'rejected',
      reason: `invalid_qr:${verified.reason}`,
      offline: i.offline,
      occurredAt: i.occurredAt,
    });
  });
  return { result: 'rejected', reason: 'invalid_qr' };
}

/** Motivos de rechazo que un celular puede informar. Cualquier otro se registra como genérico. */
const DEVICE_REASONS = new Set(['already_used', 'void', 'replaced', 'wrong_sector', 'wrong_session', 'unknown_ticket']);

export interface DeviceRejectionInput {
  organizerId: string;
  scanId: string;
  qr: string;
  checkpointId: string;
  deviceId?: string;
  operatorId?: string;
  occurredAt: Date;
  reason?: string;
}

/**
 * El celular rechazó este escaneo sin conexión: no dejó pasar a nadie, así que aquí solo se REGISTRA el intento.
 * No toca el control de ingresos (si lo hiciera, reescanear una entrada ya usada se vería como un ingreso doble).
 */
export async function recordDeviceRejection(db: Db, i: DeviceRejectionInput): Promise<CheckInResult> {
  const verified = await verifyTicket(i.qr, await publicKeys(db, i.organizerId));
  const reason = verified.ok
    ? DEVICE_REASONS.has(i.reason ?? '')
      ? (i.reason as string)
      : 'rejected_by_device'
    : `invalid_qr:${verified.reason}`;
  await withTenant(db, i.organizerId, async (tx) => {
    const [cp] = await tx.select({ id: checkpoint.id }).from(checkpoint).where(eq(checkpoint.id, i.checkpointId));
    if (!cp) throw new DomainError('INVALID_REQUEST', 'Punto de control inexistente');
    const prior = await tx.query.scanAttempt.findFirst({ where: eq(scanAttempt.id, i.scanId) });
    if (prior) return;
    await tx.insert(scanAttempt).values({
      id: i.scanId,
      organizerId: i.organizerId,
      ticketId: verified.ok ? verified.claims.ticketId : null,
      checkpointId: i.checkpointId,
      deviceId: i.deviceId,
      operatorId: i.operatorId,
      result: 'rejected',
      reason,
      offline: true,
      occurredAt: i.occurredAt,
    });
  });
  return { result: 'rejected', reason: verified.ok ? (reason as RejectReason) : 'invalid_qr' };
}

export interface ManualScanInput {
  organizerId: string;
  scanId: string;
  ticketId: string;
  sessionId: string;
  checkpointId: string;
  deviceId?: string;
  operatorId?: string;
}

/**
 * Ingreso sin QR (pantalla rota, papel mojado): el operario encontró la entrada por nombre o documento y verificó
 * la identidad en persona. Aplica las mismas reglas que un escaneo, y queda marcado como manual.
 */
export async function manualCheckIn(db: Db, i: ManualScanInput): Promise<CheckInResult> {
  const [t] = await withTenant(db, i.organizerId, (tx) =>
    tx.select({ revision: ticket.revision }).from(ticket).where(eq(ticket.id, i.ticketId)),
  );
  return checkIn(db, { ...i, revision: t?.revision ?? 0, occurredAt: new Date(), offline: false, manual: true });
}

// El documento se mira en el momento: pasado este margen ya no se puede liberar una entrada desde la puerta.
const MISMATCH_WINDOW_MS = 5 * 60_000;

export interface MismatchInput {
  organizerId: string;
  id: string;
  /** El escaneo que dejó ingresar. */
  scanId: string;
  sessionId: string;
  deviceId?: string;
  operatorId?: string;
  occurredAt: Date;
}

/**
 * El documento no era de la persona: no ingresó. La entrada vuelve a quedar sin usar y queda registrado quién lo marcó.
 * El registro del ingreso original (entry y scan_attempt) se conserva como historia.
 */
export function documentMismatch(db: Db, i: MismatchInput): Promise<{ released: boolean }> {
  return withTenant(db, i.organizerId, async (tx) => {
    const original = await tx.query.scanAttempt.findFirst({ where: eq(scanAttempt.id, i.scanId) });
    if (!original?.ticketId || !original.checkpointId) throw new DomainError('NOT_FOUND', 'Ese ingreso no está registrado');
    // Solo quien dejó pasar, y en el momento: si no, serviría para volver a usar la entrada de alguien que ya está adentro.
    if (original.operatorId !== (i.operatorId ?? null)) throw new DomainError('FORBIDDEN', 'Ese ingreso lo registró otra persona');
    if (i.occurredAt.getTime() - original.occurredAt.getTime() > MISMATCH_WINDOW_MS)
      throw new DomainError('INVALID_REQUEST', 'Pasó demasiado tiempo desde ese ingreso');

    const prior = await tx.query.scanAttempt.findFirst({ where: eq(scanAttempt.id, i.id) });
    if (prior) return { released: false };
    const released = await tx
      .delete(presence)
      .where(and(eq(presence.entryId, i.scanId), eq(presence.sessionId, i.sessionId)))
      .returning({ ticketId: presence.ticketId });
    await tx.insert(scanAttempt).values({
      id: i.id,
      organizerId: i.organizerId,
      ticketId: original.ticketId,
      checkpointId: original.checkpointId,
      deviceId: i.deviceId,
      operatorId: i.operatorId,
      result: 'rejected',
      reason: 'document_mismatch',
      offline: false,
      occurredAt: i.occurredAt,
    });
    return { released: released.length > 0 };
  });
}
