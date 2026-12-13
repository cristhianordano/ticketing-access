import { createServer, type Server } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { DOCS, SECRETS, seedWorld, startTestDb, type World } from './test/helpers';

let t: Awaited<ReturnType<typeof startTestDb>>;
let app: FastifyInstance;
let printer: Server;
let printerPort: number;
let received = '';
const secrets = new Map<string, Uint8Array>();

beforeAll(async () => {
  t = await startTestDb();
  printer = createServer((socket) => socket.on('data', (c) => (received += c.toString('utf8'))));
  await new Promise<void>((r) => printer.listen(0, '127.0.0.1', () => r()));
  printerPort = (printer.address() as { port: number }).port;
  app = await buildApp({
    devLogin: true,
    db: t.db,
    keys: { secretKey: (org) => secrets.get(org) },
    loginRateMax: 1000,
    printer: { host: '127.0.0.1', port: printerPort, dpi: 203, widthMm: 80, heightMm: 60 },
  });
});
afterAll(async () => {
  await app.close();
  printer.close();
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
async function world(): Promise<World> {
  const w = await seedWorld(t.db, { openShifts: false });
  secrets.set(w.organizerId, w.secretKey);
  return w;
}
const qrsInJob = (job: string) => [...job.matchAll(/\^FDQA,(AC1\.[A-Za-z0-9_-]+)\^FS/g)].map((m) => m[1] as string);

describe('lotes de entradas físicas: registro e impresión', () => {
  it('registrar un lote crea el stock, lo imprime en una pasada y numera correlativo', async () => {
    const w = await world();
    const admin = await login(w, 'admin');
    received = '';
    const res = await app.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 5 },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ quantity: 5, firstNumber: 1, lastNumber: 5, printed: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(received.split('^XA').length - 1).toBe(5);
    expect(received).toContain('N. 00001');
    expect(received).toContain('N. 00005');
    expect(qrsInJob(received)).toHaveLength(5);
    expect(received).not.toContain('Doc.');
    const stock = await app.inject({ method: 'GET', url: `/v1/batches/stock?eventId=${w.eventId}`, headers: auth(admin) });
    expect(stock.json().stock.find((r: { rateId: string }) => r.rateId === w.generalRateId)).toMatchObject({
      emitted: 5,
      sold: 0,
      available: 5,
      batches: 1,
    });
  });

  it('el siguiente lote sigue la numeración y no acepta números repetidos', async () => {
    const w = await world();
    const admin = await login(w, 'admin');
    await app.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 3, print: false },
    });
    const next = await app.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 2, print: false },
    });
    expect(next.json()).toMatchObject({ firstNumber: 4, lastNumber: 5 });
    const clash = await app.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 2, startNumber: 5, print: false },
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().code).toBe('DUPLICATE');
  });

  it('no supera la capacidad del sector', async () => {
    const w = await world();
    const admin = await login(w, 'admin');
    const res = await app.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 1000, print: false },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('CAPACITY_EXCEEDED');
  });

  it('la venta digital no toma entradas de una tarifa física: se vende desde el puesto', async () => {
    const w = await world();
    const admin = await login(w, 'admin');
    const cashier = await login(w, 'cashier');
    await app.inject({ method: 'POST', url: '/v1/shifts/open', headers: auth(cashier), payload: { openingAmount: 0 } });
    await app.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 2, print: false },
    });
    const holders = [{ name: 'Persona Uno', document: '5290176' }];
    const res = await app.inject({
      method: 'POST',
      url: '/v1/sales',
      headers: { ...auth(cashier), 'idempotency-key': crypto.randomUUID() },
      payload: {
        eventId: w.eventId,
        buyer: holders[0],
        items: [{ rateId: w.generalRateId, holders }],
        payments: [{ method: 'cash', amount: 50_000 }],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toMatch(/entradas físicas/);
  });

  it('si la impresora está apagada, el lote queda y se reimprime después sin perder nada', async () => {
    const w = await world();
    const admin = await login(w, 'admin');
    const down = await buildApp({
      devLogin: true,
      db: t.db,
      keys: { secretKey: (org) => secrets.get(org) },
      loginRateMax: 1000,
      printer: { host: '127.0.0.1', port: 1, dpi: 203, widthMm: 80, heightMm: 60 },
    });
    const created = await down.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 4 },
    });
    await down.close();
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ printed: false });
    expect(created.json().printError).toMatch(/No se pudo conectar con la impresora/);
    const batchId = created.json().batchId as string;
    const retry = await app.inject({ method: 'POST', url: `/v1/batches/${batchId}/print`, headers: auth(admin) });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual({ printed: 4 });
    const { rows } = await t.pool.query(
      `select count(*)::int as n from tickets.physical_ticket where batch_id = $1 and printed_at is not null`,
      [batchId],
    );
    expect(rows[0].n).toBe(4);
  });

  it('el cajero no registra lotes; sin impresora configurada lo dice claramente', async () => {
    const w = await world();
    const cashier = await login(w, 'cashier');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/admin/rates/${w.generalRateId}/batches`,
          headers: auth(cashier),
          payload: { quantity: 2 },
        })
      ).statusCode,
    ).toBe(403);
    const admin = await login(w, 'admin');
    const none = await buildApp({ devLogin: true, db: t.db, keys: { secretKey: (org) => secrets.get(org) }, loginRateMax: 1000 });
    const res = await none.inject({
      method: 'POST',
      url: `/v1/admin/rates/${w.generalRateId}/batches`,
      headers: auth(admin),
      payload: { quantity: 2 },
    });
    await none.close();
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ printed: false });
    expect(res.json().printError).toMatch(/no está configurada/);
  });
});
