import { verifyTicket } from '@acceso/ticket-crypto';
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

async function world(): Promise<World> {
  const w = await seedWorld(t.db, { openShifts: false });
  secrets.set(w.organizerId, w.secretKey);
  return w;
}
const auth = (token: string) => ({ authorization: `Bearer ${token}` });
async function loginAs(w: World, who: keyof typeof DOCS) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { organizer: w.slug, document: DOCS[who], secret: SECRETS[who] },
  });
  return res.json().token as string;
}
const call = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(token), ...(payload === undefined ? {} : { payload: payload as object }) });

const HOUR = 3_600_000;
const inFuture = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const session = (from: number, to: number) => ({ startsAt: inFuture(from), endsAt: inFuture(to) });

/** Arma una sede con dos sectores y una puerta, todo por la API, como lo haría un administrador. */
async function buildVenue(w: World, admin: string) {
  const venue = (await call(admin, 'POST', '/v1/admin/venues', { name: 'Estadio Nuevo', address: 'Av. Principal' })).json().id as string;
  const general = (await call(admin, 'POST', `/v1/admin/venues/${venue}/sectors`, { name: 'General', capacity: 100 })).json().id as string;
  const vip = (await call(admin, 'POST', `/v1/admin/venues/${venue}/sectors`, { name: 'VIP', capacity: 10 })).json().id as string;
  const gate = (
    await call(admin, 'POST', `/v1/admin/venues/${venue}/checkpoints`, { name: 'Puerta Norte', sectorIds: [general, vip] })
  ).json().id as string;
  return { venue, general, vip, gate };
}

describe('puertas', () => {
  it('el administrador cambia los sectores que acepta una puerta', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const v = await buildVenue(w, admin);
    for (const sectorIds of [[v.general], [v.general, v.vip]]) {
      const res = await call(admin, 'PUT', `/v1/admin/checkpoints/${v.gate}`, { name: 'Puerta Sur', sectorIds });
      expect(res.statusCode, res.body).toBe(200);
    }
  });
});

describe('corregir y borrar', () => {
  it('borra y corrige lo que no se usó', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const v = await buildVenue(w, admin);
    const event = (
      await call(admin, 'POST', '/v1/admin/events', { venueId: v.venue, name: 'Prueba', sessions: [session(1, 2), session(25, 26)] })
    ).json().id as string;
    const rate = (
      await call(admin, 'POST', `/v1/admin/events/${event}/rates`, {
        sectorId: v.general,
        stage: 'General',
        price: 1000,
        quota: 50,
        sessionIdxs: [0, 1],
      })
    ).json().id as string;
    const ok = async (method: 'PATCH' | 'DELETE', url: string, body?: unknown) => {
      const res = await call(admin, method, url, body);
      expect(res.statusCode, `${method} ${url} ${res.body}`).toBe(200);
    };
    const dates = (await call(admin, 'GET', `/v1/admin/events/${event}`)).json().sessions as { id: string }[];
    await ok('PATCH', `/v1/admin/events/${event}/sessions/${dates[0]?.id}`, session(3, 4));
    await ok('DELETE', `/v1/admin/events/${event}/sessions/${dates[1]?.id}`);
    expect((await call(admin, 'GET', `/v1/admin/events/${event}`)).json().rates[0].sessionMask).toBe(1);
    await ok('PATCH', `/v1/admin/sectors/${v.general}`, { name: 'Gradas', capacity: 80 });
    expect((await call(admin, 'PATCH', `/v1/admin/sectors/${v.general}`, { name: 'Gradas', capacity: 10 })).statusCode).toBe(400);
    expect((await call(admin, 'DELETE', `/v1/admin/sectors/${v.general}`)).statusCode).toBe(400);
    expect((await call(admin, 'DELETE', `/v1/admin/venues/${v.venue}`)).statusCode).toBe(400);
    await ok('DELETE', `/v1/admin/rates/${rate}`);
    await ok('DELETE', `/v1/admin/sectors/${v.vip}`);
    await ok('PATCH', `/v1/admin/venues/${v.venue}`, { name: 'Otro nombre' });
    await ok('DELETE', `/v1/admin/checkpoints/${v.gate}`);

    const empty = await buildVenue(w, admin);
    await ok('DELETE', `/v1/admin/venues/${empty.venue}`);
  });

  it('no borra nada que ya tenga ventas, y solo el administrador puede', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const cashier = await loginAs(w, 'cashier');
    await call(cashier, 'POST', '/v1/shifts/open', {});
    const sold = await app.inject({
      method: 'POST',
      url: '/v1/sales',
      headers: { ...auth(cashier), 'idempotency-key': crypto.randomUUID() },
      payload: {
        eventId: w.eventId,
        buyer: { name: 'Ana Gómez', document: '3841926' },
        items: [{ rateId: w.generalRateId, holders: [{ name: 'Ana Gómez', document: '3841926' }] }],
        payments: [{ method: 'cash', amount: 50_000 }],
      },
    });
    expect(sold.statusCode, sold.body).toBeLessThan(300);
    const detail = (await call(admin, 'GET', `/v1/admin/events/${w.eventId}`)).json();
    const sector = detail.rates.find((r: { id: string }) => r.id === w.generalRateId).sectorId as string;
    for (const url of [
      `/v1/admin/rates/${w.generalRateId}`,
      `/v1/admin/sectors/${sector}`,
      `/v1/admin/venues/${detail.venueId}`,
      `/v1/admin/events/${w.eventId}/sessions/${detail.sessions[0].id}`,
    ]) {
      const res = await call(admin, 'DELETE', url);
      expect(res.statusCode, `${url} ${res.body}`).toBe(400);
    }
    expect((await call(cashier, 'DELETE', `/v1/admin/rates/${w.generalRateId}`)).statusCode).toBe(403);
  });
});

describe('permisos', () => {
  it('solo el administrador crea; el supervisor puede ver; los demás no entran', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const supervisor = await loginAs(w, 'supervisor');
    const cashier = await loginAs(w, 'cashier');
    expect((await call(admin, 'POST', '/v1/admin/venues', { name: 'Sede' })).statusCode).toBe(201);
    expect((await call(supervisor, 'POST', '/v1/admin/venues', { name: 'Sede' })).statusCode).toBe(403);
    expect((await call(supervisor, 'GET', '/v1/admin/venues')).statusCode).toBe(200);
    expect((await call(supervisor, 'GET', '/v1/admin/users')).statusCode).toBe(403);
    expect((await call(cashier, 'GET', '/v1/admin/venues')).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/venues' })).statusCode).toBe(401);
  });

  it('un administrador no ve ni toca datos de otro organizador', async () => {
    const a = await world();
    const b = await world();
    const adminA = await loginAs(a, 'admin');
    const adminB = await loginAs(b, 'admin');
    const { venue } = await buildVenue(a, adminA);
    const seenByB = (await call(adminB, 'GET', '/v1/admin/venues')).json().venues.map((v: { id: string }) => v.id);
    expect(seenByB).not.toContain(venue);
    expect((await call(adminB, 'POST', `/v1/admin/venues/${venue}/sectors`, { name: 'Intruso', capacity: 5 })).json().code).toBe(
      'NOT_FOUND',
    );
    const users = (await call(adminB, 'GET', '/v1/admin/users')).json().users as { document: string }[];
    expect(users.every((u) => [DOCS.cashier, DOCS.gate, DOCS.supervisor, DOCS.support, DOCS.admin].includes(u.document as never))).toBe(
      true,
    );
    expect(users).toHaveLength(5);
  });
});

describe('mensajes', () => {
  it('los errores de validación llegan en español', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const r = await call(admin, 'POST', '/v1/admin/venues', { name: '' });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).not.toMatch(/Too small|Invalid input|expected/i);
  });
});

describe('eventos y tarifas', () => {
  it('se configura un evento completo, se pone a la venta y se vende y valida de punta a punta', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const v = await buildVenue(w, admin);

    const created = await call(admin, 'POST', '/v1/admin/events', {
      venueId: v.venue,
      name: 'Festival',
      maxTicketsPerDocument: 4,
      sessions: [session(24, 30), session(48, 54)],
    });
    expect(created.statusCode).toBe(201);
    const eventId = created.json().id as string;

    // Sin tarifas no se puede vender.
    expect((await call(admin, 'PATCH', `/v1/admin/events/${eventId}`, { status: 'on_sale' })).json().detail).toMatch(/tarifa/);
    const rate = await call(admin, 'POST', `/v1/admin/events/${eventId}/rates`, {
      sectorId: v.general,
      stage: 'preventa',
      price: 80_000,
      quota: 60,
      sessionIdxs: [0, 1],
    });
    expect(rate.statusCode).toBe(201);
    expect((await call(admin, 'PATCH', `/v1/admin/events/${eventId}`, { status: 'on_sale' })).statusCode).toBe(200);

    const cashier = await loginAs(w, 'cashier');
    await call(cashier, 'POST', '/v1/shifts/open', { openingAmount: 0 });
    const catalog = (await call(cashier, 'GET', '/v1/catalog/sale')).json().events.find((e: { id: string }) => e.id === eventId);
    expect(catalog.rates).toEqual([{ id: rate.json().id, sectorName: 'General', stage: 'preventa', price: 80_000, available: 60 }]);

    const buyer = { name: 'Ana Gómez', document: '3841926' };
    const sale = await app.inject({
      method: 'POST',
      url: '/v1/sales',
      headers: { ...auth(cashier), 'idempotency-key': crypto.randomUUID() },
      payload: { eventId, buyer, items: [{ rateId: rate.json().id, holders: [buyer] }], payments: [{ method: 'cash', amount: 80_000 }] },
    });
    expect(sale.statusCode).toBe(201);

    // La puerta recién creada la acepta, en las dos fechas del evento.
    const gate = await loginAs(w, 'gate');
    const ctx = (await call(gate, 'GET', '/v1/sync/context')).json().events.find((e: { id: string }) => e.id === eventId);
    expect(ctx.sessions).toHaveLength(2);
    expect(ctx.checkpoints.map((c: { id: string }) => c.id)).toContain(v.gate);
    const scan = await call(gate, 'POST', '/v1/scans', {
      scanId: crypto.randomUUID(),
      qr: sale.json().tickets[0].qr,
      sessionId: ctx.sessions[1].id,
      checkpointId: v.gate,
    });
    expect(scan.json()).toMatchObject({ result: 'accepted', holder: 'Ana Gómez', sector: 'General' });
  });

  it('la suma de cupos no puede superar la capacidad del sector', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const v = await buildVenue(w, admin);
    const eventId = (await call(admin, 'POST', '/v1/admin/events', { venueId: v.venue, name: 'Show', sessions: [session(1, 3)] })).json()
      .id;
    const first = await call(admin, 'POST', `/v1/admin/events/${eventId}/rates`, {
      sectorId: v.general,
      stage: 'a',
      price: 1000,
      quota: 60,
      sessionIdxs: [0],
    });
    const over = await call(admin, 'POST', `/v1/admin/events/${eventId}/rates`, {
      sectorId: v.general,
      stage: 'b',
      price: 1000,
      quota: 50,
      sessionIdxs: [0],
    });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('CAPACITY_EXCEEDED');
    expect(
      (
        await call(admin, 'POST', `/v1/admin/events/${eventId}/rates`, {
          sectorId: v.general,
          stage: 'b',
          price: 1000,
          quota: 40,
          sessionIdxs: [0],
        })
      ).statusCode,
    ).toBe(201);
    // Ampliar la primera ya no cabe.
    expect((await call(admin, 'PATCH', `/v1/admin/rates/${first.json().id}`, { quota: 61 })).json().code).toBe('CAPACITY_EXCEEDED');
  });

  it('el administrador decide por evento si el nombre es obligatorio, y la venta lo respeta', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const cashier = await loginAs(w, 'cashier');
    await call(cashier, 'POST', '/v1/shifts/open', { openingAmount: 0 });
    const sellWith = async (name: string) => {
      const p = { name, document: '3841926' };
      return app.inject({
        method: 'POST',
        url: '/v1/sales',
        headers: { ...auth(cashier), 'idempotency-key': crypto.randomUUID() },
        payload: {
          eventId: w.eventId,
          buyer: p,
          items: [{ rateId: w.generalRateId, holders: [p] }],
          payments: [{ method: 'cash', amount: 50_000 }],
        },
      });
    };
    const catalog = async () =>
      (await call(cashier, 'GET', '/v1/catalog/sale')).json().events.find((e: { id: string }) => e.id === w.eventId);

    expect((await catalog()).requireHolderName).toBe(true);
    expect((await sellWith('')).statusCode).toBe(400);

    expect((await call(cashier, 'PATCH', `/v1/admin/events/${w.eventId}`, { requireHolderName: false })).statusCode).toBe(403);
    expect((await call(admin, 'PATCH', `/v1/admin/events/${w.eventId}`, { requireHolderName: false })).statusCode).toBe(200);
    expect((await call(admin, 'GET', `/v1/admin/events/${w.eventId}`)).json().requireHolderName).toBe(false);
    expect((await catalog()).requireHolderName).toBe(false);
    expect((await sellWith('')).statusCode).toBe(201);
    expect((await sellWith('asdf qwer')).statusCode).toBe(400); // si lo escribe, tiene que ser real
  });

  it('la cédula opcional no convive con comprobar el documento en la puerta', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const sector = `/v1/admin/events/${w.eventId}/sectors/${w.generalSectorId}`;
    expect((await call(admin, 'PUT', sector, { requireDocument: true })).statusCode).toBe(200);
    const blocked = await call(admin, 'PATCH', `/v1/admin/events/${w.eventId}`, { requireHolderDocument: false });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().detail).toMatch(/puerta/);
    expect((await call(admin, 'PUT', sector, { requireDocument: false })).statusCode).toBe(200);
    expect((await call(admin, 'PATCH', `/v1/admin/events/${w.eventId}`, { requireHolderDocument: false })).statusCode).toBe(200);
    expect((await call(admin, 'PUT', sector, { requireDocument: true })).statusCode).toBe(400);
  });

  it('no se baja el cupo por debajo de lo vendido y el precio nuevo no cambia lo ya vendido', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const cashier = await loginAs(w, 'cashier');
    await call(cashier, 'POST', '/v1/shifts/open', { openingAmount: 0 });
    const buyer = { name: 'Luis Pérez', document: '6159284' };
    const sale = await app.inject({
      method: 'POST',
      url: '/v1/sales',
      headers: { ...auth(cashier), 'idempotency-key': crypto.randomUUID() },
      payload: {
        eventId: w.eventId,
        buyer,
        items: [{ rateId: w.generalRateId, holders: [buyer, { name: 'Marta Díaz', document: '2468135' }] }],
        payments: [{ method: 'cash', amount: 100_000 }],
      },
    });
    expect(sale.statusCode).toBe(201);

    expect((await call(admin, 'PATCH', `/v1/admin/rates/${w.generalRateId}`, { quota: 1 })).json().detail).toMatch(/vendieron 2/);
    expect((await call(admin, 'PATCH', `/v1/admin/rates/${w.generalRateId}`, { price: 90_000, quota: 5 })).statusCode).toBe(200);
    const { rows } = await t.pool.query(`select price from tickets.ticket where order_id = $1`, [sale.json().orderId]);
    expect(rows.map((r) => Number(r.price))).toEqual([50_000, 50_000]);
    const catalog = (await call(cashier, 'GET', '/v1/catalog/sale'))
      .json()
      .events[0].rates.find((r: { id: string }) => r.id === w.generalRateId);
    expect(catalog).toMatchObject({ price: 90_000, available: 3 });
  });

  it('valida fechas, estados y pertenencia de sectores', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const v = await buildVenue(w, admin);
    const other = await buildVenue(w, admin);

    const reversed = await call(admin, 'POST', '/v1/admin/events', { venueId: v.venue, name: 'X', sessions: [session(5, 3)] });
    expect(reversed.statusCode).toBe(400);
    const eventId = (await call(admin, 'POST', '/v1/admin/events', { venueId: v.venue, name: 'Y', sessions: [session(1, 2)] })).json().id;

    // Sector de otra sede / fecha inexistente.
    expect(
      (
        await call(admin, 'POST', `/v1/admin/events/${eventId}/rates`, {
          sectorId: other.general,
          stage: 'a',
          price: 1,
          quota: 1,
          sessionIdxs: [0],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call(admin, 'POST', `/v1/admin/events/${eventId}/rates`, {
          sectorId: v.general,
          stage: 'a',
          price: 1,
          quota: 1,
          sessionIdxs: [3],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await call(admin, 'POST', `/v1/admin/venues/${v.venue}/checkpoints`, { name: 'P', sectorIds: [other.general] })).statusCode,
    ).toBe(400);
    expect((await call(admin, 'POST', '/v1/admin/events', { venueId: v.venue, name: 'Z', sessions: [] })).statusCode).toBe(400);

    await call(admin, 'POST', `/v1/admin/events/${eventId}/rates`, {
      sectorId: v.general,
      stage: 'a',
      price: 1,
      quota: 1,
      sessionIdxs: [0],
    });
    await call(admin, 'PATCH', `/v1/admin/events/${eventId}`, { status: 'closed' });
    expect((await call(admin, 'PATCH', `/v1/admin/events/${eventId}`, { status: 'on_sale' })).statusCode).toBe(400);
    expect((await call(admin, 'POST', `/v1/admin/events/${eventId}/sessions`, session(1, 2))).statusCode).toBe(400);

    const detail = (await call(admin, 'GET', `/v1/admin/events/${eventId}`)).json();
    expect(detail).toMatchObject({ name: 'Y', status: 'closed' });
    expect(detail.rates).toHaveLength(1);
    expect(detail.sectors.map((s: { name: string }) => s.name)).toEqual(['General', 'VIP']);
  });

  it('agrega fechas con posiciones consecutivas, hasta 16', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const v = await buildVenue(w, admin);
    const eventId = (await call(admin, 'POST', '/v1/admin/events', { venueId: v.venue, name: 'Largo', sessions: [session(1, 2)] })).json()
      .id;
    for (let i = 1; i < 16; i++)
      expect((await call(admin, 'POST', `/v1/admin/events/${eventId}/sessions`, session(i * 24, i * 24 + 3))).json().idx).toBe(i);
    expect((await call(admin, 'POST', `/v1/admin/events/${eventId}/sessions`, session(500, 503))).statusCode).toBe(400);
  });

  it('documento obligatorio por sector: la puerta recibe los 3 últimos dígitos y lo sabe al descargar', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const cashier = await loginAs(w, 'cashier');
    await call(cashier, 'POST', '/v1/shifts/open', { openingAmount: 0 });
    const buyer = { name: 'Ana Gómez', document: '3841926' };
    const sale = await app.inject({
      method: 'POST',
      url: '/v1/sales',
      headers: { ...auth(cashier), 'idempotency-key': crypto.randomUUID() },
      payload: {
        eventId: w.eventId,
        buyer,
        items: [{ rateId: w.generalRateId, holders: [buyer, { name: 'Luis Pérez', document: '6159284' }] }],
        payments: [{ method: 'cash', amount: 100_000 }],
      },
    });
    const [first, second] = sale.json().tickets;
    const gate = await loginAs(w, 'gate');
    const scan = (qr: string) =>
      call(gate, 'POST', '/v1/scans', { scanId: crypto.randomUUID(), qr, sessionId: w.sessionId, checkpointId: w.gateId });

    expect((await scan(first.qr)).json()).not.toHaveProperty('verifyDocument');
    expect(
      (await call(admin, 'PUT', `/v1/admin/events/${w.eventId}/sectors/${w.generalSectorId}`, { requireDocument: true })).statusCode,
    ).toBe(200);
    expect((await scan(second.qr)).json()).toMatchObject({ result: 'accepted', holder: 'Luis Pérez', verifyDocument: '284' });

    const snap = (await call(gate, 'GET', `/v1/sync/snapshot?checkpointId=${w.gateId}&sessionId=${w.sessionId}`)).json();
    expect(snap.requireDocumentSectorIds).toEqual([w.generalSectorId]);
    expect(
      (
        await verifyTicket(
          first.qr,
          new Map(
            snap.publicKeys.map((k: { keyId: number; publicKey: string }) => [k.keyId, new Uint8Array(Buffer.from(k.publicKey, 'base64'))]),
          ),
        )
      ).ok,
    ).toBe(true);
  });
});

describe('usuarios', () => {
  it('crea usuarios con las reglas de clave de cada rol y no deja repetir documento', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const make = (body: object) => call(admin, 'POST', '/v1/admin/users', body);

    expect((await make({ name: 'Caja 2', document: '8001', role: 'cashier', secret: 'corta' })).json().detail).toMatch(/8 caracteres/);
    expect((await make({ name: 'Puerta 2', document: '8002', role: 'gate', secret: 'abcd' })).json().detail).toMatch(/PIN/);
    expect((await make({ name: 'Puerta 2', document: '8002', role: 'gate', secret: '4455' })).statusCode).toBe(201);
    expect((await make({ name: 'Otra', document: '8002', role: 'gate', secret: '4455' })).json().code).toBe('DUPLICATE');
    expect(
      (
        await make({
          name: 'Vencida',
          document: '8003',
          role: 'gate',
          secret: '4455',
          expiresAt: new Date(Date.now() - HOUR).toISOString(),
        })
      ).statusCode,
    ).toBe(400);

    const login = (document: string, secret: string) =>
      app.inject({ method: 'POST', url: '/v1/auth/login', payload: { organizer: w.slug, document, secret } });
    expect((await login('8002', '4455')).statusCode).toBe(200);
    const listed = JSON.stringify((await call(admin, 'GET', '/v1/admin/users')).json());
    expect(listed).toContain('Puerta 2');
    expect(listed).not.toMatch(/hash|argon/i);
  });

  it('desactivar corta la sesión, no se puede desactivar a uno mismo y reiniciar la clave revoca sesiones', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const users = (await call(admin, 'GET', '/v1/admin/users')).json().users as { id: string; document: string }[];
    const id = (doc: string) => users.find((u) => u.document === doc)?.id ?? '';

    const cashier = await loginAs(w, 'cashier');
    expect((await call(cashier, 'GET', '/v1/auth/me')).statusCode).toBe(200);
    expect((await call(admin, 'PATCH', `/v1/admin/users/${id(DOCS.cashier)}`, { active: false })).statusCode).toBe(200);
    expect((await call(cashier, 'GET', '/v1/auth/me')).statusCode).toBe(401);
    expect((await call(admin, 'PATCH', `/v1/admin/users/${id(DOCS.cashier)}`, { active: true })).statusCode).toBe(200);

    expect((await call(admin, 'PATCH', `/v1/admin/users/${id(DOCS.admin)}`, { active: false })).statusCode).toBe(403);

    const gate = await loginAs(w, 'gate');
    expect((await call(admin, 'POST', `/v1/admin/users/${id(DOCS.gate)}/reset-secret`, { secret: 'abc' })).statusCode).toBe(400); // un PIN debe ser numérico
    expect((await call(admin, 'POST', `/v1/admin/users/${id(DOCS.gate)}/reset-secret`, { secret: '9090' })).statusCode).toBe(204);
    expect((await call(gate, 'GET', '/v1/auth/me')).statusCode).toBe(401);
    const old = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: w.slug, document: DOCS.gate, secret: SECRETS.gate },
    });
    const fresh = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: w.slug, document: DOCS.gate, secret: '9090' },
    });
    expect([old.statusCode, fresh.statusCode]).toEqual([401, 200]);
  });

  it('todo cambio administrativo queda en la auditoría', async () => {
    const w = await world();
    const admin = await loginAs(w, 'admin');
    const v = await buildVenue(w, admin);
    await call(admin, 'POST', '/v1/admin/users', { name: 'Nuevo', document: '9001', role: 'support', secret: 'clave-larga-1' });
    const { rows } = await t.pool.query(`select action from audit.log where organizer_id = $1 order by at`, [w.organizerId]);
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['venue.created', 'sector.created', 'checkpoint.created', 'user.created']),
    );
    expect(v.gate).toBeTruthy();
  });
});
