import { normalizeDocument } from '@acceso/contracts';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, type Tx, withTenant } from '../../db/client';
import { cashShift, checkpoint, event, eventSession, order, presence, rate, refund, sector, ticket } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';
import { checkIdentities } from '../sales/sell';

const MAX_REVISION = 255;

/** Bloquea la entrada y verifica que se pueda modificar: vigente y que nadie haya entrado con ella. */
async function lockEditable(tx: Tx, ticketId: string) {
  // El candado exclusivo espera a los escaneos en curso (que toman candado compartido) y bloquea los nuevos.
  const [t] = await tx.select().from(ticket).where(eq(ticket.id, ticketId)).for('update');
  if (!t) throw new DomainError('NOT_FOUND', 'La entrada no existe');
  if (t.status === 'void') throw new DomainError('TICKET_VOID', 'La entrada ya está anulada');
  const [entered] = await tx.select({ at: presence.enteredAt }).from(presence).where(eq(presence.ticketId, ticketId)).limit(1);
  if (entered) throw new DomainError('TICKET_ALREADY_USED', 'La entrada ya ingresó; no se puede modificar');
  return t;
}

const needReason = (reason: string) => {
  if (reason.trim().length < 3) throw new DomainError('INVALID_REQUEST', 'Indique el motivo');
  return reason.trim();
};

export interface VoidInput {
  organizerId: string;
  actorId: string;
  ticketId: string;
  reason: string;
  /** Si se indica, además de anular se devuelve el dinero. En efectivo sale de la caja del que anula. */
  refund?: { method: 'cash' | 'pos' | 'transfer'; reference?: string };
}

/** Anula una entrada: libera el cupo, y opcionalmente devuelve el dinero. Todo o nada. */
export async function voidTicket(db: Db, i: VoidInput): Promise<{ ticketId: string; refunded: number }> {
  const reason = needReason(i.reason);
  return withTenant(db, i.organizerId, async (tx) => {
    const t = await lockEditable(tx, i.ticketId);
    // Separación de funciones: quien cobró no anula (es la vía clásica para quedarse con el efectivo).
    const [sold] = await tx.select({ sellerId: order.sellerId }).from(order).where(eq(order.id, t.orderId));
    if (sold?.sellerId === i.actorId)
      throw new DomainError('FORBIDDEN', 'No puede anular una venta que usted mismo hizo. Pídalo a otro supervisor o administrador.');
    await tx.update(ticket).set({ status: 'void', voidReason: reason, updatedAt: new Date() }).where(eq(ticket.id, t.id));
    await tx
      .update(rate)
      .set({ sold: sql`${rate.sold} - 1` })
      .where(eq(rate.id, t.rateId));

    let refunded = 0;
    if (i.refund) {
      const [shift] = await tx
        .select({ id: cashShift.id })
        .from(cashShift)
        .where(and(eq(cashShift.userId, i.actorId), sql`${cashShift.closedAt} is null`))
        .for('share');
      if (!shift && i.refund.method === 'cash') throw new DomainError('NO_OPEN_SHIFT', 'Abra su turno de caja para devolver en efectivo');
      refunded = t.price;
      await tx.insert(refund).values({
        id: uuidv7(),
        organizerId: i.organizerId,
        orderId: t.orderId,
        ticketId: t.id,
        amount: refunded,
        method: i.refund.method,
        reference: i.refund.reference,
        cashShiftId: shift?.id,
        reason,
        createdBy: i.actorId,
      });
    }

    // Si ya no queda ninguna entrada vigente, la orden entera queda anulada.
    const left = await tx
      .select({ id: ticket.id })
      .from(ticket)
      .where(and(eq(ticket.orderId, t.orderId), eq(ticket.status, 'issued')))
      .limit(1);
    if (left.length === 0) await tx.update(order).set({ status: 'voided' }).where(eq(order.id, t.orderId));

    await record(tx, {
      organizerId: i.organizerId,
      actorId: i.actorId,
      action: 'ticket.voided',
      entity: 'ticket',
      entityId: t.id,
      before: { status: 'issued' },
      after: { status: 'void', reason, refunded },
    });
    return { ticketId: t.id, refunded };
  });
}

/**
 * Reimpresión por pérdida: sube la revisión, así el QR perdido deja de valer en todas las puertas.
 * Quien atiende debe comprobar el documento del titular en persona y escribirlo aquí.
 */
export async function reissueTicket(
  db: Db,
  i: { organizerId: string; actorId: string; ticketId: string; holderDocument: string; reason: string; allowAnonymous?: boolean },
) {
  const reason = needReason(i.reason);
  return withTenant(db, i.organizerId, async (tx) => {
    const t = await lockEditable(tx, i.ticketId);
    // Sin titular no hay documento que comprobar y cualquiera podría pedirla: solo quien además puede anular.
    if (!t.holderDocument.trim()) {
      if (!i.allowAnonymous) throw new DomainError('FORBIDDEN', 'La entrada no tiene titular: la reimprime un supervisor');
    } else if (normalizeDocument(t.holderDocument) !== normalizeDocument(i.holderDocument))
      throw new DomainError('FORBIDDEN', 'El documento no coincide con el titular de la entrada');
    const revision = await bumpRevision(tx, t.id, t.revision, {});
    await record(tx, {
      organizerId: i.organizerId,
      actorId: i.actorId,
      action: 'ticket.reissued',
      entity: 'ticket',
      entityId: t.id,
      before: { revision: t.revision },
      after: { revision, reason },
    });
    return { ticketId: t.id, revision };
  });
}

/** Cambio de nombre oficial: el QR anterior se invalida y el titular nuevo recibe uno nuevo. */
export async function renameTicket(
  db: Db,
  i: {
    organizerId: string;
    actorId: string;
    ticketId: string;
    holder: { name: string; document: string };
    reason: string;
    identityConfirmed?: boolean;
  },
) {
  const reason = needReason(i.reason);
  const name = i.holder.name.trim();
  const document = i.holder.document.trim();
  return withTenant(db, i.organizerId, async (tx) => {
    const t = await lockEditable(tx, i.ticketId);
    const [ev] = await tx.select({ n: event.requireHolderName, d: event.requireHolderDocument }).from(event).where(eq(event.id, t.eventId));
    if ((ev?.n ?? true) && !name) throw new DomainError('INVALID_REQUEST', 'Falta el nombre del nuevo titular');
    if ((ev?.d ?? true) && !document) throw new DomainError('INVALID_REQUEST', 'Falta el documento del nuevo titular');
    await checkIdentities(tx, {
      organizerId: i.organizerId,
      actorId: i.actorId,
      eventId: t.eventId,
      people: [{ name, document }],
      confirmed: i.identityConfirmed,
      excludeTicketId: t.id,
    });
    const revision = await bumpRevision(tx, t.id, t.revision, { holderName: name, holderDocument: document });
    await record(tx, {
      organizerId: i.organizerId,
      actorId: i.actorId,
      action: 'ticket.renamed',
      entity: 'ticket',
      entityId: t.id,
      before: { holder: { name: t.holderName, document: t.holderDocument }, revision: t.revision },
      after: { holder: { name, document }, revision, reason },
    });
    return { ticketId: t.id, revision };
  });
}

async function bumpRevision(tx: Tx, ticketId: string, current: number, changes: { holderName?: string; holderDocument?: string }) {
  if (current >= MAX_REVISION) throw new DomainError('INVALID_REQUEST', 'Se alcanzó el máximo de reimpresiones; consulte a un supervisor');
  const revision = current + 1;
  await tx
    .update(ticket)
    .set({ ...changes, revision, updatedAt: new Date() })
    .where(eq(ticket.id, ticketId));
  return revision;
}

export interface TicketHit {
  ticketId: string;
  orderId: string;
  holderName: string;
  holderDocument: string;
  sectorName: string;
  status: string;
  revision: number;
  /** Fecha del ingreso, si ya entró, y por qué puerta. */
  enteredAt: Date | null;
  enteredGate: string | null;
  eventName: string;
  /** Si el evento exige anotar nombre y documento del titular. */
  requireHolderName: boolean;
  requireHolderDocument: boolean;
  /** Primera fecha del evento: distingue dos entradas de la misma persona. */
  startsAt: Date | null;
  /** Número impreso, solo en entradas de papel. */
  paperNumber: number | null;
  /** Lo que se devuelve si se anula. */
  price: number;
}

/** El "N.º" que se muestra e imprime: los últimos 8 caracteres del identificador. */
const SHORT = /^[0-9a-f]{8}$/i;
const ACCENTS = ['áàäâéèëêíìïîóòöôúùüû', 'aaaaeeeeiiiioooouuuu'] as const;
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?<=[aeiou])[\u0300-\u036f]/g, '')
    .normalize('NFC');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El número impreso en una entrada de papel. */
const PAPER = /^\d{1,6}$/;

/** Búsqueda para soporte: por documento exacto, número de entrada (digital o de papel) u orden, o parte del nombre. */
export async function searchTickets(
  db: Db,
  /** `eventIds`: límite de lo que puede ver quien busca. */
  i: { organizerId: string; q: string; eventId?: string; eventIds?: string[] },
): Promise<TicketHit[]> {
  const q = i.q.trim();
  if (q.length < 3 && !PAPER.test(q)) throw new DomainError('INVALID_REQUEST', 'Escriba al menos 3 caracteres');
  const like = `%${plain(q).replace(/[\\%_]/g, '\\$&')}%`;
  return withTenant(db, i.organizerId, async (tx) => {
    const rows = await tx
      .select({
        t: ticket,
        sectorName: sector.name,
        paperNumber: sql<number | null>`(select p.number from tickets.physical_ticket p where p.id = ${ticket.id})`,
        eventName: event.name,
        requireHolderName: event.requireHolderName,
        requireHolderDocument: event.requireHolderDocument,
        startsAt: sql<Date | null>`(select min(${eventSession.startsAt}) from ${eventSession} where ${eventSession.eventId} = ${event.id})`,
        enteredAt: sql<Date | null>`min(${presence.enteredAt})`,
        enteredGate: sql<string | null>`(array_agg(${checkpoint.name} order by ${presence.enteredAt}))[1]`,
      })
      .from(ticket)
      .innerJoin(sector, eq(sector.id, ticket.sectorId))
      .innerJoin(event, eq(event.id, ticket.eventId))
      .leftJoin(presence, eq(presence.ticketId, ticket.id))
      .leftJoin(checkpoint, eq(checkpoint.id, presence.checkpointId))
      .where(
        and(
          i.eventId ? eq(ticket.eventId, i.eventId) : undefined,
          i.eventIds ? inArray(ticket.eventId, i.eventIds) : undefined,
          or(
            eq(ticket.holderDocument, normalizeDocument(q)),
            PAPER.test(q) ? sql`${ticket.id} in (select p.id from tickets.physical_ticket p where p.number = ${Number(q)})` : undefined,
            // Sin tildes en los dos lados: "benitez" encuentra "Benítez".
            // Con una o dos cifras solo se busca el número: por nombre traería cualquier cosa.
            q.length >= 3 ? sql`translate(lower(${ticket.holderName}), ${ACCENTS[0]}, ${ACCENTS[1]}) like ${like}` : undefined,
            SHORT.test(q)
              ? or(sql`right(${ticket.id}::text, 8) = ${q.toLowerCase()}`, sql`right(${ticket.orderId}::text, 8) = ${q.toLowerCase()}`)
              : undefined,
            UUID.test(q) ? or(eq(ticket.id, q), eq(ticket.orderId, q)) : undefined,
          ),
        ),
      )
      .groupBy(ticket.id, sector.name, event.id)
      // Lo vendido hace poco es lo que se suele reclamar.
      .orderBy(desc(ticket.createdAt))
      .limit(50);
    return rows.map(
      ({ t, paperNumber, sectorName, eventName, requireHolderName, requireHolderDocument, startsAt, enteredAt, enteredGate }) => ({
        ticketId: t.id,
        orderId: t.orderId,
        holderName: t.holderName,
        holderDocument: t.holderDocument,
        sectorName,
        paperNumber,
        status: t.status,
        revision: t.revision,
        enteredAt: enteredAt ? new Date(enteredAt) : null,
        enteredGate,
        eventName,
        requireHolderName,
        requireHolderDocument,
        startsAt: startsAt ? new Date(startsAt) : null,
        price: t.price,
      }),
    );
  });
}
