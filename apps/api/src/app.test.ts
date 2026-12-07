import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { startTestDb } from './test/helpers';

let t: Awaited<ReturnType<typeof startTestDb>>;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => {
  await t.stop();
});

it('/health responde ok con la base arriba', async () => {
  const res = await (await buildApp({ devLogin: true, db: t.db, keys: { secretKey: () => undefined } })).inject({
    method: 'GET',
    url: '/health',
  });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ status: 'ok' });
});

it('/health responde 503 si la base cae', async () => {
  const dead = createDb('postgres://postgres:pw@127.0.0.1:1/acceso');
  const res = await (await buildApp({ devLogin: true, db: dead.db, keys: { secretKey: () => undefined } })).inject({
    method: 'GET',
    url: '/health',
  });
  expect(res.statusCode).toBe(503);
  await dead.pool.end();
});

it('la configuración inválida impide arrancar', () => {
  expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  expect(loadConfig({ DATABASE_URL: 'postgres://u:p@h:5432/d' }).PORT).toBe(3000);
});
