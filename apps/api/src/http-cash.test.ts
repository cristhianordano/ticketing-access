import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { DOCS, SECRETS, seedWorld, startTestDb, type World } from './test/helpers';

let t: Awaited<ReturnType<typeof startTestDb>>;
let app: FastifyInstance;

beforeAll(async () => {
  t = await startTestDb();
  app = await buildApp({ devLogin: true, db: t.db, keys: { secretKey: () => undefined }, loginRateMax: 1000 });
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
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, token: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(token), payload: payload as object | undefined });

// Efectivo inicial: lo define el administrador (predeterminado y al abrir) y solo él lo corrige en un turno abierto.
describe('caja: efectivo inicial', () => {
  it('el cajero abre con el predeterminado que fijó el administrador', async () => {
    const w = await seedWorld(t.db, { openShifts: false });
    const admin = await login(w, 'admin');
    const cashier = await login(w, 'cashier');

    expect((await call('PUT', '/v1/admin/opening-default', admin, { openingAmount: 200_000 })).statusCode).toBe(200);
    expect((await call('GET', '/v1/shifts/opening-default', cashier)).json()).toEqual({ openingAmount: 200_000 });

    expect((await call('POST', '/v1/shifts/open', cashier, {})).statusCode).toBe(201);
    const cur = (await call('GET', '/v1/shifts/current', cashier)).json();
    expect(cur.shift.openingAmount).toBe(200_000);
  });

  it('el cajero no puede indicar otro monto, ni cambiar el predeterminado', async () => {
    const w = await seedWorld(t.db, { openShifts: false });
    const cashier = await login(w, 'cashier');
    expect((await call('POST', '/v1/shifts/open', cashier, { openingAmount: 999 })).statusCode).toBe(403);
    expect((await call('PUT', '/v1/admin/opening-default', cashier, { openingAmount: 1 })).statusCode).toBe(403);
  });

  it('el administrador abre su turno con el monto que escribe', async () => {
    const w = await seedWorld(t.db, { openShifts: false });
    const admin = await login(w, 'admin');
    expect((await call('POST', '/v1/shifts/open', admin, { openingAmount: 75_000 })).statusCode).toBe(201);
    expect((await call('GET', '/v1/shifts/current', admin)).json().shift.openingAmount).toBe(75_000);
  });

  it('el administrador corrige el efectivo inicial de un turno abierto y queda auditado', async () => {
    const w = await seedWorld(t.db, { openShifts: false });
    const admin = await login(w, 'admin');
    const cashier = await login(w, 'cashier');
    const opened = (await call('POST', '/v1/shifts/open', cashier, {})).json();

    expect((await call('PATCH', `/v1/shifts/${opened.shiftId}/opening`, cashier, { openingAmount: 5 })).statusCode).toBe(403);
    const fixed = await call('PATCH', `/v1/shifts/${opened.shiftId}/opening`, admin, { openingAmount: 120_000 });
    expect(fixed.statusCode).toBe(200);
    expect((await call('GET', '/v1/shifts/current', cashier)).json().shift.openingAmount).toBe(120_000);

    const log = await t.pool.query(`select before, after from audit.log where action = 'shift.opening_corrected' and entity_id = $1`, [
      opened.shiftId,
    ]);
    expect(log.rows[0]).toEqual({ before: { openingAmount: 0 }, after: { openingAmount: 120_000 } });
  });

  it('no se corrige el efectivo inicial de un turno cerrado', async () => {
    const w = await seedWorld(t.db, { openShifts: false });
    const admin = await login(w, 'admin');
    const cashier = await login(w, 'cashier');
    const opened = (await call('POST', '/v1/shifts/open', cashier, {})).json();
    expect((await call('POST', '/v1/shifts/close', cashier, { declaredAmount: 0 })).statusCode).toBe(200);
    expect((await call('PATCH', `/v1/shifts/${opened.shiftId}/opening`, admin, { openingAmount: 1 })).statusCode).toBe(400);
  });
});
