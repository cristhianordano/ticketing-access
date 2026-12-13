import { nameKey } from '@acceso/contracts';
import { and, desc, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, type Tx, withTenant } from '../../db/client';
import { cashShift, event, order, payment, rate, signingKey, ticket } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';

export interface Holder {
  name: string;
  document: string;
}
export interface SaleItem {
  rateId: string;
  /** Una persona por entrada: la cantidad es holders.length. */
  holders: Holder[];
}
export interface SaleInput {
  organizerId: string;
  eventId: string;
  sellerId: string;
  buyer: Holder;
  items: SaleItem[];
  payments: { method: 'cash' | 'pos' | 'transfer' | 'courtesy'; amount: number; reference?: string }[];
  /** Reenviar la misma venta devuelve la misma orden, no una nueva. */
  idempotencyKey: string;
  /** Solo supervisor o administrador pueden emitir cortesías (entradas sin costo). */
  canIssueCourtesy?: boolean;
  /** Un supervisor aceptó que un documento figure con otro nombre. */
  identityConfirmed?: boolean;
}

export interface IssuedTicket {
  id: string;
  eventId: string;
  sectorId: string;
  sessionMask: number;
  revision: number;
  keyId: number;
  holder: Holder;
}
export interface SaleResult {
  orderId: string;
  total: number;
  tickets: IssuedTicket[];
  replayed: boolean;
}

const MAX_TICKETS_PER_ITEM = 50;

export async function sell(db: Db, input: SaleInput): Promise<SaleResult> {
  validate(input);
  return withTenant(db, input.organizerId, (tx) => sellInTx(tx, input));
}

function validate(i: SaleInput): void {
  const bad = (m: string) => new DomainError('INVALID_REQUEST', m);
  if (!i.idempotencyKey.trim()) throw bad('Falta la clave de idempotencia');
  if (i.items.length === 0) throw bad('La venta no tiene entradas');
  if (i.payments.length === 0) throw bad('La venta no tiene pagos');
  for (const item of i.items) {
    if (item.holders.length < 1 || item.holders.length > MAX_TICKETS_PER_ITEM)
      throw bad(`Entre 1 y ${MAX_TICKETS_PER_ITEM} entradas por tarifa`);
  }
  if (i.payments.some((p) => !Number.isSafeInteger(p.amount) || p.amount < 0)) throw bad('Monto de pago inválido');
}

async function sellInTx(tx: Tx, i: SaleInput): Promise<SaleResult> {
  // Dos pedidos con la misma clave se serializan: el segundo ve la orden del primero.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${i.organizerId + ':' + i.idempotencyKey}, 0))`);
  const previous = await tx.query.order.findFirst({ where: eq(order.idempotencyKey, i.idempotencyKey) });
  if (previous) return replay(tx, previous.id, previous.total);

  const [ev] = await tx.select().from(event).where(eq(event.id, i.eventId));
  if (!ev || ev.status !== 'on_sale') throw new DomainError('EVENT_NOT_ON_SALE', 'El evento no está a la venta');

  // El nombre es obligatorio salvo que el administrador lo haya dispensado para este evento.
  const everyone = [i.buyer, ...i.items.flatMap((it) => it.holders)];
  if (ev.requireHolderName && everyone.some((p) => !p.name.trim()))
    throw new DomainError('INVALID_REQUEST', 'Este evento exige el nombre en cada entrada');
  if (ev.requireHolderDocument && everyone.some((p) => !p.document.trim()))
    throw new DomainError('INVALID_REQUEST', 'Este evento exige la cédula en cada entrada');

  const [shift] = await tx
    .select({ id: cashShift.id })
    .from(cashShift)
    .where(and(eq(cashShift.userId, i.sellerId), sql`${cashShift.closedAt} is null`))
    // Candado compartido: un cierre de caja en curso espera a que esta venta termine, y no la deja fuera del arqueo.
    .for('share');
  if (!shift) throw new DomainError('NO_OPEN_SHIFT', 'Abra su turno de caja antes de vender');

  await checkIdentities(tx, {
    organizerId: i.organizerId,
    actorId: i.sellerId,
    eventId: i.eventId,
    people: [i.buyer, ...i.items.flatMap((it) => it.holders)],
    confirmed: i.identityConfirmed,
  });

  // Las entradas salen firmadas con la clave activa: sin clave no se vende algo que luego no se puede imprimir.
  const [key] = await tx
    .select({ keyId: signingKey.keyId })
    .from(signingKey)
    .where(eq(signingKey.active, true))
    .orderBy(desc(signingKey.keyId))
    .limit(1);
  if (!key) throw new DomainError('NO_SIGNING_KEY', 'El organizador no tiene clave de firma activa');

  // Límite por documento. El candado evita que dos ventas simultáneas del mismo documento se pasen del límite.
  const newCount = i.items.reduce((n, it) => n + it.holders.length, 0);
  // Sin documento del comprador (evento que no lo pide) no hay a quién acumular: solo vale el tope de esta venta.
  const hasDocument = !!i.buyer.document.trim();
  if (hasDocument) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${i.eventId + ':' + i.buyer.document}, 0))`);
  const counted = hasDocument
    ? await tx.execute<{ count: number }>(sql`
    select count(*)::int as count from tickets.ticket t
    join sales.orders o on o.id = t.order_id
    where t.event_id = ${i.eventId} and o.buyer_document = ${i.buyer.document} and t.status = 'issued'`)
    : undefined;
  const count = counted?.rows[0]?.count ?? 0;
  if (count + newCount > ev.maxTicketsPerDocument) {
    throw new DomainError('DOCUMENT_LIMIT', `Este documento ya tiene ${count} entradas; el límite es ${ev.maxTicketsPerDocument}`);
  }

  // Cupo: se descuenta con una actualización condicional. Si dos cajas piden el último lugar, solo una lo logra.
  // Las tarifas se recorren en orden fijo para que dos ventas con varias tarifas no se bloqueen entre sí.
  const items = mergeByRate(i.items).sort((a, b) => a.rateId.localeCompare(b.rateId));
  const issued: { rateId: string; sectorId: string; sessionMask: number; price: number; holder: Holder }[] = [];
  for (const item of items) {
    const n = item.holders.length;
    const [taken] = await tx
      .update(rate)
      .set({ sold: sql`${rate.sold} + ${n}` })
      .where(
        and(
          eq(rate.id, item.rateId),
          eq(rate.eventId, i.eventId),
          sql`${rate.sold} + ${n} <= ${rate.quota}`,
          sql`(${rate.validFrom} is null or ${rate.validFrom} <= now())`,
          sql`(${rate.validUntil} is null or now() < ${rate.validUntil})`,
        ),
      )
      .returning({ sectorId: rate.sectorId, price: rate.price, sessionMask: rate.sessionMask, physical: rate.physical });
    if (!taken) {
      const [exists] = await tx
        .select({ id: rate.id })
        .from(rate)
        .where(and(eq(rate.id, item.rateId), eq(rate.eventId, i.eventId)));
      throw exists
        ? new DomainError('SOLD_OUT', 'No quedan entradas suficientes o la tarifa no está vigente')
        : new DomainError('RATE_UNAVAILABLE', 'La tarifa no existe para este evento');
    }
    if (taken.physical) {
      throw new DomainError('INVALID_REQUEST', 'Esta tarifa se vende con entradas físicas: regístrela desde el puesto del cajero');
    }
    for (const holder of item.holders) issued.push({ rateId: item.rateId, ...taken, holder });
  }

  const total = issued.reduce((sum, t) => sum + t.price, 0);
  if ((total === 0 || i.payments.some((p) => p.method === 'courtesy')) && !i.canIssueCourtesy) {
    throw new DomainError('FORBIDDEN', 'Solo un supervisor puede emitir cortesías');
  }
  const paid = i.payments.reduce((sum, p) => sum + p.amount, 0);
  if (paid !== total) throw new DomainError('PAYMENT_MISMATCH', `Los pagos (${paid}) no coinciden con el total (${total})`);

  const orderId = uuidv7();
  await tx.insert(order).values({
    id: orderId,
    organizerId: i.organizerId,
    eventId: i.eventId,
    sellerId: i.sellerId,
    cashShiftId: shift.id,
    buyerName: i.buyer.name.trim(),
    buyerDocument: i.buyer.document.trim(),
    total,
    idempotencyKey: i.idempotencyKey,
  });
  await tx.insert(payment).values(
    i.payments.map((p) => ({
      id: uuidv7(),
      organizerId: i.organizerId,
      orderId,
      method: p.method,
      amount: p.amount,
      reference: p.reference,
    })),
  );
  const tickets: IssuedTicket[] = issued.map((t) => ({
    id: uuidv7(),
    eventId: i.eventId,
    sectorId: t.sectorId,
    sessionMask: t.sessionMask,
    revision: 0,
    keyId: key.keyId,
    holder: { name: t.holder.name.trim(), document: t.holder.document.trim() },
  }));
  await tx.insert(ticket).values(
    tickets.map((t, idx) => ({
      id: t.id,
      organizerId: i.organizerId,
      eventId: t.eventId,
      sectorId: t.sectorId,
      rateId: issued[idx]!.rateId,
      orderId,
      holderName: t.holder.name,
      holderDocument: t.holder.document,
      sessionMask: t.sessionMask,
      price: issued[idx]!.price,
      keyId: t.keyId,
    })),
  );
  await record(tx, {
    organizerId: i.organizerId,
    actorId: i.sellerId,
    action: 'sale.completed',
    entity: 'order',
    entityId: orderId,
    after: { total, tickets: tickets.length },
  });

  return { orderId, total, tickets, replayed: false };
}

function mergeByRate(items: SaleItem[]): SaleItem[] {
  const byRate = new Map<string, Holder[]>();
  for (const it of items) byRate.set(it.rateId, [...(byRate.get(it.rateId) ?? []), ...it.holders]);
  return [...byRate].map(([rateId, holders]) => ({ rateId, holders }));
}

async function replay(tx: Tx, orderId: string, total: number): Promise<SaleResult> {
  const rows = await tx.select().from(ticket).where(eq(ticket.orderId, orderId));
  return {
    orderId,
    total,
    replayed: true,
    tickets: rows.map((t) => ({
      id: t.id,
      eventId: t.eventId,
      sectorId: t.sectorId,
      sessionMask: t.sessionMask,
      revision: t.revision,
      keyId: t.keyId,
      holder: { name: t.holderName, document: t.holderDocument },
    })),
  };
}

/**
 * Un documento siempre va con el mismo nombre: en esta venta y en lo que ya figura en el sistema.
 * Si no coincide, solo lo deja pasar quien tiene permiso de supervisión, y queda en la auditoría.
 */
export async function checkIdentities(
  tx: Tx,
  c: {
    organizerId: string;
    actorId: string;
    eventId: string;
    people: { name: string; document: string }[];
    confirmed?: boolean;
    /** Entrada que se está corrigiendo: su dato anterior no cuenta como historial. */
    excludeTicketId?: string;
  },
): Promise<void> {
  // Sin nombre o sin documento no hay nada que contrastar: solo cuenta quien anotó los dos.
  const people = c.people.filter((p) => p.name.trim() && p.document.trim());
  if (people.length === 0) return;
  const known = new Map<string, Map<string, string>>(); // documento → nombre normalizado → nombre
  const add = (document: string, name: string) => {
    const names = known.get(document) ?? new Map<string, string>();
    if (!names.has(nameKey(name))) names.set(nameKey(name), name);
    known.set(document, names);
  };
  const conflicts: string[] = [];
  const fresh = new Map<string, Map<string, string>>();
  for (const p of people) {
    const document = p.document.trim();
    const names = fresh.get(document) ?? new Map<string, string>();
    names.set(nameKey(p.name), p.name.trim());
    fresh.set(document, names);
  }
  const documents = [...fresh.keys()];
  const seen = await tx.execute<{ document: string; name: string }>(sql`
    select document, name from (
      select holder_document as document, holder_name as name from tickets.ticket
      where ${c.excludeTicketId ? sql`id <> ${c.excludeTicketId} and` : sql``} holder_document in (${sql.join(
        documents.map((d) => sql`${d}`),
        sql`, `,
      )})
      union
      select buyer_document, buyer_name from sales.orders
      where buyer_document in (${sql.join(
        documents.map((d) => sql`${d}`),
        sql`, `,
      )})
    ) s where name <> 'Venta física'`);
  for (const r of seen.rows) add(r.document, r.name);
  for (const [document, names] of fresh) {
    const before = known.get(document);
    if (names.size > 1) conflicts.push(`${document}: ${[...names.values()].join(' / ')}`);
    else if (before && before.size > 0 && ![...names.keys()].some((k) => before.has(k)))
      conflicts.push(`${document}: figura como ${[...before.values()][0]}`);
  }
  if (conflicts.length === 0) return;
  if (!c.confirmed)
    throw new DomainError(
      'IDENTITY_CONFLICT',
      `Nombre y documento no coinciden (${conflicts.join('; ')}). Corríjalo o pida a un supervisor que lo confirme.`,
    );
  await record(tx, {
    organizerId: c.organizerId,
    actorId: c.actorId,
    action: 'sale.identity_confirmed',
    entity: 'event',
    entityId: c.eventId,
    after: { conflicts },
  });
}

/** Nombre con el que figuró este documento la última vez, como comprador o como titular. */
export async function lastNameFor(db: Db, organizerId: string, document: string): Promise<string | null> {
  return withTenant(db, organizerId, async (tx) => {
    const found = await tx.execute<{ name: string }>(sql`
      select name from (
        select holder_name as name, created_at from tickets.ticket where holder_document = ${document}
        union all
        select buyer_name, created_at from sales.orders where buyer_document = ${document}
      ) seen
      where name <> 'Venta física'
      order by created_at desc limit 1`);
    return found.rows[0]?.name ?? null;
  });
}
