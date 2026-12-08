import { signTicket } from '@acceso/ticket-crypto';
import { eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../db/client';
import { auditLog, order, presence, rate, refund, ticket } from '../../db/schema';
import { seedWorld, startTestDb, type World } from '../../test/helpers';
import { checkIn } from '../access/check-in';
import { closeShift } from '../cashier';
import { sell } from '../sales/sell';
import { reissueTicket, renameTicket, searchTickets, voidTicket } from './manage';

let t: Awaited<ReturnType<typeof startTestDb>>;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => {
  await t.stop();
});

const ana = { name: 'Ana Gómez', document: '1234567' };
const luis = { name: 'Luis Pérez', document: '7654321' };

async function buy(w: World, holders = [ana, luis]) {
  const r = await sell(t.db, {
    organizerId: w.organizerId,
    eventId: w.eventId,
    sellerId: w.cashierId,
    buyer: ana,
    items: [{ rateId: w.generalRateId, holders }],
    payments: [{ method: 'cash', amount: 50_000 * holders.length }],
    idempotencyKey: uuidv7(),
  });
  return r.tickets;
}

const scan = (w: World, ticketId: string, revision = 0, scanId = uuidv7()) =>
  checkIn(t.db, {
    organizerId: w.organizerId,
    scanId,
    ticketId,
    revision,
    sessionId: w.sessionId,
    checkpointId: w.gateId,
    occurredAt: new Date(),
    offline: false,
  });

const row = (w: World, id: string) =>
  withTenant(t.db, w.organizerId, async (tx) => (await tx.select().from(ticket).where(eq(ticket.id, id)))[0]!);
const soldOf = async (w: World) =>
  (await withTenant(t.db, w.organizerId, (tx) => tx.select().from(rate).where(eq(rate.id, w.generalRateId))))[0]!.sold;

describe('anulación y devolución', () => {
  it('nadie anula una venta que hizo: otra persona tiene que hacerlo', async () => {
    const w = await seedWorld(t.db);
    const [a] = await buy(w);
    await expect(
      voidTicket(t.db, { organizerId: w.organizerId, actorId: w.cashierId, ticketId: a!.id, reason: 'Mi propia venta' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await row(w, a!.id)).status).toBe('issued');
  });

  it('anula, libera el cupo, devuelve el efectivo y descuenta la caja', async () => {
    const w = await seedWorld(t.db);
    const [a, b] = await buy(w);
    const r = await voidTicket(t.db, {
      organizerId: w.organizerId,
      actorId: w.supervisorId,
      ticketId: a!.id,
      reason: 'Pidió devolución',
      refund: { method: 'cash' },
    });
    expect(r).toEqual({ ticketId: a!.id, refunded: 50_000 });
    expect(await soldOf(w)).toBe(1);
    expect((await row(w, a!.id)).status).toBe('void');
    expect((await row(w, b!.id)).status).toBe('issued');

    const report = await closeShift(t.db, { organizerId: w.organizerId, userId: w.cashierId, declaredAmount: 100_000 });
    expect(report).toMatchObject({ expectedCash: 100_000, difference: 0, refunds: {}, byMethod: { cash: 100_000 } });
    // La devolución sale de la caja de quien anula.
    const voider = await closeShift(t.db, { organizerId: w.organizerId, userId: w.supervisorId, declaredAmount: 0 });
    expect(voider).toMatchObject({ expectedCash: -50_000, refunds: { cash: 50_000 } });

    const logs = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(auditLog));
    expect(logs.map((l) => l.action)).toContain('ticket.voided');
  });

  it('una entrada se anula y se devuelve una sola vez; la orden queda anulada cuando no queda ninguna', async () => {
    const w = await seedWorld(t.db);
    const [a, b] = await buy(w);
    const base = { organizerId: w.organizerId, actorId: w.supervisorId, reason: 'Error de venta' };
    await voidTicket(t.db, { ...base, ticketId: a!.id });
    await expect(voidTicket(t.db, { ...base, ticketId: a!.id })).rejects.toMatchObject({ code: 'TICKET_VOID' });
    await voidTicket(t.db, { ...base, ticketId: b!.id, refund: { method: 'transfer', reference: 'OP-77' } });

    const orders = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(order));
    expect(orders[0]!.status).toBe('voided');
    expect(await soldOf(w)).toBe(0);
    const refunds = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(refund));
    expect(refunds).toHaveLength(1); // la primera se anuló sin devolver dinero
  });

  it('exige motivo, y la devolución digital exige referencia; si falla, no queda nada a medias', async () => {
    const w = await seedWorld(t.db);
    const [a] = await buy(w);
    await expect(
      voidTicket(t.db, { organizerId: w.organizerId, actorId: w.supervisorId, ticketId: a!.id, reason: ' ' }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(
      voidTicket(t.db, {
        organizerId: w.organizerId,
        actorId: w.supervisorId,
        ticketId: a!.id,
        reason: 'Devolución',
        refund: { method: 'pos' },
      }),
    ).rejects.toThrow();
    expect((await row(w, a!.id)).status).toBe('issued');
    expect(await soldOf(w)).toBe(2);
  });

  it('devolver en efectivo exige turno abierto, y sin él tampoco se anula', async () => {
    const w = await seedWorld(t.db);
    const [a] = await buy(w);
    await t.pool.query(`update cashier.cash_shift set closed_at = now() where user_id = $1`, [w.supervisorId]);
    await expect(
      voidTicket(t.db, {
        organizerId: w.organizerId,
        actorId: w.supervisorId,
        ticketId: a!.id,
        reason: 'Devolución',
        refund: { method: 'cash' },
      }),
    ).rejects.toMatchObject({ code: 'NO_OPEN_SHIFT' });
    expect((await row(w, a!.id)).status).toBe('issued');
  });

  it('una entrada que ya ingresó no se puede anular; una anulada ya no entra', async () => {
    const w = await seedWorld(t.db);
    const [a, b] = await buy(w);
    await scan(w, a!.id);
    await expect(
      voidTicket(t.db, { organizerId: w.organizerId, actorId: w.supervisorId, ticketId: a!.id, reason: 'Tarde' }),
    ).rejects.toMatchObject({ code: 'TICKET_ALREADY_USED' });
    await voidTicket(t.db, { organizerId: w.organizerId, actorId: w.supervisorId, ticketId: b!.id, reason: 'Devolución' });
    expect(await scan(w, b!.id)).toMatchObject({ result: 'rejected', reason: 'void' });
  });

  it('anular y escanear a la vez: nunca queda anulada y adentro', async () => {
    const w = await seedWorld(t.db, { quota: 100, maxPerDocument: 50 });
    const tickets = await buy(
      w,
      Array.from({ length: 20 }, (_, n) => ({ name: `P${n}`, document: `${5000 + n}` })),
    );
    const outcomes = await Promise.all(
      tickets.map(async (tk) => {
        const [v, s] = await Promise.allSettled([
          voidTicket(t.db, { organizerId: w.organizerId, actorId: w.supervisorId, ticketId: tk.id, reason: 'Carrera' }),
          scan(w, tk.id),
        ]);
        const voided = (await row(w, tk.id)).status === 'void';
        const entered =
          (await withTenant(t.db, w.organizerId, (tx) => tx.select().from(presence).where(eq(presence.ticketId, tk.id)))).length > 0;
        return { voided, entered, voidOk: v.status === 'fulfilled', scanned: s.status === 'fulfilled' ? s.value.result : 'error' };
      }),
    );
    for (const o of outcomes) {
      expect(o.voided && o.entered).toBe(false); // el invariante
      expect(o.voided || o.entered).toBe(true); // y una de las dos operaciones ganó
      expect(o.voidOk).toBe(o.voided);
    }
  });
});

describe('reimpresión y cambio de nombre', () => {
  const qrFor = (w: World, tk: { id: string; sectorId: string; eventId: string; sessionMask: number }, revision: number) =>
    signTicket(
      { ticketId: tk.id, eventId: tk.eventId, sectorId: tk.sectorId, sessionMask: tk.sessionMask, revision, keyId: 1 },
      w.secretKey,
    );

  it('reimprimir invalida el QR perdido y exige el documento del titular', async () => {
    const w = await seedWorld(t.db);
    const [a] = await buy(w);
    const base = { organizerId: w.organizerId, actorId: w.supervisorId, ticketId: a!.id, reason: 'Perdió la entrada' };
    await expect(reissueTicket(t.db, { ...base, holderDocument: '0000' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await reissueTicket(t.db, { ...base, holderDocument: ' 1234567 ' })).toEqual({ ticketId: a!.id, revision: 1 });

    expect(await scan(w, a!.id, 0)).toMatchObject({ result: 'rejected', reason: 'replaced' }); // el QR perdido
    expect(await scan(w, a!.id, 1)).toMatchObject({ result: 'accepted', holder: 'Ana Gómez' }); // el nuevo
    expect(await qrFor(w, a!, 1)).toMatch(/^AC1\./);
  });

  it('sin titular solo reimprime quien puede anular', async () => {
    const w = await seedWorld(t.db);
    const [a] = await buy(w);
    await withTenant(t.db, w.organizerId, (tx) =>
      tx.execute(sql`update tickets.ticket set holder_document = '', holder_name = '' where id = ${a!.id}`),
    );
    const base = { organizerId: w.organizerId, actorId: w.supervisorId, ticketId: a!.id, reason: 'Se rompió', holderDocument: '' };
    await expect(reissueTicket(t.db, base)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await reissueTicket(t.db, { ...base, allowAnonymous: true })).toEqual({ ticketId: a!.id, revision: 1 });
  });

  it('cambiar el nombre actualiza el titular, invalida el QR anterior y deja constancia', async () => {
    const w = await seedWorld(t.db);
    const [a] = await buy(w);
    const r = await renameTicket(t.db, {
      organizerId: w.organizerId,
      actorId: w.supervisorId,
      ticketId: a!.id,
      holder: { name: 'Marta Díaz', document: '999' },
      reason: 'Regalo',
    });
    expect(r.revision).toBe(1);
    expect(await scan(w, a!.id, 0)).toMatchObject({ result: 'rejected', reason: 'replaced' });
    expect(await scan(w, a!.id, 1)).toMatchObject({ result: 'accepted', holder: 'Marta Díaz' });
    const log = (await withTenant(t.db, w.organizerId, (tx) => tx.select().from(auditLog))).find((l) => l.action === 'ticket.renamed');
    expect(log?.before).toMatchObject({ holder: { name: 'Ana Gómez' } });
    expect(log?.after).toMatchObject({ holder: { name: 'Marta Díaz' } });
  });

  it('no se reimprime ni renombra una entrada usada o anulada', async () => {
    const w = await seedWorld(t.db);
    const [a, b] = await buy(w);
    await scan(w, a!.id);
    const base = { organizerId: w.organizerId, actorId: w.supervisorId, reason: 'Motivo' };
    await expect(reissueTicket(t.db, { ...base, ticketId: a!.id, holderDocument: '1234567' })).rejects.toMatchObject({
      code: 'TICKET_ALREADY_USED',
    });
    await voidTicket(t.db, { ...base, ticketId: b!.id });
    await expect(renameTicket(t.db, { ...base, ticketId: b!.id, holder: luis })).rejects.toMatchObject({ code: 'TICKET_VOID' });
  });
});

describe('búsqueda', () => {
  it('encuentra por documento, nombre parcial, número de entrada y orden; muestra si ya entró', async () => {
    const w = await seedWorld(t.db);
    const [a, b] = await buy(w);
    await scan(w, a!.id);
    const find = (q: string) => searchTickets(t.db, { organizerId: w.organizerId, q });

    expect((await find('7654321')).map((h) => h.ticketId)).toEqual([b!.id]);
    expect((await find('gómez')).map((h) => h.ticketId)).toEqual([a!.id]);
    expect((await find(a!.id)).map((h) => h.ticketId)).toEqual([a!.id]);
    const hit = (await find('gómez'))[0]!;
    expect(hit).toMatchObject({ sectorName: 'General', status: 'issued', holderDocument: '1234567' });
    expect(hit.enteredAt).toBeInstanceOf(Date);
    expect((await find('7654321'))[0]!.enteredAt).toBeNull();
  });

  it('exige 3 caracteres, no trata % como comodín y no cruza organizadores', async () => {
    const w = await seedWorld(t.db);
    const other = await seedWorld(t.db);
    await buy(w);
    const find = (q: string) => searchTickets(t.db, { organizerId: w.organizerId, q });
    const [one] = await find('gomez');
    expect(one).toMatchObject({ enteredAt: null, enteredGate: null, price: expect.any(Number), eventName: expect.any(String) });
    expect((await find(one!.ticketId.slice(-8).toUpperCase())).map((h) => h.ticketId)).toContain(one!.ticketId);
    await expect(searchTickets(t.db, { organizerId: w.organizerId, q: 'ab' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await searchTickets(t.db, { organizerId: w.organizerId, q: '%%%' })).toEqual([]);
    expect(await searchTickets(t.db, { organizerId: other.organizerId, q: 'gómez' })).toEqual([]);
  });
});
