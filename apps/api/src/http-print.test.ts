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
  return (
    await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { organizer: w.slug, document: DOCS[who], secret: SECRETS[who] } })
  ).json().token as string;
}
async function world(): Promise<World> {
  const w = await seedWorld(t.db, { openShifts: false });
  secrets.set(w.organizerId, w.secretKey);
  return w;
}
async function soldOrder(w: World, holders: { name: string; document: string }[]) {
  const cashier = await login(w, 'cashier');
  await app.inject({ method: 'POST', url: '/v1/shifts/open', headers: auth(cashier), payload: { openingAmount: 0 } });
  const res = await app.inject({
    method: 'POST',
    url: '/v1/sales',
    headers: { ...auth(cashier), 'idempotency-key': crypto.randomUUID() },
    payload: {
      eventId: w.eventId,
      buyer: holders[0],
      items: [{ rateId: w.generalRateId, holders }],
      payments: [{ method: 'cash', amount: 50_000 * holders.length }],
    },
  });
  return { cashier, orderId: res.json().orderId as string, tickets: res.json().tickets as { qr: string }[] };
}

describe('impresión directa a la impresora térmica', () => {
  it('envía una etiqueta por entrada en un solo trabajo y registra la impresión', async () => {
    const w = await world();
    const holders = [
      { name: 'Ana Gómez', document: '4182736' },
      { name: 'Luis Pérez', document: '5273841' },
    ];
    const { cashier, orderId, tickets } = await soldOrder(w, holders);
    received = '';
    const res = await app.inject({ method: 'POST', url: `/v1/orders/${orderId}/print`, headers: auth(cashier) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ printed: 2 });
    await new Promise((r) => setTimeout(r, 50));
    expect(received.split('^XA').length - 1).toBe(2);
    for (const tk of tickets) expect(received).toContain(`^FDQA,${tk.qr}^FS`);
    expect(received).toContain('Ana Gomez');
    expect(received).toContain('Doc. 5273841');
    const { rows } = await t.pool.query(`select count(*)::int as n from audit.log where action = 'order.printed' and entity_id = $1`, [
      orderId,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('si la impresora está apagada responde 503 y la venta queda intacta', async () => {
    const w = await world();
    const { cashier, orderId, tickets } = await soldOrder(w, [{ name: 'Marta Díaz', document: '6384152' }]);
    const down = await buildApp({
      devLogin: true,
      db: t.db,
      keys: { secretKey: (org) => secrets.get(org) },
      loginRateMax: 1000,
      printer: { host: '127.0.0.1', port: 1, dpi: 203, widthMm: 80, heightMm: 60 },
    });
    const res = await down.inject({ method: 'POST', url: `/v1/orders/${orderId}/print`, headers: auth(cashier) });
    await down.close();
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('PRINTER_UNAVAILABLE');
    expect(res.json().detail).toMatch(/No se pudo conectar con la impresora/);
    const status = await t.pool.query(`select status from sales.orders where id = $1`, [orderId]);
    expect(status.rows[0].status).toBe('completed');
    expect(tickets).toHaveLength(1);
  });

  it('sin impresora configurada lo dice claramente', async () => {
    const w = await world();
    const { cashier, orderId } = await soldOrder(w, [{ name: 'Pablo Ríos', document: '7495263' }]);
    const none = await buildApp({ devLogin: true, db: t.db, keys: { secretKey: (org) => secrets.get(org) }, loginRateMax: 1000 });
    const res = await none.inject({ method: 'POST', url: `/v1/orders/${orderId}/print`, headers: auth(cashier) });
    await none.close();
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('PRINTER_NOT_CONFIGURED');
  });

  it('solo el personal de venta y soporte puede imprimir; un organizador ajeno no ve la orden', async () => {
    const w = await world();
    const other = await seedWorld(t.db, { openShifts: false });
    secrets.set(other.organizerId, other.secretKey);
    const { orderId } = await soldOrder(w, [{ name: 'Rosa Vega', document: '8516374' }]);
    const gate = await login(w, 'gate');
    expect((await app.inject({ method: 'POST', url: `/v1/orders/${orderId}/print`, headers: auth(gate) })).statusCode).toBe(403);
    const support = await login(w, 'support');
    expect((await app.inject({ method: 'POST', url: `/v1/orders/${orderId}/print`, headers: auth(support) })).statusCode).toBe(200);
    const otherAdmin = await login(other, 'admin');
    expect((await app.inject({ method: 'POST', url: `/v1/orders/${orderId}/print`, headers: auth(otherAdmin) })).statusCode).toBe(404);
  });
});
