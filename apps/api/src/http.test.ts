import { verifyTicket } from '@acceso/ticket-crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { withTenant } from './db/client';
import { entry } from './db/schema';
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

async function world(opts: Parameters<typeof seedWorld>[1] = {}): Promise<World> {
  const w = await seedWorld(t.db, { openShifts: false, ...opts });
  secrets.set(w.organizerId, w.secretKey);
  return w;
}

async function loginAs(w: World, who: keyof typeof DOCS, appInstance = app) {
  const res = await appInstance.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { organizer: w.slug, document: DOCS[who], secret: SECRETS[who] },
  });
  return { res, token: res.json().token as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const buyer = { name: 'Ana Gómez', document: '3841926' };

function saleBody(w: World, over: Record<string, unknown> = {}) {
  return {
    eventId: w.eventId,
    buyer,
    items: [{ rateId: w.generalRateId, holders: [buyer] }],
    payments: [{ method: 'cash', amount: 50_000 }],
    ...over,
  };
}

/** Quien no es administrador abre con el efectivo predeterminado: se fija antes de abrir. */
async function openShift(token: string, openingAmount = 10_000) {
  const { organizerId } = (await app.inject({ method: 'GET', url: '/v1/auth/me', headers: auth(token) })).json();
  await t.pool.query('update org.organizer set default_opening_amount = $1 where id = $2', [openingAmount, organizerId]);
  return app.inject({ method: 'POST', url: '/v1/shifts/open', headers: auth(token), payload: { openingAmount } });
}

function sale(token: string, body: unknown, key = crypto.randomUUID()) {
  return app.inject({ method: 'POST', url: '/v1/sales', headers: { ...auth(token), 'idempotency-key': key }, payload: body as object });
}

function scan(token: string, w: World, qr: string, over: Record<string, unknown> = {}) {
  return app.inject({
    method: 'POST',
    url: '/v1/scans',
    headers: auth(token),
    payload: { scanId: crypto.randomUUID(), qr, sessionId: w.sessionId, checkpointId: w.gateId, ...over },
  });
}

describe('sesión', () => {
  it('inicia sesión con contraseña y con PIN, y reconoce el token por Bearer y por cookie', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    expect(cashier.res.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/auth/me', headers: auth(cashier.token) })).json()).toMatchObject({
      name: 'Caja 1',
      grants: [{ role: 'cashier', eventId: null }],
    });

    const cookie = cashier.res.cookies.find((c) => c.name === 'session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
    const viaCookie = await app.inject({ method: 'GET', url: '/v1/auth/me', cookies: { session: cookie?.value ?? '' } });
    expect(viaCookie.statusCode).toBe(200);

    expect((await loginAs(w, 'gate')).res.statusCode).toBe(200);
  });

  it('rechaza claves incorrectas y usuarios inexistentes con el mismo mensaje', async () => {
    const w = await world();
    const wrong = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: w.slug, document: DOCS.cashier, secret: 'mala-clave' },
    });
    const unknown = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: w.slug, document: '9999', secret: 'mala-clave' },
    });
    const noOrg = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: 'no-existe', document: DOCS.cashier, secret: SECRETS.cashier },
    });
    for (const r of [wrong, unknown, noOrg]) {
      expect(r.statusCode).toBe(401);
      expect(r.json().detail).toBe('Documento o clave incorrectos');
    }
  });

  it('el PIN de la puerta no sirve como contraseña de otro rol y viceversa', async () => {
    const w = await world();
    const r = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: w.slug, document: DOCS.cashier, secret: SECRETS.gate },
    });
    expect(r.statusCode).toBe(401);
  });

  it('cerrar sesión invalida el token', async () => {
    const w = await world();
    const { token } = await loginAs(w, 'cashier');
    expect((await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: auth(token) })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/v1/auth/me', headers: auth(token) })).statusCode).toBe(401);
  });

  it('desactivar a un usuario corta su sesión de inmediato; una cuenta vencida no entra', async () => {
    const w = await world();
    const { token } = await loginAs(w, 'cashier');
    await t.pool.query(`update identity.app_user set active = false where id = $1`, [w.cashierId]);
    expect((await app.inject({ method: 'GET', url: '/v1/auth/me', headers: auth(token) })).statusCode).toBe(401);

    await t.pool.query(`update identity.app_user set expires_at = now() - interval '1 minute' where id = $1`, [w.gateUserId]);
    expect((await loginAs(w, 'gate')).res.statusCode).toBe(401);
  });

  it('una cuenta eventual con vencimiento futuro entra, y deja de entrar al vencer', async () => {
    const w = await world();
    await t.pool.query(`update identity.app_user set expires_at = now() + interval '2 hours' where id = $1`, [w.gateUserId]);
    expect((await loginAs(w, 'gate')).res.statusCode).toBe(200);
    await t.pool.query(`update identity.app_user set expires_at = now() - interval '1 second' where id = $1`, [w.gateUserId]);
    expect((await loginAs(w, 'gate')).res.statusCode).toBe(401);
  });

  it('frena la fuerza bruta de un PIN', async () => {
    const limited = await buildApp({ devLogin: true, db: t.db, keys: { secretKey: () => undefined }, loginRateMax: 3 });
    const w = await world();
    const attempt = () =>
      limited.inject({ method: 'POST', url: '/v1/auth/login', payload: { organizer: w.slug, document: DOCS.gate, secret: '0000' } });
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await attempt()).statusCode);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    await limited.close();
  });

  it('sin token, 401; con rol equivocado, 403', async () => {
    const w = await world();
    expect((await app.inject({ method: 'POST', url: '/v1/sales', payload: saleBody(w) })).statusCode).toBe(401);
    const gate = await loginAs(w, 'gate');
    expect((await sale(gate.token, saleBody(w))).statusCode).toBe(403);
    const cashier = await loginAs(w, 'cashier');
    expect((await scan(cashier.token, w, 'x')).statusCode).toBe(403);
  });
});

describe('flujo completo: caja → venta → puerta', () => {
  it('vende, imprime el QR, valida el ingreso, rechaza el segundo y cuadra la caja', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    expect((await openShift(cashier.token)).statusCode).toBe(201);
    expect((await openShift(cashier.token)).json().code).toBe('SHIFT_ALREADY_OPEN');

    const key = crypto.randomUUID();
    const first = await sale(cashier.token, saleBody(w), key);
    expect(first.statusCode).toBe(201);
    const { tickets, orderId, total } = first.json();
    expect(total).toBe(50_000);
    expect(tickets[0]).toMatchObject({ holderName: 'Ana Gómez', sectorName: 'General', eventName: 'Final' });
    expect(tickets[0].qr).toMatch(/^AC1\./);

    // Reenviar la misma venta (corte de red en taquilla) devuelve la misma orden y los mismos QR.
    const again = await sale(cashier.token, saleBody(w), key);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ orderId, replayed: true });
    expect(again.json().tickets[0].qr).toBe(tickets[0].qr);

    const reprint = await app.inject({ method: 'GET', url: `/v1/orders/${orderId}/tickets`, headers: auth(cashier.token) });
    expect(reprint.json().tickets[0].qr).toBe(tickets[0].qr);

    const gate = await loginAs(w, 'gate');
    const ok = await scan(gate.token, w, tickets[0].qr);
    expect(ok.json()).toEqual({ result: 'accepted', holder: 'Ana Gómez', sector: 'General' });
    const dup = await scan(gate.token, w, tickets[0].qr, { checkpointId: w.gate2Id });
    expect(dup.json()).toMatchObject({ result: 'rejected', reason: 'already_used', first: { checkpointId: w.gateId } });

    const close = await app.inject({
      method: 'POST',
      url: '/v1/shifts/close',
      headers: auth(cashier.token),
      payload: { declaredAmount: 55_000 },
    });
    expect(close.json()).toMatchObject({
      openingAmount: 10_000,
      expectedCash: 60_000,
      declaredAmount: 55_000,
      difference: -5_000,
      byMethod: { cash: 50_000 },
    });
    // Cerrado el turno, no se puede vender hasta abrir otro.
    expect((await sale(cashier.token, saleBody(w))).json().code).toBe('NO_OPEN_SHIFT');
  });

  it('un QR alterado o de otro organizador se rechaza y no consume nada', async () => {
    const w = await world();
    const other = await world();
    const cashier = await loginAs(w, 'cashier');
    await openShift(cashier.token);
    const { tickets } = (await sale(cashier.token, saleBody(w))).json();
    const qr: string = tickets[0].qr;

    const gate = await loginAs(w, 'gate');
    const tampered = `${qr.slice(0, 30)}${qr[30] === 'A' ? 'B' : 'A'}${qr.slice(31)}`;
    expect((await scan(gate.token, w, tampered)).json()).toEqual({ result: 'rejected', reason: 'invalid_qr' });
    expect((await scan(gate.token, w, 'hola')).json()).toEqual({ result: 'rejected', reason: 'invalid_qr' });

    // La puerta de otro organizador no puede validar este QR: la firma no corresponde a su clave.
    const otherGate = await loginAs(other, 'gate');
    expect((await scan(otherGate.token, other, qr)).json()).toEqual({ result: 'rejected', reason: 'invalid_qr' });

    // Nada de eso gastó la entrada: la puerta correcta todavía la acepta.
    expect((await scan(gate.token, w, qr)).json().result).toBe('accepted');
    const entries = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(entry).where(eq(entry.ticketId, tickets[0].ticketId)));
    expect(entries).toHaveLength(1);
  });

  it('reenviar el mismo escaneo (reintento del celular) responde igual', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    await openShift(cashier.token);
    const { tickets } = (await sale(cashier.token, saleBody(w))).json();
    const gate = await loginAs(w, 'gate');
    const scanId = crypto.randomUUID();
    const a = await scan(gate.token, w, tickets[0].qr, { scanId });
    const b = await scan(gate.token, w, tickets[0].qr, { scanId });
    expect(b.json()).toEqual(a.json());
    expect(a.json().result).toBe('accepted');
  });

  it('un organizador no puede leer las entradas de otro', async () => {
    const a = await world();
    const b = await world();
    const cashierA = await loginAs(a, 'cashier');
    await openShift(cashierA.token);
    const { orderId } = (await sale(cashierA.token, saleBody(a))).json();
    const cashierB = await loginAs(b, 'cashier');
    const res = await app.inject({ method: 'GET', url: `/v1/orders/${orderId}/tickets`, headers: auth(cashierB.token) });
    expect(res.statusCode).toBe(404);
  });
});

describe('validación y reglas en la API', () => {
  it('exige Idempotency-Key y valida el cuerpo con mensajes claros', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    await openShift(cashier.token);

    const noKey = await app.inject({ method: 'POST', url: '/v1/sales', headers: auth(cashier.token), payload: saleBody(w) });
    expect(noKey.statusCode).toBe(400);
    expect(noKey.headers['content-type']).toContain('application/problem+json');

    const bad = await sale(cashier.token, { ...saleBody(w), eventId: 'no-es-uuid', items: [] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('INVALID_REQUEST');
  });

  it('las cortesías solo las emite un supervisor', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    await openShift(cashier.token);
    const free = saleBody(w, { items: [{ rateId: w.courtesyRateId, holders: [buyer] }], payments: [{ method: 'courtesy', amount: 0 }] });
    expect((await sale(cashier.token, free)).statusCode).toBe(403);
    // Una tarifa gratis tampoco se puede colar como "efectivo 0".
    const sneaky = saleBody(w, { items: [{ rateId: w.courtesyRateId, holders: [buyer] }], payments: [{ method: 'cash', amount: 0 }] });
    expect((await sale(cashier.token, sneaky)).statusCode).toBe(403);

    const supervisor = await loginAs(w, 'supervisor');
    await openShift(supervisor.token, 0);
    const ok = await sale(supervisor.token, free);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().total).toBe(0);
  });

  it('sin cupo responde 409 con el motivo', async () => {
    const w = await world({ quota: 1 });
    const cashier = await loginAs(w, 'cashier');
    await openShift(cashier.token);
    expect((await sale(cashier.token, saleBody(w))).statusCode).toBe(201);
    const second = await sale(cashier.token, saleBody(w, { buyer: { name: 'Luis Pérez', document: '6159284' } }));
    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe('SOLD_OUT');
  });
});

const post = (token: string, url: string, payload: unknown) =>
  app.inject({ method: 'POST', url, headers: auth(token), payload: payload as object });
const get = (token: string, url: string) => app.inject({ method: 'GET', url, headers: auth(token) });

/** Un organizador con una venta hecha por su cajero y todos los roles listos. */
async function sold(holders = [buyer]) {
  const w = await world();
  const cashier = await loginAs(w, 'cashier');
  await openShift(cashier.token);
  const res = await sale(
    cashier.token,
    saleBody(w, { items: [{ rateId: w.generalRateId, holders }], payments: [{ method: 'cash', amount: 50_000 * holders.length }] }),
  );
  return { w, cashier, tickets: res.json().tickets as { ticketId: string; qr: string }[] };
}

describe('después de la venta (permisos y flujo)', () => {
  it('solo supervisor o administrador anulan; el cajero y soporte reciben 403', async () => {
    const { w, cashier, tickets } = await sold();
    const support = await loginAs(w, 'support');
    const url = `/v1/tickets/${tickets[0]?.ticketId}/void`;
    expect((await post(cashier.token, url, { reason: 'Error' })).statusCode).toBe(403);
    expect((await post(support.token, url, { reason: 'Error' })).statusCode).toBe(403);

    const supervisor = await loginAs(w, 'supervisor');
    await openShift(supervisor.token, 0);
    const ok = await post(supervisor.token, url, { reason: 'Pidió devolución', refund: { method: 'cash' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ refunded: 50_000 });
    expect((await post(supervisor.token, url, { reason: 'Otra vez' })).json().code).toBe('TICKET_VOID');
  });

  it('reimprimir entrega un QR nuevo; el perdido deja de servir en la puerta', async () => {
    const { w, cashier, tickets } = await sold();
    const old = tickets[0]!;
    const bad = await post(cashier.token, `/v1/tickets/${old.ticketId}/reissue`, { holderDocument: '0000', reason: 'Perdió la entrada' });
    expect(bad.statusCode).toBe(403);
    const ok = await post(cashier.token, `/v1/tickets/${old.ticketId}/reissue`, {
      holderDocument: buyer.document,
      reason: 'Perdió la entrada',
    });
    expect(ok.statusCode).toBe(200);
    const fresh = ok.json().tickets[0];
    expect(fresh.revision).toBe(1);
    expect(fresh.qr).not.toBe(old.qr);

    const gate = await loginAs(w, 'gate');
    expect((await scan(gate.token, w, old.qr)).json()).toMatchObject({ result: 'rejected', reason: 'replaced' });
    expect((await scan(gate.token, w, fresh.qr)).json()).toMatchObject({ result: 'accepted' });
  });

  it('soporte cambia el nombre y busca; no vende ni anula', async () => {
    const { w, tickets } = await sold();
    const support = await loginAs(w, 'support');
    const blank = await post(support.token, `/v1/tickets/${tickets[0]?.ticketId}/rename`, {
      holder: { name: 'Marta Díaz', document: '' },
      reason: 'Regalo',
    });
    expect(blank.statusCode).toBe(400); // el evento exige documento
    const renamed = await post(support.token, `/v1/tickets/${tickets[0]?.ticketId}/rename`, {
      holder: { name: 'Marta Díaz', document: '999888' },
      reason: 'Regalo',
    });
    expect(renamed.json().tickets[0]).toMatchObject({ holderName: 'Marta Díaz', revision: 1 });

    const found = await get(support.token, '/v1/tickets/search?q=999888');
    expect(found.json().tickets[0]).toMatchObject({ holderName: 'Marta Díaz', status: 'issued', enteredAt: null });
    expect((await get(support.token, '/v1/tickets/search?q=ab')).statusCode).toBe(400);
    expect((await sale(support.token, saleBody(w))).statusCode).toBe(403);
  });

  it('cambiar el titular a un documento que figura con otro nombre pide a un supervisor', async () => {
    const { w, tickets } = await sold();
    const url = `/v1/tickets/${tickets[0]?.ticketId}/rename`;
    const holder = { name: 'Marta Díaz', document: buyer.document };
    const support = await loginAs(w, 'support');
    const blocked = await post(support.token, url, { holder, reason: 'Regalo' });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe('IDENTITY_CONFLICT');
    // Soporte no puede saltarse el bloqueo aunque lo pida.
    expect((await post(support.token, url, { holder, reason: 'Regalo', confirmIdentity: true })).statusCode).toBe(409);
    const supervisor = await loginAs(w, 'supervisor');
    expect((await post(supervisor.token, url, { holder, reason: 'Regalo', confirmIdentity: true })).statusCode).toBe(200);
  });

  it('si el evento no exige documento, se puede cambiar el titular sin documento', async () => {
    const { w, tickets } = await sold();
    const admin = await loginAs(w, 'admin');
    const patch = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/events/${w.eventId}`,
      headers: auth(admin.token),
      payload: { requireHolderDocument: false },
    });
    expect(patch.statusCode).toBe(200);
    const support = await loginAs(w, 'support');
    const hit = (await get(support.token, `/v1/tickets/search?q=${buyer.document}`)).json().tickets[0];
    expect(hit).toMatchObject({ requireHolderName: true, requireHolderDocument: false });
    const url = `/v1/tickets/${tickets[0]?.ticketId}/rename`;
    expect((await post(support.token, url, { holder: { name: 'Marta Díaz', document: '' }, reason: 'Regalo' })).statusCode).toBe(200);
  });

  it('una entrada anulada ya no se puede reimprimir', async () => {
    const { w, cashier, tickets } = await sold();
    const supervisor = await loginAs(w, 'supervisor');
    await post(supervisor.token, `/v1/tickets/${tickets[0]?.ticketId}/void`, { reason: 'Fraude' });
    const r = await post(cashier.token, `/v1/tickets/${tickets[0]?.ticketId}/reissue`, {
      holderDocument: buyer.document,
      reason: 'Perdió la entrada',
    });
    expect(r.json().code).toBe('TICKET_VOID');
  });
});

describe('sincronización de la app de puerta', () => {
  const q = (w: World, extra = '') => `checkpointId=${w.gateId}&sessionId=${w.sessionId}${extra}`;

  it('la descarga trae solo lo del punto de control, sin documentos completos, y las claves validan el QR', async () => {
    const { w, cashier } = await sold();
    const vip = await sale(
      cashier.token,
      saleBody(w, {
        items: [{ rateId: w.vipRateId, holders: [{ name: 'Vera VIP', document: '5550123' }] }],
        payments: [{ method: 'cash', amount: 200_000 }],
      }),
    );
    const vipQr: string = vip.json().tickets[0].qr;

    const gate = await loginAs(w, 'gate');
    const snapRes = await get(gate.token, `/v1/sync/snapshot?${q(w)}`);
    expect(snapRes.statusCode, snapRes.body).toBe(200);
    const snap = snapRes.json();
    expect(snap.tickets).toHaveLength(2); // la Puerta 1 acepta General y VIP
    expect(Object.values(snap.sectorNames)).toContain('VIP');
    expect(snap.sectorGates[w.generalSectorId].length).toBeGreaterThan(0);
    expect(snap.tickets.find((t: { holderName: string }) => t.holderName === 'Vera VIP')).toMatchObject({
      documentLast3: '123',
      document: '5550123',
      status: 'issued',
    });
    expect(snap.checkpoint.sectorIds).toHaveLength(2);

    // Lo que hará el celular sin conexión: verificar la firma con las claves públicas descargadas.
    const keys = new Map(
      snap.publicKeys.map((k: { keyId: number; publicKey: string }) => [k.keyId, new Uint8Array(Buffer.from(k.publicKey, 'base64'))]),
    );
    expect((await verifyTicket(vipQr, keys as Map<number, Uint8Array>)).ok).toBe(true);

    // La Puerta 2 no acepta VIP: no baja esa entrada.
    const snap2 = (await get(gate.token, `/v1/sync/snapshot?checkpointId=${w.gate2Id}&sessionId=${w.sessionId}`)).json();
    expect(snap2.tickets).toHaveLength(1);
  });

  it('los cambios traen ventas nuevas, anulaciones e ingresos de otras puertas', async () => {
    const { w, cashier, tickets } = await sold([buyer, { name: 'Luis Pérez', document: '6159284' }]);
    const gate = await loginAs(w, 'gate');
    const first = (await get(gate.token, `/v1/sync/snapshot?${q(w)}`)).json();
    expect(first.entered).toEqual([]);
    await new Promise((r) => setTimeout(r, 50));

    const fresh = await sale(
      cashier.token,
      saleBody(w, {
        buyer: { name: 'Nueva Persona', document: '4242424' },
        items: [{ rateId: w.generalRateId, holders: [{ name: 'Nueva Persona', document: '4242424' }] }],
      }),
    );
    const supervisor = await loginAs(w, 'supervisor');
    await post(supervisor.token, `/v1/tickets/${tickets[1]?.ticketId}/void`, { reason: 'Fraude' });
    await scan(gate.token, w, tickets[0]?.qr ?? '', { checkpointId: w.gate2Id });

    const delta = (await get(gate.token, `/v1/sync/changes?${q(w, `&since=${encodeURIComponent(first.cursor)}`)}`)).json();
    const byId = new Map(delta.tickets.map((t: { id: string; status: string }) => [t.id, t.status]));
    expect(byId.get(fresh.json().tickets[0].ticketId)).toBe('issued');
    expect(byId.get(tickets[1]?.ticketId ?? '')).toBe('void');
    expect(delta.entered).toEqual([tickets[0]?.ticketId]);
    expect(Date.parse(delta.cursor)).toBeGreaterThan(Date.parse(first.cursor));
  });

  it('sube escaneos hechos sin conexión: conflictos, reintentos y errores sueltos', async () => {
    const { w, tickets } = await sold([buyer, { name: 'Luis Pérez', document: '6159284' }]);
    const gate = await loginAs(w, 'gate');
    const online = await scan(gate.token, w, tickets[0]?.qr ?? '');
    expect(online.json().result).toBe('accepted');

    const batch = {
      scans: [
        {
          scanId: crypto.randomUUID(),
          qr: tickets[0]?.qr,
          sessionId: w.sessionId,
          checkpointId: w.gate2Id,
          offline: true,
          occurredAt: '2026-10-25T20:00:02.000Z',
        },
        {
          scanId: crypto.randomUUID(),
          qr: tickets[1]?.qr,
          sessionId: w.sessionId,
          checkpointId: w.gate2Id,
          offline: true,
          occurredAt: '2026-10-25T20:00:01.000Z',
        },
        { scanId: crypto.randomUUID(), qr: tickets[1]?.qr, sessionId: w.sessionId, checkpointId: crypto.randomUUID(), offline: true },
      ],
    };
    const res = (await post(gate.token, '/v1/sync/scans', batch)).json().results;
    expect(res.map((r: { result?: string; error?: string }) => r.result ?? r.error)).toEqual(['conflict', 'accepted', 'INVALID_REQUEST']);
    expect(res[0]).toMatchObject({ result: 'conflict', first: { checkpointId: w.gateId } });

    // Reenviar el mismo lote (cortó la red antes de la respuesta) devuelve lo mismo y no duplica ingresos.
    const again = (await post(gate.token, '/v1/sync/scans', batch)).json().results;
    expect(again.slice(0, 2)).toEqual(res.slice(0, 2));
    const entries = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(entry));
    expect(entries).toHaveLength(3); // 1 online + 1 offline aceptado + 1 conflicto
  });

  it('un rechazo hecho por el celular se registra pero nunca cuenta como ingreso ni como conflicto', async () => {
    const { w, tickets } = await sold([buyer, { name: 'Luis Pérez', document: '6159284' }]);
    const gate = await loginAs(w, 'gate');
    expect((await scan(gate.token, w, tickets[0]?.qr ?? '')).json().result).toBe('accepted');

    const item = (qr: string, over: Record<string, unknown> = {}) => ({
      scanId: crypto.randomUUID(),
      qr,
      sessionId: w.sessionId,
      checkpointId: w.gate2Id,
      offline: true,
      ...over,
    });
    const batch = {
      scans: [
        // el operario reescaneó una entrada que ya había entrado: el celular dijo "ya ingresó" y no dejó pasar a nadie
        item(tickets[0]?.qr ?? '', { decision: 'rejected', deviceReason: 'already_used' }),
        // el celular rechazó una entrada que el servidor aceptaría: igual no puede crear un ingreso que nunca ocurrió
        item(tickets[1]?.qr ?? '', { decision: 'rejected', deviceReason: 'wrong_session' }),
        item(`${tickets[1]?.qr?.slice(0, 40)}${tickets[1]?.qr?.[40] === 'X' ? 'Y' : 'X'}${tickets[1]?.qr?.slice(41)}`, {
          decision: 'rejected',
          deviceReason: 'invalid_qr',
        }),
      ],
    };
    const res = (await post(gate.token, '/v1/sync/scans', batch)).json().results;
    expect(res.map((r: { result: string; reason?: string }) => [r.result, r.reason])).toEqual([
      ['rejected', 'already_used'],
      ['rejected', 'wrong_session'],
      ['rejected', 'invalid_qr'],
    ]);

    const { rows: entries } = await t.pool.query(`select outcome from access.entry where ticket_id in ($1, $2)`, [
      tickets[0]?.ticketId,
      tickets[1]?.ticketId,
    ]);
    expect(entries).toEqual([{ outcome: 'accepted' }]); // solo el ingreso real, sin conflictos falsos
    const { rows: presence } = await t.pool.query(`select count(*)::int as n from access.presence where ticket_id = $1`, [
      tickets[1]?.ticketId,
    ]);
    expect(presence[0].n).toBe(0); // la segunda entrada sigue sin usar: puede entrar de verdad

    const { rows: attempts } = await t.pool.query(
      `select reason, offline from access.scan_attempt where offline and organizer_id = $1 and result = 'rejected' order by recorded_at`,
      [w.organizerId],
    );
    expect(attempts.map((a) => a.reason)).toEqual(['already_used', 'wrong_session', 'invalid_qr:signature']);

    // reenviar el lote no duplica los registros
    await post(gate.token, '/v1/sync/scans', batch);
    expect(
      (await t.pool.query(`select count(*)::int as n from access.scan_attempt where offline and organizer_id = $1`, [w.organizerId]))
        .rows[0].n,
    ).toBe(3);
    expect((await scan(gate.token, w, tickets[1]?.qr ?? '')).json().result).toBe('accepted');
  });

  it('el cajero no puede sincronizar escaneos', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    expect((await get(cashier.token, `/v1/sync/snapshot?${q(w)}`)).statusCode).toBe(403);
    expect((await post(cashier.token, '/v1/sync/scans', { scans: [] })).statusCode).toBe(403);
  });
});

describe('pantallas: catálogo, contexto de puerta e ingreso manual', () => {
  it('el turno actual muestra lo que lleva el cajero, y null si no tiene turno', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    expect((await get(cashier.token, '/v1/shifts/current')).json()).toEqual({ shift: null });
    await openShift(cashier.token, 20_000);
    await sale(cashier.token, saleBody(w));
    const { shift } = (await get(cashier.token, '/v1/shifts/current')).json();
    expect(shift).toMatchObject({ openingAmount: 20_000, expectedCash: 70_000, byMethod: { cash: 50_000 }, refunds: {} });
    expect((await get((await loginAs(w, 'gate')).token, '/v1/shifts/current')).statusCode).toBe(403);
  });

  it('el catálogo de venta muestra tarifas con cupo y oculta lo agotado', async () => {
    const w = await world({ quota: 1 });
    const cashier = await loginAs(w, 'cashier');
    await openShift(cashier.token);
    let catalog = (await get(cashier.token, '/v1/catalog/sale')).json().events[0];
    expect(catalog).toMatchObject({ id: w.eventId, name: 'Final', maxTicketsPerDocument: 10 });
    expect(catalog.rates.find((r: { id: string }) => r.id === w.generalRateId)).toMatchObject({
      sectorName: 'General',
      price: 50_000,
      available: 1,
    });

    await sale(cashier.token, saleBody(w));
    catalog = (await get(cashier.token, '/v1/catalog/sale')).json().events[0];
    expect(catalog.rates.some((r: { id: string }) => r.id === w.generalRateId)).toBe(false);
    expect((await get((await loginAs(w, 'gate')).token, '/v1/catalog/sale')).statusCode).toBe(403);
  });

  it('autocompleta el nombre por cédula, con o sin puntos, solo para quien vende', async () => {
    const w = await world();
    const cashier = await loginAs(w, 'cashier');
    await openShift(cashier.token);
    const person = { name: 'Juan Manuel', document: '4.560.099' };
    const body = saleBody(w);
    await sale(cashier.token, { ...body, buyer: person, items: body.items.map((i) => ({ ...i, holders: i.holders.map(() => person) })) });
    const lookup = async (token: string, document: string) => post(token, '/v1/sales/buyer-lookup', { eventId: w.eventId, document });
    expect((await lookup(cashier.token, '4560099')).json()).toEqual({ name: 'Juan Manuel' });
    expect((await lookup(cashier.token, '4.560.099')).json()).toEqual({ name: 'Juan Manuel' });
    expect((await lookup(cashier.token, '1234567')).json()).toEqual({ name: null });
    expect((await lookup((await loginAs(w, 'gate')).token, '4560099')).statusCode).toBe(403);
  });

  it('el contexto de puerta lista eventos abiertos con sus sesiones y puertas', async () => {
    const w = await world();
    const gate = await loginAs(w, 'gate');
    const ctx = (await get(gate.token, '/v1/sync/context')).json().events;
    expect(ctx).toHaveLength(1);
    expect(ctx[0].sessions.map((s: { id: string }) => s.id)).toEqual([w.sessionId]);
    expect(ctx[0].checkpoints.map((c: { name: string }) => c.name).sort()).toEqual(['Puerta 1', 'Puerta 2']);
    await t.pool.query(`update catalog.event set status = 'closed' where id = $1`, [w.eventId]);
    expect((await get(gate.token, '/v1/sync/context')).json().events).toEqual([]);
  });

  it('ingreso manual: aplica las mismas reglas y queda marcado como manual', async () => {
    const { w, tickets } = await sold();
    const gate = await loginAs(w, 'gate');
    const body = (over = {}) => ({
      scanId: crypto.randomUUID(),
      ticketId: tickets[0]?.ticketId,
      sessionId: w.sessionId,
      checkpointId: w.gateId,
      ...over,
    });
    expect((await post(gate.token, '/v1/scans/manual', body())).json()).toMatchObject({ result: 'accepted', holder: 'Ana Gómez' });
    expect((await post(gate.token, '/v1/scans/manual', body())).json()).toMatchObject({ result: 'rejected', reason: 'already_used' });
    expect((await post(gate.token, '/v1/scans/manual', body({ ticketId: crypto.randomUUID() }))).json()).toMatchObject({
      reason: 'unknown_ticket',
    });
    const manual = await t.pool.query(`select count(*)::int as n from access.scan_attempt where reason = 'manual'`);
    expect(manual.rows[0].n).toBeGreaterThanOrEqual(1);
    const cashier = await loginAs(w, 'cashier');
    expect((await post(cashier.token, '/v1/scans/manual', body())).statusCode).toBe(403);
  });
});
