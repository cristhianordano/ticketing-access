import type { Role } from '@acceso/contracts';
import type { FastifyInstance } from 'fastify';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import * as s from './db/schema';
import { DOCS, SECRETS, seedWorld, startTestDb, type World } from './test/helpers';

// Una asignación por evento no debe servir en otro evento del mismo organizador.

let t: Awaited<ReturnType<typeof startTestDb>>;
let app: FastifyInstance;
const secrets = new Map<string, Uint8Array>();
let w: World;
const other = { eventId: uuidv7(), sessionId: uuidv7(), rateId: uuidv7() };

beforeAll(async () => {
  t = await startTestDb();
  app = await buildApp({ devLogin: true, db: t.db, keys: { secretKey: (org) => secrets.get(org) }, loginRateMax: 1000 });
  w = await seedWorld(t.db);
  secrets.set(w.organizerId, w.secretKey);
  const { organizerId } = w;
  const [venue] = await t.db.select().from(s.venue);
  await t.db.insert(s.event).values({ id: other.eventId, organizerId, venueId: venue!.id, name: 'Otro', status: 'on_sale' });
  await t.db.insert(s.eventSession).values({
    id: other.sessionId,
    organizerId,
    eventId: other.eventId,
    idx: 0,
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 3_600_000),
  });
  await t.db.insert(s.rate).values({
    id: other.rateId,
    organizerId,
    eventId: other.eventId,
    sectorId: w.generalSectorId,
    stage: 'general',
    price: 1000,
    quota: 10,
    sessionMask: 1,
  });
});
afterAll(async () => {
  await app.close();
  await t.stop();
});

/** Reemplaza las asignaciones del usuario de soporte y devuelve su sesión. */
async function as(...grants: [Role, string | null, Date?][]) {
  const { rows } = await t.pool.query('select id from identity.app_user where document = $1', [DOCS.support]);
  await t.pool.query('update identity.role_assignment set revoked_at = now() where user_id = $1', [rows[0].id]);
  if (grants.length)
    await t.db.insert(s.roleAssignment).values(
      grants.map(([role, eventId, expiresAt]) => ({
        id: uuidv7(),
        organizerId: w.organizerId,
        userId: rows[0].id,
        role,
        eventId,
        expiresAt,
      })),
    );
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { organizer: w.slug, document: DOCS.support, secret: SECRETS.support },
  });
  const headers = { authorization: `Bearer ${res.json().token}` };
  return {
    get: (url: string) => app.inject({ method: 'GET', url, headers }),
    post: (url: string, payload: object) =>
      app.inject({ method: 'POST', url, headers: { ...headers, 'idempotency-key': crypto.randomUUID() }, payload }),
  };
}

const sale = (eventId: string, rateId: string) => ({
  eventId,
  buyer: { name: 'Ana Gómez', document: '2468135' },
  items: [{ rateId, holders: [{ name: 'Ana Gómez', document: '2468135' }] }],
  payments: [{ method: 'cash', amount: 50_000 }],
});
const ids = (res: { json: () => { events: { id: string }[] } }) => res.json().events.map((e) => e.id);

describe('alcance por evento', () => {
  it('el supervisor de un evento no ve ni toca el otro', async () => {
    const u = await as(['supervisor', other.eventId]);
    expect(ids(await u.get('/v1/admin/events'))).toEqual([other.eventId]);
    expect(ids(await u.get('/v1/catalog/sale'))).toEqual([other.eventId]);
    expect(ids(await u.get('/v1/sync/context'))).toEqual([other.eventId]);
    expect((await u.get(`/v1/admin/events/${other.eventId}`)).statusCode).toBe(200);
    expect((await u.get(`/v1/admin/events/${w.eventId}`)).statusCode).toBe(403);
    expect((await u.get(`/v1/reports/event/${w.eventId}`)).statusCode).toBe(403);
    expect((await u.get(`/v1/batches/stock?eventId=${w.eventId}`)).statusCode).toBe(403);
    expect((await u.get(`/v1/sync/snapshot?checkpointId=${w.gateId}&sessionId=${w.sessionId}`)).statusCode).toBe(403);
    await u.post('/v1/shifts/open', {});
    expect((await u.post('/v1/sales', sale(w.eventId, w.generalRateId))).statusCode).toBe(403);
    // Con el id del evento propio y la tarifa del ajeno tampoco pasa.
    expect((await u.post('/v1/sales', sale(other.eventId, w.generalRateId))).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('lo que no es de un evento exige alcance de organizador', async () => {
    const u = await as(['admin', w.eventId]);
    for (const url of ['/v1/admin/users', '/v1/admin/venues', '/v1/reports/cash']) expect((await u.get(url)).statusCode).toBe(403);
  });

  it('la búsqueda y las rutas por entrada u orden respetan el evento', async () => {
    const seller = await as(['cashier', w.eventId]);
    await seller.post('/v1/shifts/open', {});
    const sold = await seller.post('/v1/sales', sale(w.eventId, w.generalRateId));
    expect(sold.statusCode).toBe(201);
    expect((await seller.get('/v1/tickets/search?q=Ana')).json().tickets).toHaveLength(1);
    const outsider = await as(['supervisor', other.eventId]);
    expect((await outsider.get('/v1/tickets/search?q=Ana')).json().tickets).toHaveLength(0);
    expect((await outsider.get(`/v1/orders/${sold.json().orderId}/tickets`)).statusCode).toBe(403);
    const ticketId = sold.json().tickets[0].ticketId;
    expect((await outsider.post(`/v1/tickets/${ticketId}/void`, { reason: 'ajena' })).statusCode).toBe(403);
  });

  it('una asignación vencida o revocada no vale', async () => {
    const expired = await as(['admin', null, new Date(Date.now() - 1000)]);
    expect((await expired.get('/v1/admin/users')).statusCode).toBe(403);
    const u = await as(['admin', null]);
    expect((await u.get('/v1/admin/users')).statusCode).toBe(200);
    await t.pool.query('update identity.role_assignment set revoked_at = now()');
    expect((await u.get('/v1/admin/users')).statusCode).toBe(403);
  });
});
