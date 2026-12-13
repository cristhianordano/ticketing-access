import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { toCsv } from './modules/reports';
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
const call = (token: string, method: 'GET' | 'POST', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...auth(token), ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });

async function login(w: World, document: string, secret: string) {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { organizer: w.slug, document, secret } });
  return res.json().token as string;
}
const loginAs = (w: World, who: keyof typeof DOCS) => login(w, DOCS[who], SECRETS[who]);

const person = (name: string, doc: string) => ({ name, document: doc });
let seq = 0;

interface Scenario {
  w: World;
  tokens: { admin: string; cashier: string; supervisor: string; gate: string; auditor: string; external: string };
  tickets: Record<string, { ticketId: string; qr: string }>;
}
let sc: Scenario;

/**
 * Evento de ejemplo:
 *  A, B, C (General) y D (VIP) vendidas por el cajero en efectivo; E (cortesía) por el supervisor; F (General) vendida y luego
 *  anulada con devolución en efectivo. Puerta 1 deja pasar A, B, D y C (manual). A se repite en la Puerta 2 (rechazada),
 *  B se sube sin conexión desde la Puerta 2 (conflicto) y se escanea un QR falso. E se anula sin devolver dinero.
 */
beforeAll(async () => {
  const w = await seedWorld(t.db, { openShifts: false, quota: 20, maxPerDocument: 20 });
  secrets.set(w.organizerId, w.secretKey);
  const admin = await loginAs(w, 'admin');
  for (const [role, document] of [
    ['auditor', '9101'],
    ['external_organizer', '9102'],
  ] as const) {
    await call(admin, 'POST', '/v1/admin/users', { name: role, document, role, secret: 'clave-larga-1' });
  }
  // El organizador externo solo ve los eventos que se le asignan.
  await t.pool.query(
    `insert into identity.role_assignment (id, organizer_id, user_id, role, event_id)
     select gen_random_uuid(), organizer_id, id, 'external_organizer', $1 from identity.app_user where organizer_id = $2 and document = '9102'`,
    [w.eventId, w.organizerId],
  );
  const tokens = {
    admin,
    cashier: await loginAs(w, 'cashier'),
    supervisor: await loginAs(w, 'supervisor'),
    gate: await loginAs(w, 'gate'),
    auditor: await login(w, '9101', 'clave-larga-1'),
    external: await login(w, '9102', 'clave-larga-1'),
  };
  await call(tokens.cashier, 'POST', '/v1/shifts/open', { openingAmount: 0 });
  await call(tokens.supervisor, 'POST', '/v1/shifts/open', { openingAmount: 0 });

  const sell = async (token: string, rateId: string, holder: { name: string; document: string }, amount: number, method = 'cash') => {
    const res = await call(
      token,
      'POST',
      '/v1/sales',
      {
        eventId: w.eventId,
        buyer: person(holder.name, `${holder.document}${seq++}`),
        items: [{ rateId, holders: [holder] }],
        payments: [{ method, amount }],
      },
      { 'idempotency-key': crypto.randomUUID() },
    );
    if (res.statusCode !== 201) throw new Error(res.body);
    return res.json().tickets[0] as { ticketId: string; qr: string };
  };

  const tickets: Scenario['tickets'] = {
    A: await sell(tokens.cashier, w.generalRateId, person('Ana Gómez', '38417'), 50_000),
    B: await sell(tokens.cashier, w.generalRateId, person('Beto Núñez', '48527'), 50_000),
    C: await sell(tokens.cashier, w.generalRateId, person('Carla Ríos', '58637'), 50_000),
    D: await sell(tokens.cashier, w.vipRateId, person('Diego Vera', '68747'), 200_000),
    E: await sell(tokens.supervisor, w.courtesyRateId, person('Eva Duarte', '78857'), 0, 'courtesy'),
    F: await sell(tokens.cashier, w.generalRateId, person('Fabio Mena', '88967'), 50_000),
  };

  const scan = (qr: string, checkpointId = w.gateId) =>
    call(tokens.gate, 'POST', '/v1/scans', { scanId: crypto.randomUUID(), qr, sessionId: w.sessionId, checkpointId });
  await scan(tickets.A?.qr ?? '');
  await scan(tickets.B?.qr ?? '');
  await scan(tickets.D?.qr ?? '');
  await scan(tickets.A?.qr ?? '', w.gate2Id); // doble uso
  await scan('AC1.falso'); // QR falso
  await call(tokens.gate, 'POST', '/v1/scans/manual', {
    scanId: crypto.randomUUID(),
    ticketId: tickets.C?.ticketId,
    sessionId: w.sessionId,
    checkpointId: w.gateId,
  });
  await call(tokens.gate, 'POST', '/v1/sync/scans', {
    scans: [
      {
        scanId: crypto.randomUUID(),
        qr: tickets.B?.qr,
        sessionId: w.sessionId,
        checkpointId: w.gate2Id,
        offline: true,
        occurredAt: new Date().toISOString(),
      },
    ],
  });

  await call(tokens.supervisor, 'POST', `/v1/tickets/${tickets.F?.ticketId}/void`, { reason: 'Devolución', refund: { method: 'cash' } });
  await call(tokens.admin, 'POST', `/v1/tickets/${tickets.E?.ticketId}/void`, { reason: 'Error de carga' });
  sc = { w, tokens, tickets };
});

describe('panel en vivo', () => {
  const live = () => call(sc.tokens.supervisor, 'GET', `/v1/reports/live?eventId=${sc.w.eventId}&sessionId=${sc.w.sessionId}`);

  it('cuenta vendidas, ingresadas, pendientes y anuladas', async () => {
    const r = (await live()).json();
    expect(r.totals).toMatchObject({ issued: 4, entered: 4, pending: 0, voided: 2, lastMinute: 4 });
  });

  it('desglosa por sector y por puerta', async () => {
    const r = (await live()).json();
    expect(r.sectors.map((s: { name: string; issued: number; entered: number }) => [s.name, s.issued, s.entered])).toEqual([
      ['General', 3, 3],
      ['VIP', 1, 1],
    ]);
    const gates = Object.fromEntries(r.checkpoints.map((c: { name: string; entered: number }) => [c.name, c.entered]));
    expect(gates).toEqual({ 'Puerta 1': 4, 'Puerta 2': 0 });
    expect(r.checkpoints.every((c: { lastActivity: string | null }) => c.lastActivity !== null)).toBe(true);
  });

  it('muestra los últimos 30 minutos, con huecos en cero', async () => {
    const r = (await live()).json();
    expect(r.perMinute).toHaveLength(30);
    expect(r.perMinute.reduce((n: number, m: { count: number }) => n + m.count, 0)).toBe(4);
    expect(r.perMinute.filter((m: { count: number }) => m.count === 0).length).toBeGreaterThanOrEqual(28);
  });

  it('señala conflictos y los intentos con una entrada ya usada', async () => {
    const r = (await live()).json();
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({ holder: 'Beto Núñez', firstCheckpoint: 'Puerta 1', laterCheckpoint: 'Puerta 2' });
    expect(r.repeated).toHaveLength(1);
    expect(r.repeated[0]).toMatchObject({ holder: 'Ana Gómez', checkpoint: 'Puerta 2' });
    expect(r.rejected).toMatchObject({ already_used: 1, 'invalid_qr:format': 1 });
  });

  it('pide evento y fecha válidos', async () => {
    expect((await call(sc.tokens.supervisor, 'GET', '/v1/reports/live')).statusCode).toBe(400);
    const other = crypto.randomUUID();
    expect((await call(sc.tokens.supervisor, 'GET', `/v1/reports/live?eventId=${other}&sessionId=${other}`)).statusCode).toBe(404);
    expect((await call(sc.tokens.supervisor, 'GET', `/v1/reports/live?eventId=${sc.w.eventId}&sessionId=${other}`)).statusCode).toBe(404);
  });
});

describe('cierre del evento', () => {
  it('suma entradas, ausentes, recaudación y lo ocurrido en las puertas', async () => {
    const r = (await call(sc.tokens.admin, 'GET', `/v1/reports/event/${sc.w.eventId}`)).json();
    expect(r.event).toMatchObject({ name: 'Final' });
    expect(r.sessions[0]).toMatchObject({ issued: 4, entered: 4, absent: 0 });
    const bySector = Object.fromEntries(r.sectors.map((s: { name: string }) => [s.name, s]));
    expect(bySector.General).toMatchObject({ issued: 3, voided: 2, courtesy: 0, revenue: 150_000 });
    expect(bySector.VIP).toMatchObject({ issued: 1, voided: 0, revenue: 200_000 });
    expect(r.money).toEqual({
      gross: 400_000,
      refunds: 50_000,
      net: 350_000,
      byMethod: { cash: 400_000, courtesy: 0 },
      refundsByMethod: { cash: 50_000 },
    });
    expect(r.access).toEqual({ rejectedByReason: { already_used: 1, 'invalid_qr:format': 1 }, conflicts: 1, manual: 1 });
  });
});

describe('caja', () => {
  it('muestra cada turno con lo esperado, lo declarado y la diferencia', async () => {
    await call(sc.tokens.cashier, 'POST', '/v1/shifts/close', { declaredAmount: 390_000 });
    const { shifts } = (await call(sc.tokens.auditor, 'GET', '/v1/reports/cash')).json();
    const byUser = Object.fromEntries(shifts.map((s: { user: string }) => [s.user, s]));
    expect(byUser['Caja 1']).toMatchObject({
      opening: 0,
      cashSales: 400_000,
      otherSales: 0,
      cashRefunds: 0,
      expected: 400_000,
      declared: 390_000,
      difference: -10_000,
    });
    expect(byUser.Supervisor).toMatchObject({ cashRefunds: 50_000, expected: -50_000, declared: null, difference: null });
  });

  it('filtra por período', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect((await call(sc.tokens.admin, 'GET', `/v1/reports/cash?from=${encodeURIComponent(future)}`)).json().shifts).toEqual([]);
    expect((await call(sc.tokens.admin, 'GET', '/v1/reports/cash?from=ayer')).statusCode).toBe(400);
  });
});

describe('exportación a Excel (CSV)', () => {
  it('entradas: con BOM, separador ; y una fila por entrada', async () => {
    const res = await call(sc.tokens.auditor, 'GET', `/v1/reports/tickets.csv?eventId=${sc.w.eventId}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('entradas.csv');
    expect(res.body.charCodeAt(0)).toBe(0xfeff);
    const lines = res.body.split('\r\n').filter(Boolean); // trim() tambien quita el BOM
    expect(lines[0]).toBe(
      '﻿Entrada;Titular;Documento;Sector;Estado;Precio;Reimpresiones;Comprador;Orden;Vendida;Ingresó;Motivo de anulación',
    );
    expect(lines).toHaveLength(7);
    const states = Object.fromEntries(
      lines
        .slice(1)
        .map((l) => l.split(';'))
        .map((c) => [c[1], c[4]]),
    );
    expect(states).toEqual({
      'Ana Gómez': 'ingresó',
      'Beto Núñez': 'ingresó',
      'Carla Ríos': 'ingresó',
      'Diego Vera': 'ingresó',
      'Eva Duarte': 'anulada',
      'Fabio Mena': 'anulada',
    });
  });

  it('ventas y caja también se exportan', async () => {
    const sales = await call(sc.tokens.admin, 'GET', `/v1/reports/sales.csv?eventId=${sc.w.eventId}`);
    expect(sales.body.trim().split('\r\n')).toHaveLength(7);
    expect(sales.body).toContain('cash:50000');
    const cash = await call(sc.tokens.admin, 'GET', '/v1/reports/cash.csv');
    expect(cash.body).toContain('Caja 1');
    expect(cash.body).toContain('-10000');
  });

  it('un nombre que parece fórmula no se ejecuta en Excel y los separadores no rompen columnas', () => {
    const csv = toCsv(
      ['x'],
      [['=HYPERLINK("http://malo")'], ['+1'], ['-2'], ['@cmd'], ['a;b'], ['dice "hola"'], ['línea\nnueva'], [null], [42], [-50_000]],
    );
    expect(csv.split('\r\n').slice(1, -1)).toEqual([
      `"'=HYPERLINK(""http://malo"")"`,
      "'+1",
      "'-2",
      "'@cmd",
      '"a;b"',
      '"dice ""hola"""',
      '"línea\nnueva"',
      '',
      '42',
      '-50000',
    ]);
  });
});

describe('quién puede ver qué', () => {
  it('los agregados los ven admin, supervisor, contador y organizador externo; el cajero no', async () => {
    const url = `/v1/reports/live?eventId=${sc.w.eventId}&sessionId=${sc.w.sessionId}`;
    for (const who of ['admin', 'supervisor', 'auditor', 'external'] as const)
      expect((await call(sc.tokens[who], 'GET', url)).statusCode).toBe(200);
    expect((await call(sc.tokens.cashier, 'GET', url)).statusCode).toBe(403);
    expect((await call(sc.tokens.gate, 'GET', '/v1/reports/events')).statusCode).toBe(403);
    expect((await call(sc.tokens.external, 'GET', '/v1/reports/events')).json().events[0].sessions).toHaveLength(1);
  });

  it('las listas con nombres y documentos solo las exportan admin y contador', async () => {
    const url = `/v1/reports/tickets.csv?eventId=${sc.w.eventId}`;
    expect((await call(sc.tokens.admin, 'GET', url)).statusCode).toBe(200);
    expect((await call(sc.tokens.auditor, 'GET', url)).statusCode).toBe(200);
    for (const who of ['supervisor', 'external', 'cashier'] as const) expect((await call(sc.tokens[who], 'GET', url)).statusCode).toBe(403);
    expect((await call(sc.tokens.external, 'GET', '/v1/reports/cash')).statusCode).toBe(403);
  });

  it('otro organizador no ve este evento', async () => {
    const other = await seedWorld(t.db, { openShifts: false });
    secrets.set(other.organizerId, other.secretKey);
    const admin = await loginAs(other, 'admin');
    expect((await call(admin, 'GET', `/v1/reports/event/${sc.w.eventId}`)).statusCode).toBe(404);
    expect((await call(admin, 'GET', `/v1/reports/tickets.csv?eventId=${sc.w.eventId}`)).body.trim().split('\r\n')).toHaveLength(1); // solo el encabezado
  });
});
