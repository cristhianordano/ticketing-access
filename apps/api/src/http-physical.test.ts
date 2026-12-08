import { signTicket } from '@acceso/ticket-crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { DOCS, SECRETS, seedWorld, startTestDb, type World } from './test/helpers';

let t: Awaited<ReturnType<typeof startTestDb>>;
let app: FastifyInstance;
const secrets = new Map<string, Uint8Array>();

beforeAll(async () => {
  t = await startTestDb();
  app = await buildApp({ devLogin: true, db: t.db, keys: { secretKey: (org) => secrets.get(org) }, loginRateMax: 1000 });
});
afterAll(async () => {
  await app.close();
  await t.stop();
});

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
async function login(w: World, who: keyof typeof DOCS) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { organizer: w.slug, document: DOCS[who], secret: SECRETS[who] },
  });
  return res.json().token as string;
}

/** Organizador con turnos abiertos (cajero y supervisor) y un lote de 8 entradas físicas en la tarifa General (50.000). */
async function scenario() {
  const w = await seedWorld(t.db, { openShifts: true, quota: 1 });
  secrets.set(w.organizerId, w.secretKey);
  const admin = await login(w, 'admin');
  const batch = await app.inject({
    method: 'POST',
    url: `/v1/admin/rates/${w.generalRateId}/batches`,
    headers: auth(admin),
    payload: { quantity: 8, print: false },
  });
  expect(batch.statusCode).toBe(201);
  const cashierUser = (
    await t.pool.query(`select user_id as id from identity.role_assignment where organizer_id = $1 and role = 'cashier'`, [w.organizerId])
  ).rows[0].id as string;
  return {
    w,
    admin,
    cashier: await login(w, 'cashier'),
    cashierUser,
    gate: await login(w, 'gate'),
    supervisor: await login(w, 'supervisor'),
  };
}

async function physicalId(w: World, number: number) {
  const { rows } = await t.pool.query(`select id from tickets.physical_ticket where event_id = $1 and number = $2`, [w.eventId, number]);
  return rows[0].id as string;
}

/** El QR impreso de un número: el mismo que firmó la impresora (mismo identificador y datos). */
async function printedQr(w: World, number: number) {
  const { rows } = await t.pool.query(
    `select id, session_mask, sector_id, key_id from tickets.physical_ticket where event_id = $1 and number = $2`,
    [w.eventId, number],
  );
  const p = rows[0];
  return signTicket(
    { ticketId: p.id, eventId: w.eventId, sectorId: p.sector_id, sessionMask: p.session_mask, revision: 0, keyId: p.key_id },
    w.secretKey,
  );
}

const sell = (token: string, body: object, key = crypto.randomUUID()) =>
  app.inject({ method: 'POST', url: '/v1/physical/sales', headers: { ...auth(token), 'idempotency-key': key }, payload: body });

describe('control de entradas físicas por puesto de cajero', () => {
  it('el administrador entrega números a un cajero y el tablero lo muestra', async () => {
    const { w, admin, cashier, cashierUser } = await scenario();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1, 2, 3, 4, 5] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ assigned: 5 });
    const board = await app.inject({ method: 'GET', url: `/v1/physical/control?eventId=${w.eventId}`, headers: auth(admin) });
    expect(board.json().pool).toMatchObject({ printed: 8, assigned: 5, available: 3, sold: 0 });
    const cajero = board.json().cashiers.find((c: { name: string }) => c.name === 'Caja 1');
    expect(cajero).toMatchObject({ pending: 5, sold: 0, pendingFrom: 1, pendingTo: 5, openShift: true });
    const mine = await app.inject({ method: 'GET', url: `/v1/physical/mine?eventId=${w.eventId}`, headers: auth(cashier) });
    expect(mine.json().pending).toEqual([1, 2, 3, 4, 5]);
  });

  it('una entrada solo se entrega una vez y el cajero no puede asignar', async () => {
    const { w, admin, cashier, cashierUser } = await scenario();
    await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1] },
    });
    const again = await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1] },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('DUPLICATE');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/physical/assign',
          headers: auth(cashier),
          payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [2] },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('el cajero registra su venta: cuenta en su caja, marca vendidas y valida la suma y el medio de pago', async () => {
    const { w, admin, cashier, cashierUser } = await scenario();
    await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1, 2, 3, 4] },
    });
    const body = {
      eventId: w.eventId,
      numbers: [1, 2],
      payment: { method: 'cash', amount: 100_000 },
      holders: [
        { name: 'Ana Gómez', document: '1234567' },
        { name: '', document: '' },
      ],
    };
    expect((await sell(cashier, { ...body, payment: { method: 'cash', amount: 90_000 } })).json().code).toBe('PAYMENT_MISMATCH');
    expect((await sell(cashier, { ...body, payment: { method: 'pos', amount: 100_000 } })).json().code).toBe('INVALID_REQUEST');
    expect((await sell(cashier, { ...body, numbers: [1, 7] })).json().code).toBe('FORBIDDEN');

    const key = crypto.randomUUID();
    const ok = await sell(cashier, body, key);
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ total: 100_000, replayed: false });
    const again = await sell(cashier, body, key);
    expect(again.statusCode).toBe(200);
    expect(again.json().orderId).toBe(ok.json().orderId);

    const shift = await app.inject({ method: 'GET', url: '/v1/shifts/current', headers: auth(cashier) });
    expect(shift.json().shift).toMatchObject({ expectedCash: 100_000 + 0, byMethod: { cash: 100_000 } });

    const board = await app.inject({ method: 'GET', url: `/v1/physical/control?eventId=${w.eventId}`, headers: auth(admin) });
    expect(board.json().cashiers.find((c: { name: string }) => c.name === 'Caja 1')).toMatchObject({
      pending: 2,
      sold: 2,
      soldAmount: 100_000,
    });
  });

  it('cortesía: la registra quien puede, en cero, sin sumar a la caja; y mi puesto trae precios y lo del turno', async () => {
    const { w, admin, supervisor, cashierUser, cashier } = await scenario();
    await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1, 2] },
    });
    const mine = async (token: string) =>
      (await app.inject({ method: 'GET', url: `/v1/physical/mine?eventId=${w.eventId}`, headers: auth(token) })).json();
    expect(await mine(cashier)).toMatchObject({ openShift: true, groups: [{ price: 50_000, numbers: [1, 2] }], sold: 0 });
    expect((await mine(supervisor)).pending).toEqual([]);
    expect((await mine(supervisor)).groups[0].numbers).toEqual([1, 2]);

    const free = await sell(supervisor, { eventId: w.eventId, numbers: [1], payment: { method: 'courtesy', amount: 0 } });
    expect(free.statusCode).toBe(201);
    expect(free.json()).toMatchObject({ total: 0 });
    expect(await mine(supervisor)).toMatchObject({ sold: 1, soldAmount: 0 });
  });

  it('el papel se encuentra por su número, y control descuenta lo devuelto pero no las cortesías cobradas', async () => {
    const { w, admin, supervisor, cashierUser, cashier } = await scenario();
    const board = async () =>
      (await app.inject({ method: 'GET', url: `/v1/physical/control?eventId=${w.eventId}`, headers: auth(supervisor) })).json();
    expect((await board()).people.map((p: { id: string }) => p.id)).toContain(cashierUser);
    await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1, 2] },
    });
    expect((await sell(cashier, { eventId: w.eventId, numbers: [1, 2], payment: { method: 'cash', amount: 100_000 } })).statusCode).toBe(
      201,
    );

    const found = await app.inject({ method: 'GET', url: '/v1/tickets/search?q=2', headers: auth(supervisor) });
    expect(found.json().tickets).toMatchObject([{ paperNumber: 2 }]);
    const voided = await app.inject({
      method: 'POST',
      url: `/v1/tickets/${found.json().tickets[0].ticketId}/void`,
      headers: auth(admin),
      payload: { reason: 'reclamo', refund: { method: 'transfer', reference: 'OP1' } },
    });
    expect(voided.statusCode).toBe(200);
    expect((await board()).cashiers.find((c: { userId: string }) => c.userId === cashierUser)).toMatchObject({
      sold: 1,
      soldAmount: 50_000,
    });
    expect((await board()).pool).toMatchObject({ sold: 1, void: 1 });
  });

  it('repetir el registro de un lote con el mismo id no crea otro', async () => {
    const { w, admin } = await scenario();
    const payload = { id: crypto.randomUUID(), quantity: 3, print: false };
    const post = () => app.inject({ method: 'POST', url: `/v1/admin/rates/${w.generalRateId}/batches`, headers: auth(admin), payload });
    const first = (await post()).json();
    expect((await post()).json()).toMatchObject({ batchId: first.batchId, firstNumber: first.firstNumber, replayed: true });
    const list = await app.inject({ method: 'GET', url: `/v1/batches/stock?eventId=${w.eventId}`, headers: auth(admin) });
    expect(list.json().batches).toHaveLength(2);
  });

  it('devolver y anular: lo no vendido vuelve a bodega y lo dañado queda registrado con su motivo', async () => {
    const { w, admin, cashier, cashierUser } = await scenario();
    await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1, 2, 3, 4] },
    });
    await sell(cashier, { eventId: w.eventId, numbers: [1], payment: { method: 'cash', amount: 50_000 } });

    const notMine = await app.inject({
      method: 'POST',
      url: '/v1/physical/return',
      headers: auth(cashier),
      payload: { eventId: w.eventId, numbers: [1] },
    });
    expect(notMine.statusCode).toBe(403);
    const back = await app.inject({
      method: 'POST',
      url: '/v1/physical/return',
      headers: auth(cashier),
      payload: { eventId: w.eventId, numbers: [2] },
    });
    expect(back.json()).toMatchObject({ returned: 1 });
    const voided = await app.inject({
      method: 'POST',
      url: '/v1/physical/void',
      headers: auth(cashier),
      payload: { eventId: w.eventId, numbers: [3], reason: 'Papel dañado en la impresión' },
    });
    expect(voided.json()).toMatchObject({ voided: 1 });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/physical/void',
          headers: auth(cashier),
          payload: { eventId: w.eventId, numbers: [4], reason: 'ab' },
        })
      ).statusCode,
    ).toBe(400);

    const { rows } = await t.pool.query(
      `select number, status, void_reason from tickets.physical_ticket where event_id = $1 and number in (2,3) order by number`,
      [w.eventId],
    );
    expect(rows).toEqual([
      { number: 2, status: 'available', void_reason: null },
      { number: 3, status: 'void', void_reason: 'Papel dañado en la impresión' },
    ]);
  });

  it('la puerta acepta lo vendido, explica lo no vendido y no deja pasar lo anulado', async () => {
    const { w, admin, cashier, gate, cashierUser } = await scenario();
    await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1, 2, 3] },
    });
    await sell(cashier, {
      eventId: w.eventId,
      numbers: [1, 2],
      payment: { method: 'cash', amount: 100_000 },
      holders: [
        { name: 'Ana Gómez', document: '1234567' },
        { name: '', document: '' },
      ],
    });
    await app.inject({
      method: 'POST',
      url: '/v1/physical/void',
      headers: auth(cashier),
      payload: { eventId: w.eventId, numbers: [3], reason: 'Dañada' },
    });

    const scan = (qr: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/scans',
        headers: auth(gate),
        payload: { scanId: crypto.randomUUID(), qr, sessionId: w.sessionId, checkpointId: w.gateId },
      });
    expect((await scan(await printedQr(w, 1))).json()).toMatchObject({ result: 'accepted', holder: 'Ana Gómez' });
    expect((await scan(await printedQr(w, 2))).json()).toMatchObject({ result: 'accepted', holder: 'Sin titular registrado' });
    expect((await scan(await printedQr(w, 3))).json()).toEqual({ result: 'rejected', reason: 'void' });
    expect((await scan(await printedQr(w, 8))).json()).toEqual({ result: 'rejected', reason: 'not_sold' });
    // Con las dos primeras ya ingresadas, un segundo escaneo se rechaza como ya usada.
    expect((await scan(await printedQr(w, 1))).json()).toMatchObject({ result: 'rejected', reason: 'already_used' });
  });

  it('al cerrar el turno el cajero ve cuántas entradas le quedan sin rendir', async () => {
    const { w, admin, cashier, cashierUser } = await scenario();
    await app.inject({
      method: 'POST',
      url: '/v1/physical/assign',
      headers: auth(admin),
      payload: { eventId: w.eventId, cashierId: cashierUser, numbers: [1, 2, 3, 4] },
    });
    await sell(cashier, { eventId: w.eventId, numbers: [1, 2], payment: { method: 'cash', amount: 100_000 } });
    const close = await app.inject({
      method: 'POST',
      url: '/v1/shifts/close',
      headers: auth(cashier),
      payload: { declaredAmount: 95_000 },
    });
    expect(close.json()).toMatchObject({ expectedCash: 100_000, difference: -5_000, physicalSold: 2, physicalPending: 2 });
  });

  it('solo administración y supervisión ven el tablero; la puerta no entra', async () => {
    const { w, admin, supervisor, gate, cashier } = await scenario();
    expect(
      (await app.inject({ method: 'GET', url: `/v1/physical/control?eventId=${w.eventId}`, headers: auth(supervisor) })).statusCode,
    ).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/v1/physical/control?eventId=${w.eventId}`, headers: auth(gate) })).statusCode).toBe(
      403,
    );
    expect((await app.inject({ method: 'GET', url: `/v1/physical/control?eventId=${w.eventId}`, headers: auth(cashier) })).statusCode).toBe(
      403,
    );
    expect(admin).toBeTruthy();
    expect(await physicalId(w, 1)).toBeTruthy();
  });
});
