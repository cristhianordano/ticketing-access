import { and, eq, inArray, sql } from 'drizzle-orm';
import { type Db, withTenant } from '../../db/client';
import { event, rate, sector } from '../../db/schema';

export interface SaleEvent {
  id: string;
  name: string;
  maxTicketsPerDocument: number;
  requireHolderName: boolean;
  requireHolderDocument: boolean;
  rates: { id: string; sectorName: string; stage: string; price: number; available: number }[];
}

/** Lo que necesita la pantalla de venta: eventos a la venta con sus tarifas vigentes y cupo disponible. */
export function saleCatalog(db: Db, organizerId: string): Promise<SaleEvent[]> {
  return withTenant(db, organizerId, async (tx) => {
    const events = await tx.select().from(event).where(eq(event.status, 'on_sale')).orderBy(event.name, event.id);
    if (events.length === 0) return [];
    const rates = await tx
      .select({ r: rate, sectorName: sector.name })
      .from(rate)
      .innerJoin(sector, eq(sector.id, rate.sectorId))
      .where(
        and(
          inArray(
            rate.eventId,
            events.map((e) => e.id),
          ),
          sql`(${rate.validFrom} is null or ${rate.validFrom} <= now())`,
          sql`(${rate.validUntil} is null or now() < ${rate.validUntil})`,
          sql`${rate.sold} < ${rate.quota}`,
          // Las tarifas físicas se venden desde el puesto del cajero, no desde la venta digital.
          eq(rate.physical, false),
        ),
      )
      // Orden fijo: el cajero toca el bloque de memoria.
      .orderBy(sector.name, rate.price, rate.id);
    return events.map((e) => ({
      id: e.id,
      name: e.name,
      maxTicketsPerDocument: e.maxTicketsPerDocument,
      requireHolderName: e.requireHolderName,
      requireHolderDocument: e.requireHolderDocument,
      rates: rates
        .filter((x) => x.r.eventId === e.id)
        .map((x) => ({ id: x.r.id, sectorName: x.sectorName, stage: x.r.stage, price: x.r.price, available: x.r.quota - x.r.sold })),
    }));
  });
}
