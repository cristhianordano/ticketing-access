import { and, eq } from 'drizzle-orm';
import { type Db, withTenant } from '../../db/client';
import { order } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';
import type { KeyStore } from '../tickets/keys';
import { printableTickets } from '../tickets/print';
import { sendRaw } from './printer';
import { buildTicketZpl, type LabelOptions } from './zpl';

export interface PrinterConfig extends LabelOptions {
  host?: string;
  port: number;
}

/** Imprime todas las entradas vigentes de una orden en la impresora térmica, en un solo trabajo. */
export async function printOrder(
  db: Db,
  keys: KeyStore,
  config: PrinterConfig,
  i: { organizerId: string; orderId: string; actorId: string },
): Promise<{ printed: number }> {
  if (!config.host) throw new DomainError('PRINTER_NOT_CONFIGURED', 'La impresora no está configurada. Avise al administrador.');

  const [o] = await withTenant(db, i.organizerId, (tx) =>
    tx
      .select({ id: order.id })
      .from(order)
      .where(and(eq(order.id, i.orderId))),
  );
  if (!o) throw new DomainError('NOT_FOUND', 'La orden no existe');

  const tickets = await printableTickets(db, keys, { organizerId: i.organizerId, orderId: i.orderId });
  const job = tickets
    .map((t) =>
      buildTicketZpl(
        {
          eventName: t.eventName,
          sectorName: t.sectorName,
          holderName: t.holderName,
          holderDocument: t.holderDocument,
          shortId: t.ticketId.slice(-8),
          revision: t.revision,
          qr: t.qr,
        },
        config,
      ),
    )
    .join('');

  try {
    await sendRaw({ host: config.host, port: config.port }, job);
  } catch (err) {
    throw new DomainError('PRINTER_UNAVAILABLE', err instanceof Error ? err.message : 'No se pudo imprimir');
  }

  await withTenant(db, i.organizerId, (tx) =>
    record(tx, {
      organizerId: i.organizerId,
      actorId: i.actorId,
      action: 'order.printed',
      entity: 'order',
      entityId: i.orderId,
      after: { tickets: tickets.length },
    }),
  );
  return { printed: tickets.length };
}
