// Prueba de carga de escala estadio. Crea un organizador "carga" aparte y no toca los datos de demostración.
//   pnpm --filter @acceso/api load            (variables: TICKETS=50000 API_URL=http://localhost:3000)
// Requiere la pila de Docker levantada. Para borrar lo creado: docker compose ... down -v
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPair } from '@acceso/ticket-crypto';
import { uuidv7 } from 'uuidv7';
import { loadConfig } from '../config';
import { createDb } from '../db/client';
import * as s from '../db/schema';
import { hashSecret } from '../modules/identity/auth';

const config = loadConfig();
const API = process.env.API_URL ?? 'http://localhost:3000';
const TICKETS = Number(process.env.TICKETS ?? 50_000);
const PER_SALE = 50;
const SLUG = process.env.SLUG ?? 'carga';
const keysFile = config.SIGNING_KEYS_FILE ?? fileURLToPath(new URL('../../../../.dev/signing-keys.json', import.meta.url));

const J = { 'content-type': 'application/json' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? 0;
const fmt = (n: number) => n.toLocaleString('es-PY', { maximumFractionDigits: 0 });
const stats = (xs: number[]) =>
  `p50 ${fmt(pct(xs, 50))} ms · p95 ${fmt(pct(xs, 95))} ms · p99 ${fmt(pct(xs, 99))} ms · máx ${fmt(Math.max(...xs))} ms`;

async function pool<T>(items: T[], concurrency: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i] as T, i);
      }
    }),
  );
}

async function call(path: string, token: string | undefined, body?: unknown, headers: Record<string, string> = {}) {
  const t0 = performance.now();
  const res = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...J, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, ms: performance.now() - t0 };
}

/** Descarga contando los bytes que realmente viajan por la red (comprimidos o no). */
function download(path: string, token: string, encoding: 'gzip' | 'identity') {
  return new Promise<{ bytes: number; ms: number; tickets: number }>((resolve, reject) => {
    const t0 = performance.now();
    const url = new URL(API + path);
    const req = request(url, { headers: { authorization: `Bearer ${token}`, 'accept-encoding': encoding } }, (res) => {
      let bytes = 0;
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => {
        bytes += c.length;
        chunks.push(c);
      });
      res.on('end', async () => {
        const raw = Buffer.concat(chunks);
        const text = res.headers['content-encoding'] === 'gzip' ? (await import('node:zlib')).gunzipSync(raw).toString() : raw.toString();
        resolve({ bytes, ms: performance.now() - t0, tickets: JSON.parse(text).tickets.length });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// ---------- preparación (directo en la base: es rápido y no es lo que se mide) ----------
async function setup() {
  const { db, pool: pg } = createDb(config.DATABASE_URL);
  const [exists] = await pg.query('select 1 from org.organizer where slug = $1', [SLUG]).then((r) => r.rows);
  if (exists) {
    console.log(`Ya existe el organizador "${SLUG}". Use otro SLUG o borre la base (docker compose ... down -v).`);
    await pg.end();
    process.exit(1);
  }
  const id = {
    org: uuidv7(),
    venue: uuidv7(),
    sector: uuidv7(),
    gate: uuidv7(),
    event: uuidv7(),
    session: uuidv7(),
    rate: uuidv7(),
    cashier: uuidv7(),
    gateUser: uuidv7(),
  };
  const { secretKey, publicKey } = await generateKeyPair();
  await db.insert(s.organizer).values({ id: id.org, slug: SLUG, name: 'Prueba de carga' });
  await db.insert(s.signingKey).values({ organizerId: id.org, keyId: 1, publicKey });
  await db.insert(s.appUser).values([
    {
      id: id.cashier,
      organizerId: id.org,
      name: 'Cajero',
      document: '1',
      role: 'cashier',
      passwordHash: await hashSecret('carga-cajero-1'),
    },
    { id: id.gateUser, organizerId: id.org, name: 'Puerta', document: '2', role: 'gate', pinHash: await hashSecret('1234') },
  ]);
  await db.insert(s.roleAssignment).values([
    { id: uuidv7(), organizerId: id.org, userId: id.cashier, role: 'cashier' },
    { id: uuidv7(), organizerId: id.org, userId: id.gateUser, role: 'gate' },
  ]);
  await db.insert(s.cashShift).values({ id: uuidv7(), organizerId: id.org, userId: id.cashier });
  await db.insert(s.venue).values({ id: id.venue, organizerId: id.org, name: 'Estadio de carga' });
  await db.insert(s.sector).values({ id: id.sector, organizerId: id.org, venueId: id.venue, name: 'General', capacity: TICKETS + 1000 });
  await db.insert(s.checkpoint).values({ id: id.gate, organizerId: id.org, venueId: id.venue, name: 'Puerta 1', kind: 'gate' });
  await db.insert(s.checkpointSector).values({ organizerId: id.org, checkpointId: id.gate, sectorId: id.sector });
  await db
    .insert(s.event)
    .values({ id: id.event, organizerId: id.org, venueId: id.venue, name: 'Carga', status: 'on_sale', maxTicketsPerDocument: 500 });
  await db.insert(s.eventSession).values({
    id: id.session,
    organizerId: id.org,
    eventId: id.event,
    idx: 0,
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 6 * 3_600_000),
  });
  await db.insert(s.rate).values({
    id: id.rate,
    organizerId: id.org,
    eventId: id.event,
    sectorId: id.sector,
    stage: 'carga',
    price: 10_000,
    quota: TICKETS + 500,
    sessionMask: 1,
  });
  const keys = existsSync(keysFile) ? JSON.parse(readFileSync(keysFile, 'utf8')) : {};
  keys[id.org] = { 1: Buffer.from(secretKey).toString('base64') };
  mkdirSync(dirname(keysFile), { recursive: true });
  writeFileSync(keysFile, JSON.stringify(keys, null, 2));
  await pg.end();
  return id;
}

const login = async (document: string, secret: string) =>
  (await call('/v1/auth/login', undefined, { organizer: SLUG, document, secret })).json.token as string;

console.log(`\nPRUEBA DE CARGA · ${fmt(TICKETS)} entradas · API ${API}\n`);
const id = await setup();
await sleep(1500); // la API relee el archivo de claves en cada uso
const cashier = await login('1', 'carga-cajero-1');
const gate = await login('2', '1234');

// ---------- 1. venta ----------
const sales = Array.from({ length: Math.ceil(TICKETS / PER_SALE) }, (_, i) => i);
const saleMs: number[] = [];
const qrs: string[] = [];
const t0 = performance.now();
await pool(sales, 8, async (i) => {
  const holders = Array.from({ length: PER_SALE }, (_, k) => ({
    name: `Asistente ${i}-${k}`,
    document: `${i * PER_SALE + k + 10_000_000}`,
  }));
  const r = await call(
    '/v1/sales',
    cashier,
    {
      eventId: id.event,
      buyer: holders[0],
      items: [{ rateId: id.rate, holders }],
      payments: [{ method: 'cash', amount: PER_SALE * 10_000 }],
    },
    { 'idempotency-key': `carga-${i}` },
  );
  if (r.status !== 201) throw new Error(`venta ${i}: ${r.status} ${JSON.stringify(r.json)}`);
  saleMs.push(r.ms);
  for (const t of r.json.tickets) qrs.push(t.qr);
});
const saleSec = (performance.now() - t0) / 1000;
console.log(
  `1. VENTA          ${fmt(qrs.length)} entradas en ${saleSec.toFixed(1)} s (${fmt(qrs.length / saleSec)} entradas/s) · por pedido de ${PER_SALE}: ${stats(saleMs)}`,
);

// ---------- 2. descarga inicial de la puerta ----------
const q = `checkpointId=${id.gate}&sessionId=${id.session}`;
const raw = await download(`/v1/sync/snapshot?${q}`, gate, 'identity');
const gz = await download(`/v1/sync/snapshot?${q}`, gate, 'gzip');
console.log(
  `2. DESCARGA       ${fmt(gz.tickets)} entradas: ${(raw.bytes / 1e6).toFixed(1)} MB sin comprimir (${(raw.ms / 1000).toFixed(1)} s) · ${(gz.bytes / 1e6).toFixed(1)} MB comprimido (${(gz.ms / 1000).toFixed(1)} s)`,
);

// ---------- 3. escaneos en línea con distinta cantidad de puertas ----------
const scanBody = (qr: string) => ({ scanId: uuidv7(), qr, sessionId: id.session, checkpointId: id.gate });
let cursor = 0;
const slice = (n: number) => {
  const part = qrs.slice(cursor, cursor + n);
  cursor += n;
  return part;
};
console.log('3. ESCANEOS EN LÍNEA (una entrada distinta por escaneo)');
for (const [conc, n] of [
  [20, 4000],
  [50, 6000],
  [100, 8000],
] as const) {
  const part = slice(n);
  const ms: number[] = [];
  let accepted = 0;
  const t = performance.now();
  await pool(part, conc, async (qr) => {
    const r = await call('/v1/scans', gate, scanBody(qr));
    ms.push(r.ms);
    if (r.json.result === 'accepted') accepted++;
  });
  const sec = (performance.now() - t) / 1000;
  console.log(`   ${String(conc).padStart(3)} puertas simultáneas: ${fmt(n / sec)} escaneos/s · ${stats(ms)} · aceptados ${accepted}/${n}`);
  if (accepted !== n) console.log('   ⚠ ALGUNOS ESCANEOS NO FUERON ACEPTADOS');
}

// ---------- 4. 100 celulares sincronizando mientras se escanea ----------
// Cada celular avanza su propio cursor, como la app real: pide solo lo ocurrido desde su última consulta.
const pollMs: number[] = [];
const pollBytes: number[] = [];
let polling = true;
const startCursor = new Date().toISOString();
const pollers = Array.from({ length: 100 }, async (_, k) => {
  await sleep((k * 3000) / 100); // no todos a la vez: cada celular tiene su propio ritmo
  let since = startCursor;
  while (polling) {
    const r = await call(`/v1/sync/changes?${q}&since=${encodeURIComponent(since)}`, gate);
    if (r.status === 200) {
      pollMs.push(r.ms);
      pollBytes.push(JSON.stringify(r.json).length);
      since = r.json.cursor;
    }
    await sleep(3000);
  }
});
const mixed = slice(5000);
const scanMs: number[] = [];
const tm = performance.now();
await pool(mixed, 50, async (qr) => {
  scanMs.push((await call('/v1/scans', gate, scanBody(qr))).ms);
});
const mixedSec = (performance.now() - tm) / 1000;
polling = false;
await Promise.all(pollers);
console.log(`4. MIXTO          100 celulares sincronizando cada 3 s + 50 puertas escaneando: ${fmt(mixed.length / mixedSec)} escaneos/s`);
console.log(`                  escaneo: ${stats(scanMs)}`);
console.log(
  `                  sincronización (${pollMs.length} consultas, ~${fmt(pollBytes.reduce((a, b) => a + b, 0) / pollBytes.length / 1024)} KB c/u): ${stats(pollMs)}`,
);

// ---------- 5. entradas ya usadas ----------
const used = qrs.slice(0, 2000);
const dupMs: number[] = [];
let dup = 0;
await pool(used, 50, async (qr) => {
  const r = await call('/v1/scans', gate, scanBody(qr));
  dupMs.push(r.ms);
  if (r.json.result === 'rejected' && r.json.reason === 'already_used') dup++;
});
console.log(`5. YA USADAS      2.000 reescaneos: rechazados correctamente ${dup}/2000 · ${stats(dupMs)}`);

// ---------- 6. subida de escaneos hechos sin conexión ----------
const batchMs: number[] = [];
for (let b = 0; b < 4; b++) {
  const part = slice(500);
  const r = await call('/v1/sync/scans', gate, {
    scans: part.map((qr) => ({ ...scanBody(qr), offline: true, occurredAt: new Date().toISOString() })),
  });
  if (r.status !== 200) throw new Error(`lote ${b}: ${r.status}`);
  batchMs.push(r.ms);
}
console.log(
  `6. SUBIDA OFFLINE 4 lotes de 500 escaneos: ${batchMs.map((m) => `${(m / 1000).toFixed(1)} s`).join(', ')} (${fmt(500 / (Math.max(...batchMs) / 1000))}+ escaneos/s)`,
);

console.log(`\nListo: ${fmt(cursor)} entradas escaneadas en total.`);
