import { and, eq, sql } from 'drizzle-orm';
import { type Db, type Tx, withTenant } from '../../db/client';
import {
  checkpoint,
  checkpointSector,
  entry,
  eventSector,
  eventSession,
  physicalTicket,
  presence,
  scanAttempt,
  sector,
  ticket,
} from '../../db/schema';
import { DomainError } from '../../errors';

export interface CheckInInput {
  organizerId: string;
  /** Lo genera el celular (UUID v7) por cada escaneo. Reenviar el mismo id no duplica nada. */
  scanId: string;
  /** Salen del QR ya verificado (firma válida) por ticket-crypto. */
  ticketId: string;
  revision: number;
  sessionId: string;
  checkpointId: string;
  deviceId?: string;
  operatorId?: string;
  /** Hora del celular. Solo informativa. */
  occurredAt: Date;
  /** Se escaneó sin conexión y se está sincronizando ahora. */
  offline: boolean;
  /** Ingreso autorizado a mano (QR dañado): queda marcado para auditoría. */
  manual?: boolean;
}

export type RejectReason =
  | 'invalid_qr'
  | 'unknown_ticket'
  | 'not_sold'
  | 'void'
  | 'replaced'
  | 'wrong_session'
  | 'wrong_sector'
  | 'already_used';

export type CheckInResult =
  /** `verifyDocument`: últimos 3 dígitos que el operario debe comprobar con el documento en mano (si el sector lo exige). */
  | { result: 'accepted'; holder: string; sector: string; verifyDocument?: string }
  /** Para la pantalla roja o ámbar. `first` solo viene en already_used y en conflict. */
  | { result: 'rejected'; reason: RejectReason; holder?: string; first?: FirstEntry }
  /** Escaneo sin conexión que choca con un ingreso anterior: se acepta en la puerta, se marca en el panel. */
  | { result: 'conflict'; holder: string; first: FirstEntry };

export interface FirstEntry {
  at: Date;
  checkpointId: string;
}

export function checkIn(db: Db, input: CheckInInput): Promise<CheckInResult> {
  return withTenant(db, input.organizerId, async (tx) => {
    // Reenvío del mismo escaneo (reintento de red): se responde igual que la primera vez.
    const prior = await tx.query.scanAttempt.findFirst({ where: eq(scanAttempt.id, input.scanId) });
    if (prior) return replayResult(tx, prior.result, prior.reason, input);

    const outcome = await decide(tx, input);
    await tx.insert(scanAttempt).values({
      id: input.scanId,
      organizerId: input.organizerId,
      ticketId: input.ticketId,
      checkpointId: input.checkpointId,
      deviceId: input.deviceId,
      operatorId: input.operatorId,
      result: outcome.result,
      reason: outcome.result === 'rejected' ? outcome.reason : input.manual ? 'manual' : null,
      offline: input.offline,
      occurredAt: input.occurredAt,
    });
    return outcome;
  });
}

async function decide(tx: Tx, i: CheckInInput): Promise<CheckInResult> {
  const reject = (reason: RejectReason, holder?: string): CheckInResult => ({ result: 'rejected', reason, holder });

  const [cp] = await tx.select().from(checkpoint).where(eq(checkpoint.id, i.checkpointId));
  if (!cp) throw new DomainError('INVALID_REQUEST', 'Punto de control inexistente');
  if (cp.kind !== 'gate') throw new DomainError('NOT_SUPPORTED', 'El control de zonas llega en la Fase 2');

  // Candado compartido: una anulación en curso espera a este escaneo (y viceversa), así no queda anulada y adentro.
  await tx.execute(sql`select 1 from tickets.ticket where id = ${i.ticketId} for share`);
  const [t] = await tx
    .select({ t: ticket, sectorName: sector.name })
    .from(ticket)
    .innerJoin(sector, eq(sector.id, ticket.sectorId))
    .where(eq(ticket.id, i.ticketId));
  if (!t) {
    // Una entrada física impresa pero aún no vendida no es una entrada válida: se explica, no se trata como inexistente.
    const [phys] = await tx.select({ status: physicalTicket.status }).from(physicalTicket).where(eq(physicalTicket.id, i.ticketId));
    if (!phys) return reject('unknown_ticket');
    if (phys.status === 'void') return reject('void');
    return reject(phys.status === 'sold' ? 'unknown_ticket' : 'not_sold');
  }
  // Una venta física puede no tener nombre del titular: se muestra algo claro en la puerta.
  const holder = t.t.holderName || 'Sin titular registrado';

  if (t.t.status === 'void') return reject('void', holder);
  if (t.t.revision !== i.revision) return reject('replaced', holder);

  const [session] = await tx
    .select()
    .from(eventSession)
    .where(and(eq(eventSession.id, i.sessionId), eq(eventSession.eventId, t.t.eventId)));
  if (!session || (t.t.sessionMask & (1 << session.idx)) === 0) return reject('wrong_session', holder);

  const [accepts] = await tx
    .select({ sectorId: checkpointSector.sectorId })
    .from(checkpointSector)
    .where(and(eq(checkpointSector.checkpointId, i.checkpointId), eq(checkpointSector.sectorId, t.t.sectorId)));
  if (!accepts) return reject('wrong_sector', holder);

  // El cerrojo: la clave primaria (ticket, sesión). Insertar la fila ES entrar.
  // Si dos puertas lo intentan a la vez, PostgreSQL deja pasar a una sola.
  const [won] = await tx
    .insert(presence)
    .values({
      organizerId: i.organizerId,
      ticketId: i.ticketId,
      sessionId: i.sessionId,
      entryId: i.scanId,
      checkpointId: i.checkpointId,
      enteredAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ ticketId: presence.ticketId });

  // Un ingreso real quedó en la puerta (online aceptado, u offline que chocó): se registra.
  // Un doble uso rechazado en línea no es un ingreso: solo queda en scan_attempt.
  if (won || i.offline) {
    await tx
      .insert(entry)
      .values({
        id: i.scanId,
        organizerId: i.organizerId,
        ticketId: i.ticketId,
        sessionId: i.sessionId,
        checkpointId: i.checkpointId,
        deviceId: i.deviceId,
        operatorId: i.operatorId,
        outcome: won ? 'accepted' : 'conflict',
        offline: i.offline,
        occurredAt: i.occurredAt,
      })
      .onConflictDoNothing();
  }

  if (won) return { result: 'accepted', holder, sector: t.sectorName, ...(await documentCheck(tx, t.t)) };

  const [first] = await tx
    .select()
    .from(presence)
    .where(and(eq(presence.ticketId, i.ticketId), eq(presence.sessionId, i.sessionId)));
  const firstEntry: FirstEntry = { at: first!.enteredAt, checkpointId: first!.checkpointId };
  return i.offline
    ? { result: 'conflict', holder, first: firstEntry }
    : { result: 'rejected', reason: 'already_used', holder, first: firstEntry };
}

/** Si el evento exige documento en este sector, devuelve los últimos 3 dígitos para que el operario los compruebe. */
async function documentCheck(tx: Tx, t: { eventId: string; sectorId: string; holderDocument: string }) {
  const [policy] = await tx
    .select({ required: eventSector.requireDocument })
    .from(eventSector)
    .where(and(eq(eventSector.eventId, t.eventId), eq(eventSector.sectorId, t.sectorId)));
  return policy?.required ? { verifyDocument: t.holderDocument.slice(-3) } : {};
}

async function replayResult(tx: Tx, result: string, reason: string | null, i: CheckInInput): Promise<CheckInResult> {
  const [t] = await tx.select().from(ticket).where(eq(ticket.id, i.ticketId));
  const [sec] = t ? await tx.select().from(sector).where(eq(sector.id, t.sectorId)) : [];
  const holder = t?.holderName;
  if (result === 'accepted')
    return { result: 'accepted', holder: holder ?? '', sector: sec?.name ?? '', ...(t ? await documentCheck(tx, t) : {}) };
  const [first] = await tx
    .select()
    .from(presence)
    .where(and(eq(presence.ticketId, i.ticketId), eq(presence.sessionId, i.sessionId)));
  const firstEntry = first ? { at: first.enteredAt, checkpointId: first.checkpointId } : undefined;
  if (result === 'conflict' && firstEntry) return { result: 'conflict', holder: holder ?? '', first: firstEntry };
  return { result: 'rejected', reason: (reason ?? 'unknown_ticket') as RejectReason, holder, first: firstEntry };
}
