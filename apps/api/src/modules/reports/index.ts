import { eq, sql } from 'drizzle-orm';
import { type Db, withTenant } from '../../db/client';
import { event, eventSession } from '../../db/schema';
import { DomainError } from '../../errors';

// Todas las consultas de este módulo son de solo lectura y corren bajo el aislamiento por organizador.
// Nota: `tx.execute` devuelve las fechas como texto y los conteos como número gracias a los `::int`.

const num = (v: unknown) => Number(v ?? 0);

async function eventAndSession(db: Db, organizerId: string, eventId: string, sessionId?: string) {
  return withTenant(db, organizerId, async (tx) => {
    const [e] = await tx.select().from(event).where(eq(event.id, eventId));
    if (!e) throw new DomainError('NOT_FOUND', 'El evento no existe');
    const sessions = await tx.select().from(eventSession).where(eq(eventSession.eventId, eventId));
    const s = sessionId ? sessions.find((x) => x.id === sessionId) : undefined;
    if (sessionId && !s) throw new DomainError('NOT_FOUND', 'La fecha no existe');
    return { e, s };
  });
}

/** Eventos con sus fechas, para elegir qué mirar. Sin datos personales. */
export function reportEvents(db: Db, organizerId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const events = await tx.select().from(event);
    const sessions = await tx.select().from(eventSession);
    return events
      .map((e) => ({
        id: e.id,
        name: e.name,
        status: e.status,
        sessions: sessions
          .filter((s) => s.eventId === e.id)
          .sort((a, b) => a.idx - b.idx)
          .map((s) => ({ id: s.id, idx: s.idx, startsAt: s.startsAt, endsAt: s.endsAt })),
      }))
      .sort((a, b) => (b.sessions[0]?.startsAt?.valueOf() ?? 0) - (a.sessions[0]?.startsAt?.valueOf() ?? 0));
  });
}

export interface LiveStats {
  at: string;
  totals: { issued: number; entered: number; pending: number; voided: number; lastMinute: number };
  sectors: { id: string; name: string; capacity: number; issued: number; entered: number }[];
  checkpoints: { id: string; name: string; entered: number; lastActivity: string | null }[];
  perMinute: { minute: string; count: number }[];
  conflicts: { ticketId: string; holder: string; firstAt: string; firstCheckpoint: string; laterCheckpoint: string; laterAt: string }[];
  rejected: Record<string, number>;
  repeated: { holder: string; checkpoint: string; at: string }[];
}

const MINUTES = 30;

/** Lo que mira el supervisor durante el evento: aforo, ritmo de ingreso, puertas y señales de fraude. */
export async function liveStats(db: Db, organizerId: string, eventId: string, sessionId: string): Promise<LiveStats> {
  const { e, s } = await eventAndSession(db, organizerId, eventId, sessionId);
  if (!s) throw new DomainError('INVALID_REQUEST', 'Falta la fecha');
  const bit = 1 << s.idx;

  return withTenant(db, organizerId, async (tx) => {
    const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => tx.execute<T>(query).then((r) => r.rows);

    const [{ now = new Date().toISOString() } = {}] = await q<{ now: string }>(sql`select now() as now`);

    const sectors = await q<{ id: string; name: string; capacity: number; issued: number; entered: number }>(sql`
      select s.id, s.name, s.capacity,
             count(distinct t.id) filter (where t.status = 'issued' and (t.session_mask & ${bit}) <> 0)::int as issued,
             count(distinct p.ticket_id)::int as entered
      from catalog.sector s
      left join tickets.ticket t on t.sector_id = s.id and t.event_id = ${eventId}
      left join access.presence p on p.ticket_id = t.id and p.session_id = ${sessionId}
      where s.venue_id = ${e.venueId}
      group by s.id, s.name, s.capacity order by s.name`);

    const [voided] = await q<{ n: number }>(
      sql`select count(*)::int as n from tickets.ticket where event_id = ${eventId} and status = 'void' and (session_mask & ${bit}) <> 0`,
    );

    const checkpoints = await q<{ id: string; name: string; entered: number; last_activity: string | null }>(sql`
      select c.id, c.name,
             (select count(*)::int from access.presence p where p.session_id = ${sessionId} and p.checkpoint_id = c.id) as entered,
             (select max(a.recorded_at) from access.scan_attempt a where a.checkpoint_id = c.id) as last_activity
      from catalog.checkpoint c where c.venue_id = ${e.venueId} and c.kind = 'gate' order by c.name`);

    const minutes = await q<{ minute: string; n: number }>(sql`
      select date_trunc('minute', entered_at) as minute, count(*)::int as n
      from access.presence
      where session_id = ${sessionId} and entered_at > now() - make_interval(mins => ${MINUTES})
      group by 1`);
    const byMinute = new Map(minutes.map((m) => [new Date(m.minute).getTime(), m.n]));
    const nowMinute = Math.floor(new Date(now).getTime() / 60_000) * 60_000;
    const perMinute = Array.from({ length: MINUTES }, (_, i) => {
      const t = nowMinute - (MINUTES - 1 - i) * 60_000;
      return { minute: new Date(t).toISOString(), count: byMinute.get(t) ?? 0 };
    });

    const [last] = await q<{ n: number }>(
      sql`select count(*)::int as n from access.presence where session_id = ${sessionId} and entered_at > now() - interval '1 minute'`,
    );

    // Conflictos: ingresos sin conexión que chocaron con otro. Hay que revisarlos a mano.
    const conflicts = await q<{
      ticket_id: string;
      holder: string;
      first_at: string;
      first_cp: string;
      later_cp: string;
      later_at: string;
    }>(sql`
      select t.id as ticket_id, t.holder_name as holder, p.entered_at as first_at, c1.name as first_cp, c2.name as later_cp, en.occurred_at as later_at
      from access.entry en
      join tickets.ticket t on t.id = en.ticket_id
      join access.presence p on p.ticket_id = en.ticket_id and p.session_id = en.session_id
      join catalog.checkpoint c1 on c1.id = p.checkpoint_id
      join catalog.checkpoint c2 on c2.id = en.checkpoint_id
      where en.session_id = ${sessionId} and en.outcome = 'conflict'
      order by en.recorded_at desc limit 20`);

    const rejected = await q<{ reason: string; n: number }>(sql`
      select coalesce(a.reason, 'sin_motivo') as reason, count(*)::int as n
      from access.scan_attempt a join catalog.checkpoint c on c.id = a.checkpoint_id
      where c.venue_id = ${e.venueId} and a.result = 'rejected' and a.recorded_at > now() - interval '60 minutes'
      group by 1 order by 2 desc`);

    // Quien intenta entrar con una entrada ya usada: señal de captura de pantalla compartida o fotocopia.
    const repeated = await q<{ holder: string; checkpoint: string; at: string }>(sql`
      select coalesce(t.holder_name, '(desconocido)') as holder, c.name as checkpoint, a.occurred_at as at
      from access.scan_attempt a
      join catalog.checkpoint c on c.id = a.checkpoint_id
      left join tickets.ticket t on t.id = a.ticket_id
      where c.venue_id = ${e.venueId} and a.reason = 'already_used' and a.recorded_at > now() - interval '60 minutes'
      order by a.recorded_at desc limit 20`);

    const issued = sectors.reduce((n, x) => n + num(x.issued), 0);
    const entered = sectors.reduce((n, x) => n + num(x.entered), 0);
    return {
      at: new Date(now).toISOString(),
      totals: { issued, entered, pending: issued - entered, voided: num(voided?.n), lastMinute: num(last?.n) },
      sectors: sectors.map((x) => ({ id: x.id, name: x.name, capacity: num(x.capacity), issued: num(x.issued), entered: num(x.entered) })),
      checkpoints: checkpoints.map((c) => ({
        id: c.id,
        name: c.name,
        entered: num(c.entered),
        lastActivity: c.last_activity ? new Date(c.last_activity).toISOString() : null,
      })),
      perMinute,
      conflicts: conflicts.map((c) => ({
        ticketId: c.ticket_id,
        holder: c.holder,
        firstAt: new Date(c.first_at).toISOString(),
        firstCheckpoint: c.first_cp,
        laterCheckpoint: c.later_cp,
        laterAt: new Date(c.later_at).toISOString(),
      })),
      rejected: Object.fromEntries(rejected.map((r) => [r.reason, num(r.n)])),
      repeated: repeated.map((r) => ({ holder: r.holder, checkpoint: r.checkpoint, at: new Date(r.at).toISOString() })),
    };
  });
}

export interface EventReport {
  event: { id: string; name: string; status: string };
  sessions: { id: string; idx: number; startsAt: string; issued: number; entered: number; absent: number }[];
  sectors: { name: string; issued: number; voided: number; courtesy: number; revenue: number }[];
  money: { gross: number; refunds: number; net: number; byMethod: Record<string, number>; refundsByMethod: Record<string, number> };
  access: { rejectedByReason: Record<string, number>; conflicts: number; manual: number };
}

/** Cierre del evento: quién vino, quién faltó, cuánto se recaudó y qué pasó en las puertas. */
export async function eventReport(db: Db, organizerId: string, eventId: string): Promise<EventReport> {
  const { e } = await eventAndSession(db, organizerId, eventId);
  return withTenant(db, organizerId, async (tx) => {
    const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => tx.execute<T>(query).then((r) => r.rows);

    const sessions = await q<{ id: string; idx: number; starts_at: string; issued: number; entered: number }>(sql`
      select s.id, s.idx, s.starts_at,
        (select count(*)::int from tickets.ticket t where t.event_id = ${eventId} and t.status = 'issued' and (t.session_mask & (1 << s.idx)) <> 0) as issued,
        (select count(*)::int from access.presence p where p.session_id = s.id) as entered
      from catalog.event_session s where s.event_id = ${eventId} order by s.idx`);

    const sectors = await q<{ name: string; issued: number; voided: number; courtesy: number; revenue: number }>(sql`
      select s.name,
        count(*) filter (where t.status = 'issued')::int as issued,
        count(*) filter (where t.status = 'void')::int as voided,
        count(*) filter (where t.status = 'issued' and t.price = 0)::int as courtesy,
        coalesce(sum(t.price) filter (where t.status = 'issued'), 0)::bigint as revenue
      from catalog.sector s left join tickets.ticket t on t.sector_id = s.id and t.event_id = ${eventId}
      where s.venue_id = ${e.venueId} group by s.id, s.name order by s.name`);

    const paid = await q<{ method: string; total: string }>(sql`
      select p.method, sum(p.amount)::bigint as total from sales.payment p join sales.orders o on o.id = p.order_id
      where o.event_id = ${eventId} group by p.method`);
    const refunded = await q<{ method: string; total: string }>(sql`
      select r.method, sum(r.amount)::bigint as total from sales.refund r join sales.orders o on o.id = r.order_id
      where o.event_id = ${eventId} group by r.method`);
    const byMethod = Object.fromEntries(paid.map((r) => [r.method, num(r.total)]));
    const refundsByMethod = Object.fromEntries(refunded.map((r) => [r.method, num(r.total)]));
    const gross = Object.values(byMethod).reduce((n, v) => n + v, 0);
    const refunds = Object.values(refundsByMethod).reduce((n, v) => n + v, 0);

    const rejected = await q<{ reason: string; n: number }>(sql`
      select coalesce(a.reason, 'sin_motivo') as reason, count(*)::int as n
      from access.scan_attempt a
      join catalog.checkpoint c on c.id = a.checkpoint_id
      left join tickets.ticket t on t.id = a.ticket_id
      where c.venue_id = ${e.venueId} and a.result = 'rejected'
        -- De este evento: por su entrada, o (QR falso, no vendida) por haber ocurrido cerca de sus fechas.
        and (t.event_id = ${eventId} or (t.id is null and exists (
          select 1 from catalog.event_session s where s.event_id = ${eventId}
            and a.recorded_at between s.starts_at - interval '24 hours' and s.ends_at + interval '24 hours')))
      group by 1 order by 2 desc`);
    const [conflicts] = await q<{ n: number }>(
      sql`select count(*)::int as n from access.entry en join tickets.ticket t on t.id = en.ticket_id where t.event_id = ${eventId} and en.outcome = 'conflict'`,
    );
    const [manual] = await q<{ n: number }>(
      sql`select count(*)::int as n from access.scan_attempt a join tickets.ticket t on t.id = a.ticket_id where t.event_id = ${eventId} and a.reason = 'manual'`,
    );

    return {
      event: { id: e.id, name: e.name, status: e.status },
      sessions: sessions.map((s) => ({
        id: s.id,
        idx: s.idx,
        startsAt: new Date(s.starts_at).toISOString(),
        issued: num(s.issued),
        entered: num(s.entered),
        absent: num(s.issued) - num(s.entered),
      })),
      sectors: sectors.map((s) => ({
        name: s.name,
        issued: num(s.issued),
        voided: num(s.voided),
        courtesy: num(s.courtesy),
        revenue: num(s.revenue),
      })),
      money: { gross, refunds, net: gross - refunds, byMethod, refundsByMethod },
      access: {
        rejectedByReason: Object.fromEntries(rejected.map((r) => [r.reason, num(r.n)])),
        conflicts: num(conflicts?.n),
        manual: num(manual?.n),
      },
    };
  });
}

export interface CashRow {
  shiftId: string;
  user: string;
  openedAt: string;
  closedAt: string | null;
  opening: number;
  cashSales: number;
  otherSales: number;
  cashRefunds: number;
  expected: number;
  declared: number | null;
  /** declarado - esperado; null mientras el turno sigue abierto. */
  difference: number | null;
}

/** Arqueo de todos los turnos de caja del período. Cualquier diferencia distinta de cero se ve de inmediato. */
export function cashReport(db: Db, organizerId: string, range: { from?: Date; to?: Date } = {}): Promise<CashRow[]> {
  return withTenant(db, organizerId, async (tx) => {
    const { rows } = await tx.execute<{
      id: string;
      user_name: string;
      opened_at: string;
      closed_at: string | null;
      opening: string;
      declared: string | null;
      cash_sales: string;
      other_sales: string;
      cash_refunds: string;
    }>(sql`
      select sh.id, u.name as user_name, sh.opened_at, sh.closed_at, sh.opening_amount as opening, sh.declared_amount as declared,
        coalesce((select sum(p.amount) from sales.payment p join sales.orders o on o.id = p.order_id where o.cash_shift_id = sh.id and p.method = 'cash'), 0) as cash_sales,
        coalesce((select sum(p.amount) from sales.payment p join sales.orders o on o.id = p.order_id where o.cash_shift_id = sh.id and p.method <> 'cash'), 0) as other_sales,
        coalesce((select sum(r.amount) from sales.refund r where r.cash_shift_id = sh.id and r.method = 'cash'), 0) as cash_refunds
      from cashier.cash_shift sh join identity.app_user u on u.id = sh.user_id
      where (${range.from ?? null}::timestamptz is null or sh.opened_at >= ${range.from ?? null}::timestamptz)
        and (${range.to ?? null}::timestamptz is null or sh.opened_at < ${range.to ?? null}::timestamptz)
      order by sh.opened_at desc limit 500`);
    return rows.map((r) => {
      const expected = num(r.opening) + num(r.cash_sales) - num(r.cash_refunds);
      const declared = r.declared === null ? null : num(r.declared);
      return {
        shiftId: r.id,
        user: r.user_name,
        openedAt: new Date(r.opened_at).toISOString(),
        closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
        opening: num(r.opening),
        cashSales: num(r.cash_sales),
        otherSales: num(r.other_sales),
        cashRefunds: num(r.cash_refunds),
        expected,
        declared,
        difference: declared === null ? null : declared - expected,
      };
    });
  });
}

// ---------- CSV ----------

/** Excel interpreta una celda que empieza con = + - @ como fórmula: se neutraliza para que un nombre malicioso no ejecute nada. */
const cell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  // Solo el texto se neutraliza: un numero negativo (-50000) debe seguir siendo numero para poder sumarlo.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV con `;` y BOM: así Excel en español lo abre bien, con tildes y columnas separadas. */
export function toCsv(header: string[], rows: unknown[][]): string {
  return `﻿${[header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}

export function ticketsCsv(db: Db, organizerId: string, eventId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const { rows } = await tx.execute<Record<string, string | number | null>>(sql`
      select t.id, t.holder_name, t.holder_document, s.name as sector, t.status, t.price, t.revision, o.buyer_name, o.id as order_id,
             t.created_at, min(p.entered_at) as entered_at, t.void_reason
      from tickets.ticket t
      join catalog.sector s on s.id = t.sector_id
      join sales.orders o on o.id = t.order_id
      left join access.presence p on p.ticket_id = t.id
      where t.event_id = ${eventId}
      group by t.id, s.name, o.buyer_name, o.id order by t.created_at`);
    return toCsv(
      [
        'Entrada',
        'Titular',
        'Documento',
        'Sector',
        'Estado',
        'Precio',
        'Reimpresiones',
        'Comprador',
        'Orden',
        'Vendida',
        'Ingresó',
        'Motivo de anulación',
      ],
      rows.map((r) => [
        r.id,
        r.holder_name,
        r.holder_document,
        r.sector,
        r.status === 'void' ? 'anulada' : r.entered_at ? 'ingresó' : 'vigente',
        r.price,
        r.revision,
        r.buyer_name,
        r.order_id,
        r.created_at,
        r.entered_at,
        r.void_reason,
      ]),
    );
  });
}

export function salesCsv(db: Db, organizerId: string, eventId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const { rows } = await tx.execute<Record<string, string | number | null>>(sql`
      select o.id, o.created_at, u.name as seller, o.buyer_name, o.buyer_document, o.total, o.status,
             (select count(*)::int from tickets.ticket t where t.order_id = o.id) as tickets,
             (select string_agg(p.method || ':' || p.amount || coalesce('/' || p.reference, ''), ', ') from sales.payment p where p.order_id = o.id) as payments
      from sales.orders o join identity.app_user u on u.id = o.seller_id
      where o.event_id = ${eventId} order by o.created_at`);
    return toCsv(
      ['Orden', 'Fecha', 'Vendedor', 'Comprador', 'Documento', 'Total', 'Estado', 'Entradas', 'Pagos'],
      rows.map((r) => [
        r.id,
        r.created_at,
        r.seller,
        r.buyer_name,
        r.buyer_document,
        r.total,
        r.status === 'voided' ? 'anulada' : 'completa',
        r.tickets,
        r.payments,
      ]),
    );
  });
}

export async function cashCsv(db: Db, organizerId: string, range: { from?: Date; to?: Date } = {}) {
  const rows = await cashReport(db, organizerId, range);
  return toCsv(
    [
      'Turno',
      'Cajero',
      'Abrió',
      'Cerró',
      'Efectivo inicial',
      'Ventas en efectivo',
      'Otras ventas',
      'Devoluciones en efectivo',
      'Efectivo esperado',
      'Efectivo declarado',
      'Diferencia',
    ],
    rows.map((r) => [
      r.shiftId,
      r.user,
      r.openedAt,
      r.closedAt,
      r.opening,
      r.cashSales,
      r.otherSales,
      r.cashRefunds,
      r.expected,
      r.declared,
      r.difference,
    ]),
  );
}
