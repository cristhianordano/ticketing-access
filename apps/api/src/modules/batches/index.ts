import { signTicket } from '@acceso/ticket-crypto';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, type Tx, withTenant } from '../../db/client';
import { event, physicalTicket, rate, sector, signingKey, ticketBatch } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';
import { sendRaw } from '../printing/printer';
import { buildNumberedLabelZpl, type LabelOptions } from '../printing/zpl';
import type { KeyStore } from '../tickets/keys';

export interface PrinterConfig extends LabelOptions {
  host?: string;
  port: number;
}

interface Ctx {
  organizerId: string;
  actorId: string;
}

/** Etiquetas por trabajo de impresión: un lote grande se envía en partes. */
const LABELS_PER_JOB = 200;

/**
 * Registra un lote de entradas físicas numeradas: crea las N entradas disponibles y suma su cupo a la tarifa.
 * El lote es el stock: no se vende nada que no esté registrado en un lote.
 */
export async function createBatch(
  db: Db,
  keys: KeyStore,
  printer: PrinterConfig,
  c: Ctx,
  i: { id?: string; rateId: string; quantity: number; startNumber?: number; print: boolean },
): Promise<{
  batchId: string;
  quantity: number;
  firstNumber: number;
  lastNumber: number;
  printed: boolean;
  printError?: string;
  /** El lote ya existía (reintento): no se creó ni se imprimió de nuevo. */
  replayed?: boolean;
}> {
  if (!Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 1000) {
    throw new DomainError('INVALID_REQUEST', 'Un lote tiene entre 1 y 1000 entradas');
  }

  const created = await withTenant(db, c.organizerId, async (tx) => {
    const [r] = await tx.select().from(rate).where(eq(rate.id, i.rateId)).for('update');
    if (!r) throw new DomainError('NOT_FOUND', 'La tarifa no existe');
    // El candado de la tarifa ya ordena dos envíos simultáneos: el segundo encuentra el lote hecho.
    if (i.id) {
      const [done] = await tx.select().from(ticketBatch).where(eq(ticketBatch.id, i.id));
      if (done) return { batchId: done.id, firstNumber: done.firstNumber, quantity: done.quantity, replayed: true };
    }
    if (r.sold > 0 && !r.physical) {
      throw new DomainError('INVALID_REQUEST', 'Esta tarifa ya se vende como entrada digital; no admite lotes físicos');
    }
    const [ev] = await tx.select().from(event).where(eq(event.id, r.eventId));
    if (!ev || ev.status === 'closed') throw new DomainError('EVENT_NOT_ON_SALE', 'El evento está cerrado');

    // La suma de cupos del sector no puede superar su capacidad, igual que en la administración.
    const [s] = await tx.select().from(sector).where(eq(sector.id, r.sectorId));
    const totals = await tx.execute<{ total: number }>(
      sql`select coalesce(sum(quota), 0)::int as total from catalog.rate where event_id = ${r.eventId} and sector_id = ${r.sectorId}`,
    );
    const assigned = Number(totals.rows[0]?.total ?? 0);
    if (s && assigned + i.quantity > s.capacity) {
      throw new DomainError(
        'CAPACITY_EXCEEDED',
        `El sector ${s.name} tiene capacidad ${s.capacity} y ya hay ${assigned} asignados; no caben ${i.quantity} más`,
      );
    }

    const firstNumber = await nextNumber(tx, r.eventId, i.startNumber, i.quantity);
    const [key] = await tx
      .select({ keyId: signingKey.keyId })
      .from(signingKey)
      .where(eq(signingKey.active, true))
      .orderBy(asc(signingKey.keyId))
      .limit(1);
    if (!key) throw new DomainError('NO_SIGNING_KEY', 'El organizador no tiene clave de firma activa');

    const batchId = i.id ?? uuidv7();
    await tx.insert(ticketBatch).values({
      id: batchId,
      organizerId: c.organizerId,
      eventId: r.eventId,
      rateId: r.id,
      quantity: i.quantity,
      firstNumber,
      createdBy: c.actorId,
    });
    // Tarifa que pasa a ser física (sin ventas): su cupo inicial deja de valer y el lote lo reemplaza.
    // Después, cada lote suma su cantidad al cupo.
    await tx
      .update(rate)
      .set({ quota: r.physical ? sql`${rate.quota} + ${i.quantity}` : i.quantity, physical: true })
      .where(eq(rate.id, r.id));
    await tx.insert(physicalTicket).values(
      Array.from({ length: i.quantity }, (_, k) => ({
        id: uuidv7(),
        organizerId: c.organizerId,
        batchId,
        eventId: r.eventId,
        rateId: r.id,
        sectorId: r.sectorId,
        number: firstNumber + k,
        price: r.price,
        sessionMask: r.sessionMask,
        keyId: key.keyId,
      })),
    );
    await record(tx, {
      organizerId: c.organizerId,
      actorId: c.actorId,
      action: 'batch.created',
      entity: 'batch',
      entityId: batchId,
      after: { quantity: i.quantity, firstNumber },
    });
    return { batchId, firstNumber, quantity: i.quantity, replayed: false };
  });

  let printed = false;
  let printError: string | undefined;
  if (i.print && !created.replayed) {
    try {
      await printBatch(db, keys, printer, c, created.batchId);
      printed = true;
    } catch (err) {
      // El lote queda registrado y disponible: sus etiquetas se pueden reimprimir sin perder nada.
      printError = err instanceof Error ? err.message : 'No se pudo imprimir';
    }
  }
  return {
    batchId: created.batchId,
    quantity: created.quantity,
    firstNumber: created.firstNumber,
    lastNumber: created.firstNumber + created.quantity - 1,
    printed,
    ...(created.replayed ? { replayed: true } : {}),
    ...(printError ? { printError } : {}),
  };
}

/** Primer número del lote: el indicado, o el siguiente libre del evento. Nunca repite un número. */
async function nextNumber(tx: Tx, eventId: string, requested: number | undefined, quantity: number): Promise<number> {
  const [top] = await tx
    .select({ top: max(physicalTicket.number) })
    .from(physicalTicket)
    .where(eq(physicalTicket.eventId, eventId));
  const first = requested ?? (top?.top ?? 0) + 1;
  if (!Number.isInteger(first) || first < 1) throw new DomainError('INVALID_REQUEST', 'El primer número debe ser un entero positivo');
  const [clash] = await tx
    .select({ number: physicalTicket.number })
    .from(physicalTicket)
    .where(and(eq(physicalTicket.eventId, eventId), sql`${physicalTicket.number} between ${first} and ${first + quantity - 1}`))
    .limit(1);
  if (clash) throw new DomainError('DUPLICATE', `Ya existe la entrada número ${clash.number} en este evento`);
  return first;
}

/**
 * Imprime o reimprime las etiquetas disponibles de un lote, en trabajos de hasta 200 etiquetas.
 * La fecha de impresión se marca solo cuando la impresora aceptó cada trabajo.
 */
export async function printBatch(db: Db, keys: KeyStore, printer: PrinterConfig, c: Ctx, batchId: string): Promise<{ printed: number }> {
  if (!printer.host) throw new DomainError('PRINTER_NOT_CONFIGURED', 'La impresora no está configurada. Avise al administrador.');

  const labels = await withTenant(db, c.organizerId, async (tx) => {
    const [b] = await tx.select({ id: ticketBatch.id }).from(ticketBatch).where(eq(ticketBatch.id, batchId));
    if (!b) throw new DomainError('NOT_FOUND', 'El lote no existe');
    return tx
      .select({ p: physicalTicket, eventName: event.name, sectorName: sector.name })
      .from(physicalTicket)
      .innerJoin(event, eq(event.id, physicalTicket.eventId))
      .innerJoin(sector, eq(sector.id, physicalTicket.sectorId))
      .where(and(eq(physicalTicket.batchId, batchId), eq(physicalTicket.status, 'available')))
      .orderBy(asc(physicalTicket.number));
  });
  if (labels.length === 0) return { printed: 0 };

  const zpl: string[] = [];
  for (const { p, eventName, sectorName } of labels) {
    const secretKey = keys.secretKey(c.organizerId, p.keyId);
    if (!secretKey) throw new DomainError('NO_SIGNING_KEY', 'No hay clave de firma disponible para imprimir');
    const qr = await signTicket(
      { ticketId: p.id, eventId: p.eventId, sectorId: p.sectorId, sessionMask: p.sessionMask, revision: 0, keyId: p.keyId },
      secretKey,
    );
    zpl.push(buildNumberedLabelZpl({ eventName, sectorName, number: p.number, price: Number(p.price), qr }, printer));
  }

  for (let off = 0; off < zpl.length; off += LABELS_PER_JOB) {
    try {
      await sendRaw({ host: printer.host, port: printer.port }, zpl.slice(off, off + LABELS_PER_JOB).join(''));
    } catch (err) {
      throw new DomainError('PRINTER_UNAVAILABLE', err instanceof Error ? err.message : 'No se pudo imprimir');
    }
  }

  const ids = labels.map((l) => l.p.id);
  await withTenant(db, c.organizerId, async (tx) => {
    await tx.update(physicalTicket).set({ printedAt: sql`now()` }).where(inArray(physicalTicket.id, ids));
    await record(tx, {
      organizerId: c.organizerId,
      actorId: c.actorId,
      action: 'batch.printed',
      entity: 'batch',
      entityId: batchId,
      after: { labels: ids.length },
    });
  });
  return { printed: ids.length };
}

/** Stock por tarifa de un evento: lo emitido en lotes, lo vendido y lo que queda por vender. */
export function stock(db: Db, organizerId: string, eventId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const rows = await tx.execute<{
      rate_id: string;
      sector: string;
      stage: string;
      quota: number;
      sold: number;
      available: number;
      batches: number;
    }>(sql`
      select r.id as rate_id, s.name as sector, r.stage, r.quota, r.sold,
             (select count(*)::int from tickets.physical_ticket p where p.rate_id = r.id and p.status = 'available') as available,
             (select count(*)::int from tickets.batch b where b.rate_id = r.id) as batches
      from catalog.rate r join catalog.sector s on s.id = r.sector_id
      where r.event_id = ${eventId} and r.physical
      order by s.name, r.stage`);
    return rows.rows.map((r) => ({
      rateId: r.rate_id,
      sector: r.sector,
      stage: r.stage,
      emitted: Number(r.quota),
      sold: Number(r.sold),
      available: Number(r.available),
      batches: Number(r.batches),
    }));
  });
}

/** Lotes creados en el evento, del más nuevo al más viejo, con lo que todavía se puede reimprimir. */
export function listBatches(db: Db, organizerId: string, eventId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const { rows } = await tx.execute<{
      id: string;
      sector: string;
      stage: string;
      first_number: number;
      quantity: number;
      available: number;
    }>(sql`
      select b.id, s.name as sector, r.stage, b.first_number, b.quantity,
        (select count(*)::int from tickets.physical_ticket p where p.batch_id = b.id and p.status = 'available') as available
      from tickets.batch b
      join catalog.rate r on r.id = b.rate_id
      join catalog.sector s on s.id = r.sector_id
      where b.event_id = ${eventId} order by b.first_number desc limit 100`);
    return rows.map((b) => ({
      batchId: b.id,
      sector: b.sector,
      stage: b.stage,
      firstNumber: Number(b.first_number),
      lastNumber: Number(b.first_number) + Number(b.quantity) - 1,
      available: Number(b.available),
    }));
  });
}
