import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../db/client';
import { entry, scanAttempt } from '../../db/schema';
import { seedWorld, startTestDb, type World } from '../../test/helpers';
import { sell } from '../sales/sell';
import { type CheckInInput, checkIn } from './check-in';
import { documentMismatch } from './scan';

let t: Awaited<ReturnType<typeof startTestDb>>;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => {
  await t.stop();
});

async function ticketFor(w: World, rateId = w.generalRateId, price = 50_000) {
  const r = await sell(t.db, {
    organizerId: w.organizerId,
    eventId: w.eventId,
    sellerId: w.cashierId,
    buyer: { name: 'Ana Gómez', document: '1234567' },
    items: [{ rateId, holders: [{ name: 'Ana Gómez', document: '1234567' }] }],
    payments: [{ method: 'cash', amount: price }],
    idempotencyKey: uuidv7(),
  });
  return r.tickets[0]!;
}

function scan(w: World, ticketId: string, over: Partial<CheckInInput> = {}): Promise<Awaited<ReturnType<typeof checkIn>>> {
  return checkIn(t.db, {
    organizerId: w.organizerId,
    scanId: uuidv7(),
    ticketId,
    revision: 0,
    sessionId: w.sessionId,
    checkpointId: w.gateId,
    occurredAt: new Date(),
    offline: false,
    ...over,
  });
}

describe('ingreso', () => {
  it('acepta una entrada válida y muestra titular y sector', async () => {
    const w = await seedWorld(t.db);
    const tk = await ticketFor(w);
    expect(await scan(w, tk.id)).toEqual({ result: 'accepted', holder: 'Ana Gómez', sector: 'General' });
  });

  it('el segundo escaneo se rechaza con hora y puerta del primero', async () => {
    const w = await seedWorld(t.db);
    const tk = await ticketFor(w);
    await scan(w, tk.id);
    const second = await scan(w, tk.id, { checkpointId: w.gate2Id });
    expect(second).toMatchObject({ result: 'rejected', reason: 'already_used', holder: 'Ana Gómez', first: { checkpointId: w.gateId } });
    // El rechazo queda registrado pero no cuenta como ingreso.
    const entries = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(entry).where(eq(entry.ticketId, tk.id)));
    expect(entries).toHaveLength(1);
    const attempts = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(scanAttempt).where(eq(scanAttempt.ticketId, tk.id)));
    expect(attempts.map((a) => a.result).sort()).toEqual(['accepted', 'rejected']);
  });

  it('50 puertas escaneando la misma entrada a la vez: entra exactamente una', async () => {
    const w = await seedWorld(t.db);
    const tk = await ticketFor(w);
    const results = await Promise.all(Array.from({ length: 50 }, () => scan(w, tk.id)));
    expect(results.filter((r) => r.result === 'accepted')).toHaveLength(1);
    expect(results.filter((r) => r.result === 'rejected' && r.reason === 'already_used')).toHaveLength(49);
  });

  it('reenviar el mismo escaneo (reintento de red) responde igual y no duplica', async () => {
    const w = await seedWorld(t.db);
    const tk = await ticketFor(w);
    const scanId = uuidv7();
    const first = await scan(w, tk.id, { scanId });
    const again = await scan(w, tk.id, { scanId });
    expect(again).toEqual(first);
    const entries = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(entry).where(eq(entry.ticketId, tk.id)));
    expect(entries).toHaveLength(1);
  });

  it('sin conexión: si choca con un ingreso previo queda como conflicto para el panel', async () => {
    const w = await seedWorld(t.db);
    const tk = await ticketFor(w);
    await scan(w, tk.id);
    const late = await scan(w, tk.id, { offline: true, checkpointId: w.gate2Id });
    expect(late).toMatchObject({ result: 'conflict', holder: 'Ana Gómez', first: { checkpointId: w.gateId } });
    const rows = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(entry).where(eq(entry.ticketId, tk.id)));
    expect(rows.map((r) => r.outcome).sort()).toEqual(['accepted', 'conflict']);
  });

  it('rechaza sector no permitido en esa puerta', async () => {
    const w = await seedWorld(t.db);
    const vip = await ticketFor(w, w.vipRateId, 200_000);
    expect(await scan(w, vip.id, { checkpointId: w.gate2Id })).toMatchObject({ result: 'rejected', reason: 'wrong_sector' });
    // Y no consumió la entrada: en la puerta correcta sigue valiendo.
    expect(await scan(w, vip.id)).toMatchObject({ result: 'accepted', sector: 'VIP' });
  });

  it('rechaza entrada anulada, revisión vieja, sesión ajena y ticket inexistente', async () => {
    const w = await seedWorld(t.db);
    const voided = await ticketFor(w);
    await t.pool.query(`update tickets.ticket set status = 'void', void_reason = 'devolución' where id = $1`, [voided.id]);
    expect(await scan(w, voided.id)).toMatchObject({ result: 'rejected', reason: 'void' });

    const reissued = await ticketFor(w);
    await t.pool.query(`update tickets.ticket set revision = 1 where id = $1`, [reissued.id]);
    expect(await scan(w, reissued.id, { revision: 0 })).toMatchObject({ result: 'rejected', reason: 'replaced' });
    expect(await scan(w, reissued.id, { revision: 1 })).toMatchObject({ result: 'accepted' });

    const other = await ticketFor(w);
    expect(await scan(w, other.id, { sessionId: uuidv7() })).toMatchObject({ result: 'rejected', reason: 'wrong_session' });

    expect(await scan(w, uuidv7())).toEqual({ result: 'rejected', reason: 'unknown_ticket' });
  });

  it('no acepta entradas de otro organizador', async () => {
    const a = await seedWorld(t.db);
    const b = await seedWorld(t.db);
    const tk = await ticketFor(a);
    const r = await checkIn(t.db, {
      organizerId: b.organizerId,
      scanId: uuidv7(),
      ticketId: tk.id,
      revision: 0,
      sessionId: b.sessionId,
      checkpointId: b.gateId,
      occurredAt: new Date(),
      offline: false,
    });
    expect(r).toEqual({ result: 'rejected', reason: 'unknown_ticket' });
  });
});

describe('el documento no coincide', () => {
  async function entered() {
    const w = await seedWorld(t.db);
    const tk = await ticketFor(w);
    const scanId = uuidv7();
    await scan(w, tk.id, { scanId, operatorId: w.cashierId });
    const mismatch = (over: Partial<Parameters<typeof documentMismatch>[1]> = {}) =>
      documentMismatch(t.db, {
        organizerId: w.organizerId,
        id: uuidv7(),
        scanId,
        sessionId: w.sessionId,
        operatorId: w.cashierId,
        occurredAt: new Date(),
        ...over,
      });
    return { w, tk, mismatch };
  }

  it('la entrada vuelve a quedar sin usar y queda registrado', async () => {
    const { w, tk, mismatch } = await entered();
    const id = uuidv7();
    expect(await mismatch({ id })).toEqual({ released: true });
    expect(await mismatch({ id })).toEqual({ released: false });
    expect((await scan(w, tk.id)).result).toBe('accepted');
    const attempts = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(scanAttempt).where(eq(scanAttempt.ticketId, tk.id)));
    expect(attempts.filter((a) => a.reason === 'document_mismatch')).toHaveLength(1);
  });

  it('no la libera otra persona ni pasado el momento', async () => {
    const { w, tk, mismatch } = await entered();
    await expect(mismatch({ operatorId: uuidv7() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(mismatch({ occurredAt: new Date(Date.now() + 10 * 60_000) })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await scan(w, tk.id)).toMatchObject({ result: 'rejected', reason: 'already_used' });
  });
});
