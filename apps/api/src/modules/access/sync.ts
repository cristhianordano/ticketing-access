import { createHash } from 'node:crypto';
import { normalizeDocument } from '@acceso/contracts';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { type Db, type Tx, withTenant } from '../../db/client';
import { checkpoint, checkpointSector, event, eventSector, eventSession, presence, sector, signingKey, ticket } from '../../db/schema';
import { DomainError } from '../../errors';
import { sectorColors } from '../catalog/colors';

// Los celulares piden "lo que cambió desde X". Para no perder cambios de transacciones que terminan tarde se retrocede este
// margen; aplicar un cambio dos veces es inofensivo (el celular los trata como idempotentes).
// Cuanto más grande, más se repite en cada consulta: con 30 s y mucho ritmo de ingreso, cada celular recibía miles de
// ingresos repetidos y las consultas frenaban los escaneos (ver docs/CARGA.md). Las transacciones de este sistema duran
// milisegundos, así que 5 s sobra.
// shortcut: margen fijo en vez de un contador de cambios en orden de commit; revisar si hay transacciones largas.
const OVERLAP_MS = 5_000;

export interface SyncTicket {
  id: string;
  revision: number;
  status: string;
  sectorId: string;
  sessionMask: number;
  holderName: string;
  /** Solo los últimos 3 dígitos: el celular no necesita el documento completo para verificar en persona. */
  documentLast3: string;
  /** sha256 hex de `sesión:documento normalizado`: buscar por cédula completa sin guardarla en claro en el celular. */
  documentHash: string;
}

// shortcut: una cédula tiene pocos dígitos y el hash se puede revertir por fuerza bruta; solo evita tenerla en claro (H12).
export const documentHash = (sessionId: string, document: string) =>
  createHash('sha256')
    .update(`${sessionId}:${normalizeDocument(document)}`)
    .digest('hex');

export interface SyncPayload {
  /** Se guarda en el celular y se manda como `since` en la próxima consulta. */
  cursor: string;
  tickets: SyncTicket[];
  /** Entradas que ya ingresaron en esta sesión (por cualquier puerta). */
  entered: string[];
}

export interface Snapshot extends SyncPayload {
  session: { id: string; idx: number; eventId: string; eventName: string; startsAt: Date; endsAt: Date };
  checkpoint: { id: string; name: string; kind: string; sectorIds: string[] };
  publicKeys: { keyId: number; publicKey: string }[];
  /** Sectores de este punto donde el evento exige comprobar el documento. */
  requireDocumentSectorIds: string[];
  /** id de sector → nombre, de toda la sede: placa y "Entrada VIP" también sin conexión. */
  sectorNames: Record<string, string>;
  /** nombre de sector en minúsculas → color de su placa. */
  sectorColors: Record<string, number>;
  /** id de sector → nombres de las puertas que lo aceptan, para indicar adónde ir. */
  sectorGates: Record<string, string[]>;
}

async function context(tx: Tx, i: { checkpointId: string; sessionId: string }) {
  const [cp] = await tx.select().from(checkpoint).where(eq(checkpoint.id, i.checkpointId));
  if (!cp) throw new DomainError('NOT_FOUND', 'Punto de control inexistente');
  const [session] = await tx
    .select({ s: eventSession, eventName: event.name })
    .from(eventSession)
    .innerJoin(event, eq(event.id, eventSession.eventId))
    .where(eq(eventSession.id, i.sessionId));
  if (!session) throw new DomainError('NOT_FOUND', 'Sesión inexistente');
  const sectors = await tx
    .select({ id: checkpointSector.sectorId })
    .from(checkpointSector)
    .where(eq(checkpointSector.checkpointId, i.checkpointId));
  return { cp, session, sectorIds: sectors.map((s) => s.id) };
}

async function payload(tx: Tx, ctx: Awaited<ReturnType<typeof context>>, since?: Date): Promise<SyncPayload> {
  // Las consultas SQL directas devuelven las fechas como texto, no como Date.
  const { rows } = await tx.execute<{ now: string }>(sql`select now() as now`);
  const cursor = new Date(rows[0]?.now ?? Date.now()).toISOString();
  const from = since ? new Date(since.getTime() - OVERLAP_MS) : undefined;

  const tickets =
    ctx.sectorIds.length === 0
      ? []
      : await tx
          .select()
          .from(ticket)
          .where(
            and(
              eq(ticket.eventId, ctx.session.s.eventId),
              inArray(ticket.sectorId, ctx.sectorIds),
              sql`(${ticket.sessionMask} & ${1 << ctx.session.s.idx}) <> 0`,
              from ? gte(ticket.updatedAt, from) : undefined,
            ),
          );
  const entered = await tx
    .select({ id: presence.ticketId })
    .from(presence)
    .where(and(eq(presence.sessionId, ctx.session.s.id), from ? gte(presence.enteredAt, from) : undefined));

  return {
    cursor,
    tickets: tickets.map((t) => ({
      id: t.id,
      revision: t.revision,
      status: t.status,
      sectorId: t.sectorId,
      sessionMask: t.sessionMask,
      holderName: t.holderName,
      documentLast3: t.holderDocument.slice(-3),
      documentHash: documentHash(ctx.session.s.id, t.holderDocument),
    })),
    entered: entered.map((e) => e.id),
  };
}

/** Descarga inicial: todo lo que el celular necesita para validar sin conexión en ese punto de control. */
export function snapshot(db: Db, i: { organizerId: string; checkpointId: string; sessionId: string }): Promise<Snapshot> {
  return withTenant(db, i.organizerId, async (tx) => {
    const ctx = await context(tx, i);
    const keys = await tx.select({ keyId: signingKey.keyId, publicKey: signingKey.publicKey }).from(signingKey);
    const policies = await tx
      .select({ sectorId: eventSector.sectorId })
      .from(eventSector)
      .where(and(eq(eventSector.eventId, ctx.session.s.eventId), eq(eventSector.requireDocument, true)));
    const names = await tx.select({ id: sector.id, name: sector.name }).from(sector).where(eq(sector.venueId, ctx.cp.venueId));
    const gates = await tx
      .select({ sectorId: checkpointSector.sectorId, name: checkpoint.name })
      .from(checkpointSector)
      .innerJoin(checkpoint, eq(checkpoint.id, checkpointSector.checkpointId))
      .where(and(eq(checkpoint.venueId, ctx.cp.venueId), eq(checkpoint.kind, 'gate')))
      .orderBy(checkpoint.name);
    const sectorGates: Record<string, string[]> = {};
    for (const g of gates) {
      sectorGates[g.sectorId] ??= [];
      sectorGates[g.sectorId]?.push(g.name);
    }
    return {
      ...(await payload(tx, ctx)),
      sectorNames: Object.fromEntries(names.map((s) => [s.id, s.name])),
      sectorColors: await sectorColors(tx),
      sectorGates,
      session: {
        id: ctx.session.s.id,
        idx: ctx.session.s.idx,
        eventId: ctx.session.s.eventId,
        eventName: ctx.session.eventName,
        startsAt: ctx.session.s.startsAt,
        endsAt: ctx.session.s.endsAt,
      },
      checkpoint: { id: ctx.cp.id, name: ctx.cp.name, kind: ctx.cp.kind, sectorIds: ctx.sectorIds },
      requireDocumentSectorIds: policies.map((p) => p.sectorId).filter((id) => ctx.sectorIds.includes(id)),
      publicKeys: keys.map((k) => ({ keyId: k.keyId, publicKey: Buffer.from(k.publicKey).toString('base64') })),
    };
  });
}

/** Cambios desde la última sincronización: ventas nuevas, anulaciones, reimpresiones e ingresos de otras puertas. */
export function changes(db: Db, i: { organizerId: string; checkpointId: string; sessionId: string; since: Date }): Promise<SyncPayload> {
  return withTenant(db, i.organizerId, async (tx) => payload(tx, await context(tx, i), i.since));
}

export interface GateContext {
  id: string;
  name: string;
  sessions: { id: string; idx: number; startsAt: Date; endsAt: Date }[];
  checkpoints: { id: string; name: string }[];
}

/** Eventos abiertos con sus sesiones y puertas: lo que el operario elige al configurar el celular. */
export function gateContext(db: Db, organizerId: string): Promise<GateContext[]> {
  return withTenant(db, organizerId, async (tx) => {
    const events = await tx.select().from(event).where(sql`${event.status} <> 'closed'`);
    if (events.length === 0) return [];
    const sessions = await tx
      .select()
      .from(eventSession)
      .where(
        inArray(
          eventSession.eventId,
          events.map((e) => e.id),
        ),
      );
    const points = await tx
      .select()
      .from(checkpoint)
      .where(
        and(
          eq(checkpoint.kind, 'gate'),
          inArray(
            checkpoint.venueId,
            events.map((e) => e.venueId),
          ),
        ),
      );
    return events.map((e) => ({
      id: e.id,
      name: e.name,
      sessions: sessions
        .filter((x) => x.eventId === e.id)
        .sort((a, b) => a.idx - b.idx)
        .map((x) => ({ id: x.id, idx: x.idx, startsAt: x.startsAt, endsAt: x.endsAt })),
      checkpoints: points.filter((c) => c.venueId === e.venueId).map((c) => ({ id: c.id, name: c.name })),
    }));
  });
}
