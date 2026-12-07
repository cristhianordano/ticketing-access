import { eq } from 'drizzle-orm';
import { type Db, withTenant } from '../../db/client';
import { eventSession, order, rate, ticket, ticketBatch } from '../../db/schema';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLES = { ticket, order, rate, batch: ticketBatch, session: eventSession } as const;

export type Resource = keyof typeof TABLES | 'event';

/**
 * Evento al que pertenece un recurso, para decidir si una asignación por evento alcanza. `null` si el id no es válido o no
 * existe en este organizador: la ruta responde entonces con su propio error.
 */
export async function eventOf(db: Db, organizerId: string, resource: Resource, id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  if (resource === 'event') return id.toLowerCase();
  const table = TABLES[resource];
  const [row] = await withTenant(db, organizerId, (tx) => tx.select({ eventId: table.eventId }).from(table).where(eq(table.id, id)));
  return row?.eventId ?? null;
}
