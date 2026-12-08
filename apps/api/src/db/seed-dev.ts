// Datos de demostración para desarrollo local. NO usar en producción: las claves están a la vista.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPair } from '@acceso/ticket-crypto';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { loadConfig } from '../config';
import { hashSecret } from '../modules/identity/auth';
import { createDb } from './client';
import * as s from './schema';

const config = loadConfig();
// Por defecto en la raíz del repositorio, que es lo que Docker Compose monta.
const keysFile = config.SIGNING_KEYS_FILE ?? fileURLToPath(new URL('../../../../.dev/signing-keys.json', import.meta.url));
const { db, pool } = createDb(config.DATABASE_URL);

const [existing] = await db.select().from(s.organizer).where(eq(s.organizer.slug, 'demo'));
if (existing) {
  console.log('El organizador "demo" ya existe. Para empezar de cero: docker compose down -v');
  await pool.end();
  process.exit(0);
}

const id = {
  org: uuidv7(),
  venue: uuidv7(),
  general: uuidv7(),
  vip: uuidv7(),
  gate1: uuidv7(),
  gate2: uuidv7(),
  event: uuidv7(),
  session: uuidv7(),
};
const { secretKey, publicKey } = await generateKeyPair();

await db.insert(s.organizer).values({ id: id.org, slug: 'demo', name: 'Organizador Demo' });
await db.insert(s.signingKey).values({ organizerId: id.org, keyId: 1, publicKey });
await db.insert(s.appUser).values([
  {
    id: uuidv7(),
    organizerId: id.org,
    name: 'Administrador',
    document: '100',
    passwordHash: await hashSecret('admin-demo'),
  },
  { id: uuidv7(), organizerId: id.org, name: 'Cajero Demo', document: '200', passwordHash: await hashSecret('caja-demo') },
  { id: uuidv7(), organizerId: id.org, name: 'Puerta Demo', document: '300', pinHash: await hashSecret('1234') },
  {
    id: uuidv7(),
    organizerId: id.org,
    name: 'Supervisor Demo',
    document: '400',
    passwordHash: await hashSecret('super-demo'),
  },
]);
const roleByDocument = { '100': 'admin', '200': 'cashier', '300': 'gate', '400': 'supervisor' } as const;
await db.insert(s.roleAssignment).values(
  (await db.select().from(s.appUser).where(eq(s.appUser.organizerId, id.org))).map((u) => ({
    id: uuidv7(),
    organizerId: id.org,
    userId: u.id,
    role: roleByDocument[u.document as keyof typeof roleByDocument],
  })),
);
await db.insert(s.venue).values({ id: id.venue, organizerId: id.org, name: 'Estadio Demo' });
await db.insert(s.sector).values([
  { id: id.general, organizerId: id.org, venueId: id.venue, name: 'General', capacity: 5000 },
  { id: id.vip, organizerId: id.org, venueId: id.venue, name: 'VIP', capacity: 200 },
]);
await db.insert(s.checkpoint).values([
  { id: id.gate1, organizerId: id.org, venueId: id.venue, name: 'Puerta 1', kind: 'gate' },
  { id: id.gate2, organizerId: id.org, venueId: id.venue, name: 'Puerta 2', kind: 'gate' },
]);
await db.insert(s.checkpointSector).values([
  { organizerId: id.org, checkpointId: id.gate1, sectorId: id.general },
  { organizerId: id.org, checkpointId: id.gate1, sectorId: id.vip },
  { organizerId: id.org, checkpointId: id.gate2, sectorId: id.general },
]);
await db
  .insert(s.event)
  .values({ id: id.event, organizerId: id.org, venueId: id.venue, name: 'Final Demo', status: 'on_sale', maxTicketsPerDocument: 10 });
await db.insert(s.eventSession).values({
  id: id.session,
  organizerId: id.org,
  eventId: id.event,
  idx: 0,
  startsAt: new Date(),
  endsAt: new Date(Date.now() + 6 * 3_600_000),
});
await db.insert(s.rate).values([
  {
    id: uuidv7(),
    organizerId: id.org,
    eventId: id.event,
    sectorId: id.general,
    stage: 'general',
    price: 50_000,
    quota: 100,
    sessionMask: 1,
  },
  { id: uuidv7(), organizerId: id.org, eventId: id.event, sectorId: id.vip, stage: 'general', price: 200_000, quota: 20, sessionMask: 1 },
]);

// La clave privada va a un archivo local (ignorado por git), nunca a la base.
const keys = existsSync(keysFile) ? JSON.parse(readFileSync(keysFile, 'utf8')) : {};
keys[id.org] = { 1: Buffer.from(secretKey).toString('base64') };
mkdirSync(dirname(keysFile), { recursive: true });
writeFileSync(keysFile, JSON.stringify(keys, null, 2));

const rates = await db.select().from(s.rate);
console.log(`
Datos de demostración creados. Organizador: demo

  Usuario        Documento  Clave
  Administrador  100        admin-demo
  Cajero         200        caja-demo
  Puerta         300        PIN 1234
  Supervisor     400        super-demo

  eventId:       ${id.event}
  sessionId:     ${id.session}
  Puerta 1:      ${id.gate1}
  Puerta 2:      ${id.gate2}
  Tarifa General: ${rates.find((r) => r.sectorId === id.general)?.id}
  Tarifa VIP:     ${rates.find((r) => r.sectorId === id.vip)?.id}

Claves de firma guardadas en ${keysFile}`);
await pool.end();
