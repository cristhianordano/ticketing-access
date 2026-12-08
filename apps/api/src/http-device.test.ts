import { webcrypto } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createSession } from './modules/identity/auth';
import { seedWorld, startTestDb, type World } from './test/helpers';

let t: Awaited<ReturnType<typeof startTestDb>>;
let app: FastifyInstance;
let w: World;

beforeAll(async () => {
  t = await startTestDb();
  app = await buildApp({ db: t.db, keys: { secretKey: () => undefined } });
  w = await seedWorld(t.db);
});
afterAll(async () => {
  await app.close();
  await t.stop();
});

async function phone() {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const publicKey = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  const proof = async (method: string, url: string, at = Date.now()) => {
    const iat = Math.floor(at / 1000);
    const jti = uuidv7();
    const data = new TextEncoder().encode(`${method}\n${url}\n${iat}\n${jti}`);
    const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, data);
    return `${iat}.${jti}.${Buffer.from(sig).toString('base64url')}`;
  };
  return { publicKey, proof };
}

/** Sesión como la que deja el inicio con Google en la puerta. */
const googleSession = async () =>
  (await createSession(t.db, { organizerId: w.organizerId, userId: w.gateUserId, ttlHours: 12, authMethod: 'google' })).token;

async function send(token: string, method: 'GET' | 'POST', url: string, proof?: string, payload?: object) {
  return app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}`, ...(proof ? { 'x-device-proof': proof } : {}) },
    ...(payload ? { payload } : {}),
  });
}

describe('celular de puerta', () => {
  it('con Google hay que registrar el celular, y después solo vale firmado por él', async () => {
    const token = await googleSession();
    const mine = await phone();
    const thief = await phone();
    const url = `/v1/sync/snapshot?checkpointId=${w.gateId}&sessionId=${w.sessionId}`;
    expect((await send(token, 'GET', url)).json().code).toBe('DEVICE_REQUIRED');

    const bound = await send(token, 'POST', '/v1/devices', undefined, { publicKey: mine.publicKey, label: 'Celular 1' });
    expect(bound.statusCode).toBe(201);

    expect((await send(token, 'GET', url)).json().code).toBe('DEVICE_PROOF');
    expect((await send(token, 'GET', url, await thief.proof('GET', url))).statusCode).toBe(401);
    expect((await send(token, 'GET', url, await mine.proof('GET', '/v1/sync/context'))).statusCode).toBe(401);
    expect((await send(token, 'GET', url, await mine.proof('GET', url, Date.now() - 3_600_000))).statusCode).toBe(401);
    expect((await send(token, 'GET', url, await mine.proof('GET', url))).statusCode).toBe(200);

    // No se puede volver a registrar la sesión en otro equipo.
    const again = await send(token, 'POST', '/v1/devices', await mine.proof('POST', '/v1/devices'), {
      publicKey: thief.publicKey,
      label: 'Otro',
    });
    expect(again.statusCode).toBe(409);
  });

  it('el escaneo guarda el celular, la sesión pasa a durar lo que el evento y dar de baja el celular la corta', async () => {
    const token = await googleSession();
    const mine = await phone();
    await send(token, 'POST', '/v1/devices', undefined, { publicKey: mine.publicKey, label: 'Celular 2' });
    await t.pool.query(`update catalog.event_session set ends_at = now() + interval '2 days' where id = $1`, [w.sessionId]);
    const url = `/v1/sync/snapshot?checkpointId=${w.gateId}&sessionId=${w.sessionId}`;
    expect((await send(token, 'GET', url, await mine.proof('GET', url))).statusCode).toBe(200);
    const { rows } = await t.pool.query(
      `select extract(epoch from (expires_at - now())) / 3600 as hours, device_id from identity.session order by created_at desc limit 1`,
    );
    expect(Number(rows[0].hours)).toBeGreaterThan(53);
    expect(Number(rows[0].hours)).toBeLessThan(55);

    const scan = { scanId: uuidv7(), qr: 'AC1.falso', sessionId: w.sessionId, checkpointId: w.gateId };
    expect((await send(token, 'POST', '/v1/scans', await mine.proof('POST', '/v1/scans'), scan)).statusCode).toBe(200);
    const attempt = await t.pool.query('select device_id from access.scan_attempt where id = $1', [scan.scanId]);
    expect(attempt.rows[0].device_id).toBe(rows[0].device_id);

    await t.pool.query(`update identity.device set status = 'blocked' where id = $1`, [rows[0].device_id]);
    expect((await send(token, 'GET', url, await mine.proof('GET', url))).statusCode).toBe(401);
  });
});
