import { signTicket } from '@acceso/ticket-crypto';
import { and, eq } from 'drizzle-orm';
import { type Db, withTenant } from '../../db/client';
import { event, sector, ticket } from '../../db/schema';
import { DomainError } from '../../errors';
import type { KeyStore } from './keys';

export interface PrintableTicket {
  ticketId: string;
  /** Contenido del código QR. */
  qr: string;
  holderName: string;
  holderDocument: string;
  eventName: string;
  sectorName: string;
  revision: number;
}

/** Entradas de una orden, firmadas y listas para imprimir. El QR se firma al pedirlo; no se guarda. */
export async function printableTickets(
  db: Db,
  keys: KeyStore,
  i: { organizerId: string; orderId?: string; ticketId?: string },
): Promise<PrintableTicket[]> {
  const rows = await withTenant(db, i.organizerId, (tx) =>
    tx
      .select({ t: ticket, eventName: event.name, sectorName: sector.name })
      .from(ticket)
      .innerJoin(event, eq(event.id, ticket.eventId))
      .innerJoin(sector, eq(sector.id, ticket.sectorId))
      .where(
        and(
          i.orderId ? eq(ticket.orderId, i.orderId) : undefined,
          i.ticketId ? eq(ticket.id, i.ticketId) : undefined,
          eq(ticket.status, 'issued'),
        ),
      ),
  );
  if (rows.length === 0) throw new DomainError('NOT_FOUND', 'No hay entradas vigentes para imprimir');

  return Promise.all(
    rows.map(async ({ t, eventName, sectorName }) => {
      const secretKey = keys.secretKey(i.organizerId, t.keyId);
      if (!secretKey) throw new DomainError('NO_SIGNING_KEY', 'No hay clave de firma disponible para imprimir');
      const qr = await signTicket(
        { ticketId: t.id, eventId: t.eventId, sectorId: t.sectorId, sessionMask: t.sessionMask, revision: t.revision, keyId: t.keyId },
        secretKey,
      );
      return {
        ticketId: t.id,
        qr,
        holderName: t.holderName,
        holderDocument: t.holderDocument,
        eventName,
        sectorName,
        revision: t.revision,
      };
    }),
  );
}
