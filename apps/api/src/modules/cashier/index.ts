import { and, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, type Tx, withTenant } from '../../db/client';
import { cashShift } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';

export async function openShift(db: Db, i: { organizerId: string; userId: string; openingAmount: number }) {
  return withTenant(db, i.organizerId, async (tx) => {
    const id = uuidv7();
    // El índice único parcial impide dos turnos abiertos del mismo cajero, incluso con dos pedidos simultáneos.
    const [row] = await tx
      .insert(cashShift)
      .values({ id, organizerId: i.organizerId, userId: i.userId, openingAmount: i.openingAmount })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new DomainError('SHIFT_ALREADY_OPEN', 'Ya tiene un turno de caja abierto');
    await record(tx, {
      organizerId: i.organizerId,
      actorId: i.userId,
      action: 'shift.opened',
      entity: 'cash_shift',
      entityId: id,
      after: { openingAmount: i.openingAmount },
    });
    return row;
  });
}

export interface ShiftSummary {
  shiftId: string;
  openedAt: Date;
  openingAmount: number;
  /** Efectivo que debería haber en caja: apertura + ventas en efectivo - devoluciones en efectivo. */
  expectedCash: number;
  /** Ventas por medio de pago. */
  byMethod: Record<string, number>;
  /** Devoluciones pagadas desde esta caja, por medio. */
  refunds: Record<string, number>;
}

export interface ShiftReport extends ShiftSummary {
  declaredAmount: number;
  /** declarado - esperado. Negativo = falta dinero. */
  difference: number;
  /** Entradas físicas vendidas en este turno. */
  physicalSold: number;
  /** Entradas que el cajero todavía tiene en su puesto: deben devolverse o quedar anuladas antes de rendir. */
  physicalPending: number;
}

// Las ventas se cuentan siempre, aunque la orden se anule despues: el dinero entro en esa caja.
// La devolucion resta en la caja que la paga.
async function summarize(tx: Tx, shift: typeof cashShift.$inferSelect): Promise<ShiftSummary> {
  const totals = await tx.execute<{ method: string; total: string }>(sql`
    select p.method, sum(p.amount)::bigint as total
    from sales.payment p join sales.orders o on o.id = p.order_id
    where o.cash_shift_id = ${shift.id}
    group by p.method`);
  const refunded = await tx.execute<{ method: string; total: string }>(sql`
    select method, sum(amount)::bigint as total from sales.refund
    where cash_shift_id = ${shift.id} group by method`);
  const byMethod = Object.fromEntries(totals.rows.map((r) => [r.method, Number(r.total)]));
  const refunds = Object.fromEntries(refunded.rows.map((r) => [r.method, Number(r.total)]));
  return {
    shiftId: shift.id,
    openedAt: shift.openedAt,
    openingAmount: shift.openingAmount,
    expectedCash: shift.openingAmount + (byMethod.cash ?? 0) - (refunds.cash ?? 0),
    byMethod,
    refunds,
  };
}

/** Turno abierto del cajero con lo que lleva, o null si no tiene. */
export function currentShift(db: Db, i: { organizerId: string; userId: string }): Promise<ShiftSummary | null> {
  return withTenant(db, i.organizerId, async (tx) => {
    const [shift] = await tx
      .select()
      .from(cashShift)
      .where(and(eq(cashShift.userId, i.userId), sql`${cashShift.closedAt} is null`));
    return shift ? summarize(tx, shift) : null;
  });
}

export async function closeShift(db: Db, i: { organizerId: string; userId: string; declaredAmount: number }): Promise<ShiftReport> {
  return withTenant(db, i.organizerId, async (tx) => {
    // Candado exclusivo: espera a las ventas en curso y bloquea las nuevas hasta cerrar (ver sell.ts).
    const [shift] = await tx
      .select()
      .from(cashShift)
      .where(and(eq(cashShift.userId, i.userId), sql`${cashShift.closedAt} is null`))
      .for('update');
    if (!shift) throw new DomainError('NO_OPEN_SHIFT', 'No tiene un turno de caja abierto');

    const summary = await summarize(tx, shift);
    await tx.update(cashShift).set({ closedAt: new Date(), declaredAmount: i.declaredAmount }).where(eq(cashShift.id, shift.id));
    const [phys] = (
      await tx.execute<{ sold: number; pending: number }>(sql`
        select
          count(*) filter (where status = 'sold' and cash_shift_id = ${shift.id})::int as sold,
          count(*) filter (where status = 'assigned' and assigned_to = ${i.userId})::int as pending
        from tickets.physical_ticket
        where cash_shift_id = ${shift.id} or (status = 'assigned' and assigned_to = ${i.userId})`)
    ).rows;
    const report: ShiftReport = {
      ...summary,
      declaredAmount: i.declaredAmount,
      difference: i.declaredAmount - summary.expectedCash,
      physicalSold: Number(phys?.sold ?? 0),
      physicalPending: Number(phys?.pending ?? 0),
    };
    await record(tx, {
      organizerId: i.organizerId,
      actorId: i.userId,
      action: 'shift.closed',
      entity: 'cash_shift',
      entityId: shift.id,
      after: report,
    });
    return report;
  });
}
