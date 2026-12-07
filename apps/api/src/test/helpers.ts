import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPair } from '@acceso/ticket-crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import EmbeddedPostgres from 'embedded-postgres';
import { uuidv7 } from 'uuidv7';
import { createDb, type Db } from '../db/client';
import * as s from '../db/schema';
import { hashSecret } from '../modules/identity/auth';

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

/** PostgreSQL real (no un simulador) con las migraciones aplicadas. Las pruebas de concurrencia lo necesitan. */
export async function startTestDb() {
  const dir = mkdtempSync(join(tmpdir(), 'acceso-pg-'));
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'pw',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('acceso');
  const { pool, db } = createDb(`postgres://postgres:pw@localhost:${port}/acceso`);
  await migrate(db, { migrationsFolder });
  return {
    db,
    pool,
    async stop() {
      await pool.end();
      await pg.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const SECRETS = {
  cashier: 'caja-secreta',
  gate: '4821',
  supervisor: 'super-secreta',
  support: 'soporte-secreta',
  admin: 'admin-secreta',
} as const;
export const DOCS = { cashier: '1111', gate: '2222', supervisor: '3333', support: '4444', admin: '5555' } as const;

export interface World {
  organizerId: string;
  slug: string;
  /** Clave privada de firma de este organizador (en producción vive fuera de la base). */
  secretKey: Uint8Array;
  gateUserId: string;
  supervisorId: string;
  courtesyRateId: string;
  cashierId: string;
  eventId: string;
  sessionId: string;
  generalSectorId: string;
  vipSectorId: string;
  gateId: string;
  /** Puerta que NO acepta el sector VIP. */
  gate2Id: string;
  generalRateId: string;
  vipRateId: string;
}

/** Un organizador con un evento a la venta. Se escribe como dueño de la base (sin RLS), igual que el alta de un organizador. */
export async function seedWorld(db: Db, opts: { quota?: number; maxPerDocument?: number; openShifts?: boolean } = {}): Promise<World> {
  const organizerId = uuidv7();
  const cashierId = uuidv7();
  const venueId = uuidv7();
  const eventId = uuidv7();
  const sessionId = uuidv7();
  const generalSectorId = uuidv7();
  const vipSectorId = uuidv7();
  const gateId = uuidv7();
  const gate2Id = uuidv7();
  const generalRateId = uuidv7();
  const vipRateId = uuidv7();
  const courtesyRateId = uuidv7();
  const gateUserId = uuidv7();
  const supervisorId = uuidv7();
  const supportId = uuidv7();
  const adminId = uuidv7();
  const slug = `org-${organizerId.slice(-12)}`;
  const { secretKey, publicKey } = await generateKeyPair();

  await db.insert(s.organizer).values({ id: organizerId, slug, name: `Org ${organizerId.slice(-4)}` });
  await db.insert(s.signingKey).values({ organizerId, keyId: 1, publicKey });
  await db.insert(s.appUser).values([
    {
      id: cashierId,
      organizerId,
      name: 'Caja 1',
      document: DOCS.cashier,
      role: 'cashier',
      passwordHash: await hashSecret(SECRETS.cashier),
    },
    { id: gateUserId, organizerId, name: 'Puerta 1', document: DOCS.gate, role: 'gate', pinHash: await hashSecret(SECRETS.gate) },
    {
      id: supervisorId,
      organizerId,
      name: 'Supervisor',
      document: DOCS.supervisor,
      role: 'supervisor',
      passwordHash: await hashSecret(SECRETS.supervisor),
    },
    { id: adminId, organizerId, name: 'Admin', document: DOCS.admin, role: 'admin', passwordHash: await hashSecret(SECRETS.admin) },
    {
      id: supportId,
      organizerId,
      name: 'Soporte',
      document: DOCS.support,
      role: 'support',
      passwordHash: await hashSecret(SECRETS.support),
    },
  ]);
  await db.insert(s.roleAssignment).values(
    (
      [
        [cashierId, 'cashier'],
        [gateUserId, 'gate'],
        [supervisorId, 'supervisor'],
        [adminId, 'admin'],
        [supportId, 'support'],
      ] as const
    ).map(([userId, role]) => ({ id: uuidv7(), organizerId, userId, role })),
  );
  if (opts.openShifts !== false) {
    await db.insert(s.cashShift).values([
      { id: uuidv7(), organizerId, userId: cashierId },
      { id: uuidv7(), organizerId, userId: supervisorId },
    ]);
  }
  await db.insert(s.venue).values({ id: venueId, organizerId, name: 'Estadio' });
  await db.insert(s.sector).values([
    { id: generalSectorId, organizerId, venueId, name: 'General', capacity: 1000 },
    { id: vipSectorId, organizerId, venueId, name: 'VIP', capacity: 100 },
  ]);
  await db.insert(s.checkpoint).values([
    { id: gateId, organizerId, venueId, name: 'Puerta 1', kind: 'gate' },
    { id: gate2Id, organizerId, venueId, name: 'Puerta 2', kind: 'gate' },
  ]);
  await db.insert(s.checkpointSector).values([
    { organizerId, checkpointId: gateId, sectorId: generalSectorId },
    { organizerId, checkpointId: gateId, sectorId: vipSectorId },
    { organizerId, checkpointId: gate2Id, sectorId: generalSectorId },
  ]);
  await db
    .insert(s.event)
    .values({ id: eventId, organizerId, venueId, name: 'Final', status: 'on_sale', maxTicketsPerDocument: opts.maxPerDocument ?? 10 });
  await db
    .insert(s.eventSession)
    .values({ id: sessionId, organizerId, eventId, idx: 0, startsAt: new Date(), endsAt: new Date(Date.now() + 3_600_000) });
  await db.insert(s.rate).values([
    {
      id: generalRateId,
      organizerId,
      eventId,
      sectorId: generalSectorId,
      stage: 'general',
      price: 50_000,
      quota: opts.quota ?? 10,
      sessionMask: 1,
    },
    { id: vipRateId, organizerId, eventId, sectorId: vipSectorId, stage: 'general', price: 200_000, quota: 5, sessionMask: 1 },
    { id: courtesyRateId, organizerId, eventId, sectorId: generalSectorId, stage: 'cortesía', price: 0, quota: 5, sessionMask: 1 },
  ]);
  return {
    organizerId,
    slug,
    secretKey,
    gateUserId,
    supervisorId,
    courtesyRateId,
    cashierId,
    eventId,
    sessionId,
    generalSectorId,
    vipSectorId,
    gateId,
    gate2Id,
    generalRateId,
    vipRateId,
  };
}
