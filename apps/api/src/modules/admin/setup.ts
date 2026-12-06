import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, type Tx, withTenant } from '../../db/client';
import { checkpoint, checkpointSector, event, eventSector, eventSession, rate, sector, venue } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';

interface Ctx {
  organizerId: string;
  actorId: string;
}
const date = (iso: string) => new Date(iso);
const bad = (m: string) => new DomainError('INVALID_REQUEST', m);
const missing = (what: string) => new DomainError('NOT_FOUND', `${what} no existe`);

// ---------- sedes ----------
export function listVenues(db: Db, organizerId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const venues = await tx.select().from(venue).orderBy(asc(venue.name));
    const sectors = await tx.select().from(sector).orderBy(asc(sector.name));
    const points = await tx.select().from(checkpoint).orderBy(asc(checkpoint.name));
    const links = await tx.select().from(checkpointSector);
    return venues.map((v) => ({
      id: v.id,
      name: v.name,
      address: v.address,
      sectors: sectors.filter((s) => s.venueId === v.id).map((s) => ({ id: s.id, name: s.name, capacity: s.capacity })),
      checkpoints: points
        .filter((c) => c.venueId === v.id)
        .map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          sectorIds: links.filter((l) => l.checkpointId === c.id).map((l) => l.sectorId),
        })),
    }));
  });
}

export function createVenue(db: Db, c: Ctx, i: { name: string; address?: string }) {
  return withTenant(db, c.organizerId, async (tx) => {
    const id = uuidv7();
    await tx.insert(venue).values({ id, organizerId: c.organizerId, name: i.name, address: i.address });
    await record(tx, { ...c, action: 'venue.created', entity: 'venue', entityId: id, after: i });
    return { id };
  });
}

export function addSector(db: Db, c: Ctx, venueId: string, i: { name: string; capacity: number }) {
  return withTenant(db, c.organizerId, async (tx) => {
    const [v] = await tx.select({ id: venue.id }).from(venue).where(eq(venue.id, venueId));
    if (!v) throw missing('La sede');
    const id = uuidv7();
    await tx.insert(sector).values({ id, organizerId: c.organizerId, venueId, ...i });
    await record(tx, { ...c, action: 'sector.created', entity: 'sector', entityId: id, after: i });
    return { id };
  });
}

async function ownSectors(tx: Tx, venueId: string, sectorIds: string[]) {
  const ids = [...new Set(sectorIds)];
  const found = await tx
    .select({ id: sector.id })
    .from(sector)
    .where(and(eq(sector.venueId, venueId), inArray(sector.id, ids)));
  if (found.length !== ids.length) throw bad('Algún sector no pertenece a esta sede');
  return ids;
}

export function addCheckpoint(db: Db, c: Ctx, venueId: string, i: { name: string; sectorIds: string[] }) {
  return withTenant(db, c.organizerId, async (tx) => {
    const [v] = await tx.select({ id: venue.id }).from(venue).where(eq(venue.id, venueId));
    if (!v) throw missing('La sede');
    const sectorIds = await ownSectors(tx, venueId, i.sectorIds);
    const id = uuidv7();
    await tx.insert(checkpoint).values({ id, organizerId: c.organizerId, venueId, name: i.name, kind: 'gate' });
    await tx.insert(checkpointSector).values(sectorIds.map((sectorId) => ({ organizerId: c.organizerId, checkpointId: id, sectorId })));
    await record(tx, { ...c, action: 'checkpoint.created', entity: 'checkpoint', entityId: id, after: { ...i, sectorIds } });
    return { id };
  });
}

export function updateCheckpoint(db: Db, c: Ctx, checkpointId: string, i: { name: string; sectorIds: string[] }) {
  return withTenant(db, c.organizerId, async (tx) => {
    const [cp] = await tx.select().from(checkpoint).where(eq(checkpoint.id, checkpointId));
    if (!cp) throw missing('La puerta');
    const sectorIds = await ownSectors(tx, cp.venueId, i.sectorIds);
    await tx.update(checkpoint).set({ name: i.name }).where(eq(checkpoint.id, checkpointId));
    await tx.delete(checkpointSector).where(eq(checkpointSector.checkpointId, checkpointId));
    await tx.insert(checkpointSector).values(sectorIds.map((sectorId) => ({ organizerId: c.organizerId, checkpointId, sectorId })));
    await record(tx, {
      ...c,
      action: 'checkpoint.updated',
      entity: 'checkpoint',
      entityId: checkpointId,
      before: { name: cp.name },
      after: { ...i, sectorIds },
    });
    return { id: checkpointId };
  });
}

// ---------- eventos ----------
export function listEvents(db: Db, organizerId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      name: string;
      status: string;
      venue_name: string;
      first_start: string | null;
      sold: number;
      quota: number;
    }>(sql`
      select e.id, e.name, e.status, v.name as venue_name,
             (select min(s.starts_at) from catalog.event_session s where s.event_id = e.id) as first_start,
             coalesce((select sum(r.sold) from catalog.rate r where r.event_id = e.id), 0)::int as sold,
             coalesce((select sum(r.quota) from catalog.rate r where r.event_id = e.id), 0)::int as quota
      from catalog.event e join catalog.venue v on v.id = e.venue_id
      order by first_start desc nulls last, e.name`);
    return rows.rows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      venueName: r.venue_name,
      firstStart: r.first_start,
      sold: r.sold,
      quota: r.quota,
    }));
  });
}

export function getEvent(db: Db, organizerId: string, eventId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const [e] = await tx.select().from(event).where(eq(event.id, eventId));
    if (!e) throw missing('El evento');
    const sessions = await tx.select().from(eventSession).where(eq(eventSession.eventId, eventId)).orderBy(asc(eventSession.idx));
    const rates = await tx
      .select({ r: rate, sectorName: sector.name })
      .from(rate)
      .innerJoin(sector, eq(sector.id, rate.sectorId))
      .where(eq(rate.eventId, eventId));
    const sectors = await tx.select().from(sector).where(eq(sector.venueId, e.venueId)).orderBy(asc(sector.name));
    const policies = await tx.select().from(eventSector).where(eq(eventSector.eventId, eventId));
    return {
      id: e.id,
      name: e.name,
      status: e.status,
      venueId: e.venueId,
      maxTicketsPerDocument: e.maxTicketsPerDocument,
      sessions: sessions.map((s) => ({ id: s.id, idx: s.idx, startsAt: s.startsAt, endsAt: s.endsAt })),
      sectors: sectors.map((s) => ({
        id: s.id,
        name: s.name,
        capacity: s.capacity,
        requireDocument: policies.find((p) => p.sectorId === s.id)?.requireDocument ?? false,
      })),
      rates: rates.map(({ r, sectorName }) => ({
        id: r.id,
        sectorId: r.sectorId,
        sectorName,
        stage: r.stage,
        price: r.price,
        quota: r.quota,
        sold: r.sold,
        sessionMask: r.sessionMask,
        validFrom: r.validFrom,
        validUntil: r.validUntil,
      })),
    };
  });
}

function checkSessions(list: { startsAt: string; endsAt: string }[]) {
  for (const s of list)
    if (!(date(s.endsAt) > date(s.startsAt)))
      throw bad('Cada fecha debe terminar después de empezar (puede ser el mismo día, con una hora de fin posterior a la de inicio)');
}

export function createEvent(
  db: Db,
  c: Ctx,
  i: { venueId: string; name: string; maxTicketsPerDocument: number; sessions: { startsAt: string; endsAt: string }[] },
) {
  checkSessions(i.sessions);
  return withTenant(db, c.organizerId, async (tx) => {
    const [v] = await tx.select({ id: venue.id }).from(venue).where(eq(venue.id, i.venueId));
    if (!v) throw missing('La sede');
    const id = uuidv7();
    await tx
      .insert(event)
      .values({ id, organizerId: c.organizerId, venueId: i.venueId, name: i.name, maxTicketsPerDocument: i.maxTicketsPerDocument });
    await tx.insert(eventSession).values(
      i.sessions.map((s, idx) => ({
        id: uuidv7(),
        organizerId: c.organizerId,
        eventId: id,
        idx,
        startsAt: date(s.startsAt),
        endsAt: date(s.endsAt),
      })),
    );
    await record(tx, { ...c, action: 'event.created', entity: 'event', entityId: id, after: i });
    return { id };
  });
}

const NEXT: Record<string, string[]> = { draft: ['on_sale', 'closed'], on_sale: ['closed'], closed: [] };

export function updateEvent(
  db: Db,
  c: Ctx,
  eventId: string,
  i: { name?: string; maxTicketsPerDocument?: number; status?: 'on_sale' | 'closed' },
) {
  return withTenant(db, c.organizerId, async (tx) => {
    const [e] = await tx.select().from(event).where(eq(event.id, eventId));
    if (!e) throw missing('El evento');
    if (i.status && i.status !== e.status) {
      if (!NEXT[e.status]?.includes(i.status)) throw bad('Un evento cerrado no se puede reabrir');
      if (i.status === 'on_sale') {
        const [{ n } = { n: 0 }] = (
          await tx.execute<{ n: number }>(sql`select count(*)::int as n from catalog.rate where event_id = ${eventId}`)
        ).rows;
        if (n === 0) throw bad('Para poner el evento a la venta cree al menos una tarifa');
      }
    }
    await tx
      .update(event)
      .set({
        ...(i.name ? { name: i.name } : {}),
        ...(i.maxTicketsPerDocument ? { maxTicketsPerDocument: i.maxTicketsPerDocument } : {}),
        ...(i.status ? { status: i.status } : {}),
      })
      .where(eq(event.id, eventId));
    await record(tx, {
      ...c,
      action: 'event.updated',
      entity: 'event',
      entityId: eventId,
      before: { name: e.name, status: e.status, max: e.maxTicketsPerDocument },
      after: i,
    });
    return { id: eventId };
  });
}

export function addSession(db: Db, c: Ctx, eventId: string, i: { startsAt: string; endsAt: string }) {
  checkSessions([i]);
  return withTenant(db, c.organizerId, async (tx) => {
    const [e] = await tx.select().from(event).where(eq(event.id, eventId));
    if (!e) throw missing('El evento');
    if (e.status === 'closed') throw bad('El evento está cerrado');
    const existing = await tx.select({ idx: eventSession.idx }).from(eventSession).where(eq(eventSession.eventId, eventId));
    if (existing.length >= 16) throw bad('Un evento admite hasta 16 fechas');
    const idx = existing.length === 0 ? 0 : Math.max(...existing.map((s) => s.idx)) + 1;
    const id = uuidv7();
    await tx
      .insert(eventSession)
      .values({ id, organizerId: c.organizerId, eventId, idx, startsAt: date(i.startsAt), endsAt: date(i.endsAt) });
    await record(tx, { ...c, action: 'session.created', entity: 'event_session', entityId: id, after: { ...i, idx } });
    return { id, idx };
  });
}

/** La suma de cupos de un sector en un evento no puede superar su capacidad. */
async function checkCapacity(tx: Tx, eventId: string, sectorId: string, quota: number, ignoreRateId?: string) {
  const [s] = await tx.select().from(sector).where(eq(sector.id, sectorId));
  if (!s) throw bad('El sector no existe');
  const rows = await tx
    .select({ id: rate.id, quota: rate.quota })
    .from(rate)
    .where(and(eq(rate.eventId, eventId), eq(rate.sectorId, sectorId)));
  const others = rows.filter((r) => r.id !== ignoreRateId).reduce((n, r) => n + r.quota, 0);
  if (others + quota > s.capacity) {
    throw new DomainError(
      'CAPACITY_EXCEEDED',
      `El sector ${s.name} tiene capacidad ${s.capacity} y ya hay ${others} asignados; no caben ${quota} más`,
    );
  }
}

export function addRate(
  db: Db,
  c: Ctx,
  eventId: string,
  i: {
    sectorId: string;
    stage: string;
    price: number;
    quota: number;
    sessionIdxs: number[];
    validFrom?: string | null;
    validUntil?: string | null;
  },
) {
  if (i.validFrom && i.validUntil && !(date(i.validUntil) > date(i.validFrom))) throw bad('La vigencia debe terminar después de empezar');
  return withTenant(db, c.organizerId, async (tx) => {
    const [e] = await tx.select().from(event).where(eq(event.id, eventId));
    if (!e) throw missing('El evento');
    if (e.status === 'closed') throw bad('El evento está cerrado');
    const [s] = await tx
      .select()
      .from(sector)
      .where(and(eq(sector.id, i.sectorId), eq(sector.venueId, e.venueId)));
    if (!s) throw bad('El sector no pertenece a la sede del evento');
    const sessions = await tx.select({ idx: eventSession.idx }).from(eventSession).where(eq(eventSession.eventId, eventId));
    const valid = new Set(sessions.map((x) => x.idx));
    const idxs = [...new Set(i.sessionIdxs)];
    if (idxs.some((x) => !valid.has(x))) throw bad('Alguna fecha elegida no existe en el evento');
    await checkCapacity(tx, eventId, i.sectorId, i.quota);
    const id = uuidv7();
    await tx.insert(rate).values({
      id,
      organizerId: c.organizerId,
      eventId,
      sectorId: i.sectorId,
      stage: i.stage,
      price: i.price,
      quota: i.quota,
      sessionMask: idxs.reduce((m, x) => m | (1 << x), 0),
      validFrom: i.validFrom ? date(i.validFrom) : null,
      validUntil: i.validUntil ? date(i.validUntil) : null,
    });
    await record(tx, { ...c, action: 'rate.created', entity: 'rate', entityId: id, after: i });
    return { id };
  });
}

export function updateRate(
  db: Db,
  c: Ctx,
  rateId: string,
  i: { price?: number; quota?: number; validFrom?: string | null; validUntil?: string | null },
) {
  return withTenant(db, c.organizerId, async (tx) => {
    const [r] = await tx.select().from(rate).where(eq(rate.id, rateId)).for('update');
    if (!r) throw missing('La tarifa');
    if (i.quota !== undefined) {
      if (i.quota < r.sold) throw bad(`Ya se vendieron ${r.sold}; el cupo no puede ser menor`);
      await checkCapacity(tx, r.eventId, r.sectorId, i.quota, r.id);
    }
    const from = i.validFrom === undefined ? r.validFrom : i.validFrom ? date(i.validFrom) : null;
    const until = i.validUntil === undefined ? r.validUntil : i.validUntil ? date(i.validUntil) : null;
    if (from && until && !(until > from)) throw bad('La vigencia debe terminar después de empezar');
    // El precio nuevo rige para ventas futuras: cada entrada guarda lo que costó al venderse.
    await tx
      .update(rate)
      .set({
        ...(i.price !== undefined ? { price: i.price } : {}),
        ...(i.quota !== undefined ? { quota: i.quota } : {}),
        validFrom: from,
        validUntil: until,
      })
      .where(eq(rate.id, rateId));
    await record(tx, {
      ...c,
      action: 'rate.updated',
      entity: 'rate',
      entityId: rateId,
      before: { price: r.price, quota: r.quota },
      after: i,
    });
    return { id: rateId };
  });
}

export function setSectorPolicy(db: Db, c: Ctx, eventId: string, sectorId: string, requireDocument: boolean) {
  return withTenant(db, c.organizerId, async (tx) => {
    const [e] = await tx.select().from(event).where(eq(event.id, eventId));
    if (!e) throw missing('El evento');
    const [s] = await tx
      .select()
      .from(sector)
      .where(and(eq(sector.id, sectorId), eq(sector.venueId, e.venueId)));
    if (!s) throw bad('El sector no pertenece a la sede del evento');
    await tx
      .insert(eventSector)
      .values({ organizerId: c.organizerId, eventId, sectorId, requireDocument })
      .onConflictDoUpdate({ target: [eventSector.eventId, eventSector.sectorId], set: { requireDocument } });
    await record(tx, { ...c, action: 'sector_policy.updated', entity: 'event', entityId: eventId, after: { sectorId, requireDocument } });
    return { eventId, sectorId, requireDocument };
  });
}
