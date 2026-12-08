import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, type Tx, withTenant } from '../../db/client';
import { appUser, cashShift, event, order, payment, physicalTicket, rate, ticket } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';

/**
 * Control de entradas físicas. Las entradas se imprimen en lotes numerados y se reparten en los puestos de los cajeros.
 * El cajero vende en el papel; aquí queda el registro de qué número tiene cada cajero, cuál se vendió y en qué turno.
 */

export interface Actor {
  organizerId: string;
  actorId: string;
  /** Puede mover números de cualquier puesto (supervisión). */
  staff: boolean;
}

const MAX_PER_CALL = 500;

function uniqueNumbers(numbers: number[]): number[] {
  if (numbers.length < 1 || numbers.length > MAX_PER_CALL)
    throw new DomainError('INVALID_REQUEST', `Entre 1 y ${MAX_PER_CALL} números por operación`);
  if (numbers.some((n) => !Number.isInteger(n) || n < 1))
    throw new DomainError('INVALID_REQUEST', 'Los números deben ser enteros positivos');
  const set = new Set(numbers);
  if (set.size !== numbers.length) throw new DomainError('INVALID_REQUEST', 'Hay números repetidos en la operación');
  return [...set].sort((a, b) => a - b);
}

/** Filas de esos números en el evento, bloqueadas para que dos cajas no tomen el mismo papel. */
async function lockNumbers(tx: Tx, eventId: string, numbers: number[]) {
  const rows = await tx
    .select()
    .from(physicalTicket)
    .where(and(eq(physicalTicket.eventId, eventId), inArray(physicalTicket.number, numbers)))
    .orderBy(asc(physicalTicket.number))
    .for('update');
  const missing = numbers.filter((n) => !rows.some((r) => r.number === n));
  if (missing.length > 0) throw new DomainError('NOT_FOUND', `No existen las entradas número ${missing.join(', ')} en este evento`);
  return rows;
}

async function checkCashier(tx: Tx, cashierId: string, eventId: string) {
  const [u] = await tx.select().from(appUser).where(eq(appUser.id, cashierId));
  if (!u || !u.active) throw new DomainError('NOT_FOUND', 'El cajero no existe o está desactivado');
  const grants = await tx.execute(sql`
    select 1 from identity.role_assignment
    where user_id = ${cashierId} and role in ('cashier','supervisor') and (event_id is null or event_id = ${eventId}) and revoked_at is null and (expires_at is null or expires_at > now())`);
  if (grants.rows.length === 0) throw new DomainError('INVALID_REQUEST', 'Solo cajeros o supervisores reciben puestos de entradas');
  return u;
}

/** Entrega números disponibles en la bodega a un cajero. */
export function assignNumbers(db: Db, ctx: Actor, i: { eventId: string; cashierId: string; numbers: number[] }) {
  const numbers = uniqueNumbers(i.numbers);
  return withTenant(db, ctx.organizerId, async (tx) => {
    await checkCashier(tx, i.cashierId, i.eventId);
    const rows = await lockNumbers(tx, i.eventId, numbers);
    const busy = rows.filter((r) => r.status !== 'available');
    if (busy.length > 0) {
      throw new DomainError(
        'DUPLICATE',
        `Estas entradas no están disponibles para asignar: ${busy.map((b) => `${b.number} (${statusLabel(b.status)})`).join(', ')}`,
      );
    }
    await tx
      .update(physicalTicket)
      .set({ status: 'assigned', assignedTo: i.cashierId, assignedAt: sql`now()` })
      .where(
        inArray(
          physicalTicket.id,
          rows.map((r) => r.id),
        ),
      );
    await record(tx, {
      organizerId: ctx.organizerId,
      actorId: ctx.actorId,
      action: 'physical.assigned',
      entity: 'physical_ticket',
      after: { cashierId: i.cashierId, numbers },
    });
    return { assigned: rows.length, numbers };
  });
}

/** Devuelve números sin vender a la bodega central. */
export function returnNumbers(db: Db, ctx: Actor, i: { eventId: string; numbers: number[] }) {
  const numbers = uniqueNumbers(i.numbers);
  return withTenant(db, ctx.organizerId, async (tx) => {
    const rows = await lockNumbers(tx, i.eventId, numbers);
    const notMine = rows.filter((r) => r.status !== 'assigned' || (!ctx.staff && r.assignedTo !== ctx.actorId));
    if (notMine.length > 0) {
      throw new DomainError(
        'FORBIDDEN',
        `Solo puede devolver números asignados a su puesto. No corresponden: ${notMine.map((r) => r.number).join(', ')}`,
      );
    }
    await tx
      .update(physicalTicket)
      .set({ status: 'available', assignedTo: null, assignedAt: null })
      .where(
        inArray(
          physicalTicket.id,
          rows.map((r) => r.id),
        ),
      );
    await record(tx, {
      organizerId: ctx.organizerId,
      actorId: ctx.actorId,
      action: 'physical.returned',
      entity: 'physical_ticket',
      after: { numbers },
    });
    return { returned: rows.length, numbers };
  });
}

/** Marca como dañada o perdida una entrada sin vender. No vuelve a venderse; queda registrada con su motivo. */
export function voidNumbers(db: Db, ctx: Actor, i: { eventId: string; numbers: number[]; reason: string }) {
  const numbers = uniqueNumbers(i.numbers);
  const reason = i.reason.trim();
  if (reason.length < 3) throw new DomainError('INVALID_REQUEST', 'Indique el motivo (dañada, perdida, error de impresión…)');
  return withTenant(db, ctx.organizerId, async (tx) => {
    const rows = await lockNumbers(tx, i.eventId, numbers);
    const notAllowed = rows.filter(
      (r) => r.status === 'sold' || r.status === 'void' || (!ctx.staff && r.assignedTo !== ctx.actorId && r.status !== 'available'),
    );
    if (notAllowed.length > 0) {
      throw new DomainError(
        'FORBIDDEN',
        `No se pueden anular los números ${notAllowed.map((r) => r.number).join(', ')} (vendidos, ya anulados o de otro puesto)`,
      );
    }
    await tx
      .update(physicalTicket)
      .set({ status: 'void', voidReason: reason, assignedTo: null })
      .where(
        inArray(
          physicalTicket.id,
          rows.map((r) => r.id),
        ),
      );
    await record(tx, {
      organizerId: ctx.organizerId,
      actorId: ctx.actorId,
      action: 'physical.voided',
      entity: 'physical_ticket',
      after: { numbers, reason },
    });
    return { voided: rows.length, numbers };
  });
}

export interface PhysicalSaleInput {
  eventId: string;
  numbers: number[];
  payment: { method: 'cash' | 'pos' | 'transfer' | 'courtesy'; amount: number; reference?: string };
  /** Nombre y documento de cada entrada, en el mismo orden que `numbers`. Opcional. */
  holders?: { name: string; document: string }[];
  idempotencyKey: string;
  canIssueCourtesy: boolean;
}

/**
 * Registra una venta de entradas físicas: el cajero indica qué números vendió y cómo le pagaron.
 * Las entradas pasan a vendidas, cuentan en su caja del turno y quedan válidas en la puerta con su mismo QR impreso.
 */
export async function registerPhysicalSale(
  db: Db,
  ctx: Actor,
  i: PhysicalSaleInput,
): Promise<{ orderId: string; total: number; numbers: number[]; replayed: boolean }> {
  const numbers = uniqueNumbers(i.numbers);
  if (i.holders && i.holders.length !== numbers.length)
    throw new DomainError('INVALID_REQUEST', 'Debe indicar un titular por número, o ninguno');
  if (!i.idempotencyKey.trim()) throw new DomainError('INVALID_REQUEST', 'Falta la clave de idempotencia');

  return withTenant(db, ctx.organizerId, async (tx) => {
    // Reenviar la misma venta (corte de red en el puesto) devuelve la misma orden.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.organizerId + ':phys:' + i.idempotencyKey}, 0))`);
    const previous = await tx.query.order.findFirst({ where: and(eq(order.idempotencyKey, i.idempotencyKey)) });
    if (previous) {
      return { orderId: previous.id, total: Number(previous.total), numbers, replayed: true };
    }

    const [shift] = await tx
      .select({ id: cashShift.id })
      .from(cashShift)
      .where(and(eq(cashShift.userId, ctx.actorId), sql`${cashShift.closedAt} is null`));
    if (!shift) throw new DomainError('NO_OPEN_SHIFT', 'Abra su turno de caja antes de registrar ventas');

    const [ev] = await tx.select().from(event).where(eq(event.id, i.eventId));
    if (!ev || ev.status !== 'on_sale') throw new DomainError('EVENT_NOT_ON_SALE', 'El evento no está a la venta');

    const rows = await lockNumbers(tx, i.eventId, numbers);
    const notMine = rows.filter((r) => r.status !== 'assigned' || (!ctx.staff && r.assignedTo !== ctx.actorId));
    if (notMine.length > 0) {
      throw new DomainError(
        'FORBIDDEN',
        `Estas entradas no están asignadas a su puesto: ${notMine.map((r) => `${r.number} (${statusLabel(r.status)})`).join(', ')}`,
      );
    }

    const list = rows.reduce((sum, r) => sum + Number(r.price), 0);
    // La cortesía no cobra nada: las entradas quedan en cero y no suman a la caja ni a la recaudación.
    const free = i.payment.method === 'courtesy';
    const total = free ? 0 : list;
    const canCourtesy = ctx.staff || i.canIssueCourtesy;
    if ((i.payment.method === 'courtesy' || total === 0) && !canCourtesy) {
      throw new DomainError('FORBIDDEN', 'Solo un supervisor puede emitir cortesías');
    }
    const paid = i.payment.amount;
    if (paid !== total) throw new DomainError('PAYMENT_MISMATCH', `Los pagos (${paid}) no coinciden con el total (${total})`);
    if ((i.payment.method === 'pos' || i.payment.method === 'transfer') && !i.payment.reference?.trim()) {
      throw new DomainError('INVALID_REQUEST', 'Falta el número de operación del POS o la transferencia');
    }

    // Cupo por tarifa: las ventas físicas también cuentan como vendidas.
    const perRate = new Map<string, number>();
    for (const r of rows) perRate.set(r.rateId, (perRate.get(r.rateId) ?? 0) + 1);
    for (const [rateId, n] of perRate) {
      const [taken] = await tx
        .update(rate)
        .set({ sold: sql`${rate.sold} + ${n}` })
        .where(and(eq(rate.id, rateId), sql`${rate.sold} + ${n} <= ${rate.quota}`))
        .returning({ id: rate.id });
      if (!taken) throw new DomainError('SOLD_OUT', 'La tarifa no tiene cupo para esta venta');
    }

    const [buyer] = i.holders?.length ? [i.holders[0]] : [undefined];
    const orderId = uuidv7();
    await tx.insert(order).values({
      id: orderId,
      organizerId: ctx.organizerId,
      eventId: i.eventId,
      sellerId: ctx.actorId,
      cashShiftId: shift.id,
      buyerName: buyer?.name.trim() || 'Venta física',
      buyerDocument: buyer?.document.trim() || '—',
      total,
      idempotencyKey: i.idempotencyKey,
    });
    await tx.insert(payment).values({
      id: uuidv7(),
      organizerId: ctx.organizerId,
      orderId,
      method: i.payment.method,
      amount: total,
      reference: i.payment.reference?.trim() || null,
    });

    const byNumber = new Map(numbers.map((n, k) => [n, i.holders?.[k]]));
    await tx.insert(ticket).values(
      rows.map((r) => {
        const holder = byNumber.get(r.number);
        return {
          id: r.id,
          organizerId: ctx.organizerId,
          eventId: r.eventId,
          sectorId: r.sectorId,
          rateId: r.rateId,
          orderId,
          holderName: holder?.name.trim() ?? '',
          holderDocument: holder?.document.trim() ?? '',
          sessionMask: r.sessionMask,
          price: free ? 0 : Number(r.price),
          keyId: r.keyId,
        };
      }),
    );
    await tx
      .update(physicalTicket)
      .set({ status: 'sold', soldBy: ctx.actorId, cashShiftId: shift.id, soldAt: sql`now()` })
      .where(
        inArray(
          physicalTicket.id,
          rows.map((r) => r.id),
        ),
      );

    await record(tx, {
      organizerId: ctx.organizerId,
      actorId: ctx.actorId,
      action: 'physical.sold',
      entity: 'order',
      entityId: orderId,
      after: { numbers, total, method: i.payment.method },
    });
    return { orderId, total, numbers, replayed: false };
  });
}

function statusLabel(status: string): string {
  return { available: 'en bodega', assigned: 'en otro puesto', sold: 'ya vendida', void: 'anulada' }[status] ?? status;
}

/** Tablero del administrador: cuántas entradas tiene cada cajero, cuántas vendió y cuánto debe rendir. */
export function control(db: Db, organizerId: string, eventId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const pool = await tx.execute<{ available: number; assigned: number; sold: number; void: number; printed: number }>(sql`
      select
        count(*) filter (where p.status = 'available')::int as available,
        count(*) filter (where p.status = 'assigned')::int as assigned,
        -- Una venta anulada después sigue 'sold' en el papel: cuenta como anulada, igual que en la tabla por cajero.
        count(*) filter (where p.status = 'sold' and t.status = 'issued')::int as sold,
        count(*) filter (where p.status = 'void' or t.status = 'void')::int as void,
        count(*)::int as printed
      from tickets.physical_ticket p
      left join tickets.ticket t on t.id = p.id
      where p.event_id = ${eventId}`);

    const cashiers = await tx.execute<{
      user_id: string;
      name: string;
      assigned: number;
      sold: number;
      sold_amount: string;
      first_number: number | null;
      last_number: number | null;
      open_shift: boolean;
    }>(sql`
      select u.id as user_id, u.name,
        count(p.id) filter (where p.status = 'assigned' and p.assigned_to = u.id)::int as assigned,
        count(p.id) filter (where p.status = 'sold' and p.sold_by = u.id and t.status = 'issued')::int as sold,
        -- Lo que debe rendir: lo cobrado (una cortesía es cero) menos lo devuelto. Así cuadra con la caja.
        coalesce(sum(t.price - coalesce(f.amount, 0)) filter (where p.status = 'sold' and p.sold_by = u.id), 0)::bigint as sold_amount,
        min(p.number) filter (where p.status = 'assigned' and p.assigned_to = u.id)::int as first_number,
        max(p.number) filter (where p.status = 'assigned' and p.assigned_to = u.id)::int as last_number,
        exists (select 1 from cashier.cash_shift s where s.user_id = u.id and s.closed_at is null) as open_shift
      from identity.app_user u
      left join tickets.physical_ticket p on (p.assigned_to = u.id or p.sold_by = u.id) and p.event_id = ${eventId}
      left join tickets.ticket t on t.id = p.id
      left join sales.refund f on f.ticket_id = p.id
      where u.organizer_id = ${organizerId} and u.active
        and exists (select 1 from identity.role_assignment a
          where a.user_id = u.id and a.role in ('cashier','supervisor') and (a.event_id is null or a.event_id = ${eventId}) and a.revoked_at is null and (a.expires_at is null or a.expires_at > now()))
      group by u.id, u.name
      having count(p.id) > 0 or exists (select 1 from cashier.cash_shift s where s.user_id = u.id and s.closed_at is null)
      order by u.name`);

    // A quién se le puede entregar. Va aquí porque quien supervisa no puede ver la lista de usuarios.
    const people = await tx.execute<{ id: string; name: string }>(sql`
      select u.id, u.name from identity.app_user u
      where u.organizer_id = ${organizerId} and u.active
        and exists (select 1 from identity.role_assignment a
          where a.user_id = u.id and a.role in ('cashier','supervisor') and (a.event_id is null or a.event_id = ${eventId})
            and a.revoked_at is null and (a.expires_at is null or a.expires_at > now()))
      order by u.name`);

    return {
      people: people.rows,
      pool: pool.rows[0] ?? { available: 0, assigned: 0, sold: 0, void: 0, printed: 0 },
      cashiers: cashiers.rows.map((c) => ({
        userId: c.user_id,
        name: c.name,
        pending: Number(c.assigned),
        sold: Number(c.sold),
        soldAmount: Number(c.sold_amount),
        pendingFrom: c.first_number,
        pendingTo: c.last_number,
        openShift: c.open_shift,
      })),
    };
  });
}

/** Lo que tiene asignado el propio cajero, a qué precio, y lo que vendió en el turno abierto. */
export function mine(db: Db, organizerId: string, actorId: string, eventId: string, staff = false) {
  return withTenant(db, organizerId, async (tx) => {
    // Quien supervisa puede registrar números de cualquier puesto: necesita sus precios.
    const assigned = await tx.execute<{ number: number; price: string; sector: string; stage: string; own: boolean }>(sql`
      select p.number, p.price, s.name as sector, r.stage, (p.assigned_to = ${actorId}) as own
      from tickets.physical_ticket p
      join catalog.sector s on s.id = p.sector_id
      join catalog.rate r on r.id = p.rate_id
      where p.event_id = ${eventId} and p.status = 'assigned' ${staff ? sql`` : sql`and p.assigned_to = ${actorId}`}
      order by p.number`);
    const groups = new Map<string, { sector: string; stage: string; price: number; numbers: number[] }>();
    for (const row of assigned.rows) {
      const key = `${row.sector}|${row.stage}|${row.price}`;
      const group = groups.get(key) ?? { sector: row.sector, stage: row.stage, price: Number(row.price), numbers: [] };
      group.numbers.push(Number(row.number));
      groups.set(key, group);
    }
    const [shift] = await tx
      .select({ id: cashShift.id })
      .from(cashShift)
      .where(and(eq(cashShift.userId, actorId), sql`${cashShift.closedAt} is null`));
    // Lo cobrado de verdad (una cortesía suma cero).
    const totals = await tx.execute<{ sold: number; amount: string }>(sql`
      select count(*) filter (where t.status = 'issued')::int as sold,
        coalesce(sum(t.price - coalesce(f.amount, 0)), 0)::bigint as amount
      from tickets.physical_ticket p join tickets.ticket t on t.id = p.id
      left join sales.refund f on f.ticket_id = p.id
      where p.event_id = ${eventId} and p.sold_by = ${actorId} and p.cash_shift_id = ${shift?.id ?? null}`);
    return {
      pending: assigned.rows.filter((r) => r.own).map((r) => Number(r.number)),
      groups: [...groups.values()],
      openShift: shift !== undefined,
      sold: Number(totals.rows[0]?.sold ?? 0),
      soldAmount: Number(totals.rows[0]?.amount ?? 0),
    };
  });
}
