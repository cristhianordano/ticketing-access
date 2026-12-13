import { eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../db/client';
import { auditLog, event, rate, ticket } from '../../db/schema';
import { DomainError } from '../../errors';
import { seedWorld, startTestDb, type World } from '../../test/helpers';
import { type SaleInput, sell } from './sell';

let t: Awaited<ReturnType<typeof startTestDb>>;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => {
  await t.stop();
});

const person = (n: number) => ({ name: `Persona ${n}`, document: `${1_000_000 + n}` });

function saleFor(w: World, n: number, over: Partial<SaleInput> = {}): SaleInput {
  return {
    organizerId: w.organizerId,
    eventId: w.eventId,
    sellerId: w.cashierId,
    buyer: person(n),
    items: [{ rateId: w.generalRateId, holders: [person(n)] }],
    payments: [{ method: 'cash', amount: 50_000 }],
    idempotencyKey: uuidv7(),
    ...over,
  };
}

const soldOf = async (w: World) =>
  (await withTenant(t.db, w.organizerId, (tx) => tx.select().from(rate).where(eq(rate.id, w.generalRateId))))[0]!.sold;

describe('nombre y documento coherentes', () => {
  const ana = { name: 'Ana Gómez', document: '3841926' };
  const otra = { name: 'María Benítez', document: '3841926' };
  const withHolder = (w: World, p: typeof ana, over: Partial<SaleInput> = {}) =>
    saleFor(w, 1, { buyer: p, items: [{ rateId: w.generalRateId, holders: [p] }], ...over });

  it('rechaza un documento que ya figura con otro nombre, aunque cambien tildes, mayúsculas u orden', async () => {
    const w = await seedWorld(t.db);
    await sell(t.db, withHolder(w, ana));
    await expect(sell(t.db, withHolder(w, otra))).rejects.toMatchObject({ code: 'IDENTITY_CONFLICT' });
    const same = { name: 'gomez, ANA', document: ana.document };
    await expect(sell(t.db, withHolder(w, same))).resolves.toMatchObject({ replayed: false });
  });

  it('rechaza dos nombres para un mismo documento dentro de la misma venta', async () => {
    const w = await seedWorld(t.db);
    await expect(
      sell(t.db, saleFor(w, 2, { buyer: ana, items: [{ rateId: w.generalRateId, holders: [ana, otra] }] })),
    ).rejects.toMatchObject({ code: 'IDENTITY_CONFLICT' });
  });

  it('un supervisor puede confirmarlo y queda en la auditoría', async () => {
    const w = await seedWorld(t.db);
    await sell(t.db, withHolder(w, ana));
    await sell(t.db, withHolder(w, otra, { identityConfirmed: true }));
    const log = await withTenant(t.db, w.organizerId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, 'sale.identity_confirmed')),
    );
    expect(log).toHaveLength(1);
  });
});

describe('nombre opcional por evento', () => {
  const sinNombre = (w: World) =>
    saleFor(w, 3, {
      buyer: { name: '', document: '3841926' },
      items: [{ rateId: w.generalRateId, holders: [{ name: '', document: '3841926' }] }],
    });
  const setRequired = (w: World, value: boolean) =>
    withTenant(t.db, w.organizerId, (tx) => tx.update(event).set({ requireHolderName: value }).where(eq(event.id, w.eventId)));

  it('lo exige por defecto', async () => {
    const w = await seedWorld(t.db);
    await expect(sell(t.db, sinNombre(w))).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('con el nombre dispensado vende solo con documento, pero el documento sigue siendo obligatorio', async () => {
    const w = await seedWorld(t.db);
    await setRequired(w, false);
    await expect(sell(t.db, sinNombre(w))).resolves.toMatchObject({ replayed: false });
    const noDoc = saleFor(w, 4, {
      buyer: { name: '', document: '' },
      items: [{ rateId: w.generalRateId, holders: [{ name: '', document: '' }] }],
    });
    await expect(sell(t.db, noDoc)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });
});

describe('cédula opcional por evento', () => {
  const anonima = (w: World) =>
    saleFor(w, 5, { buyer: { name: '', document: '' }, items: [{ rateId: w.generalRateId, holders: [{ name: '', document: '' }] }] });
  const set = (w: World, values: { requireHolderName?: boolean; requireHolderDocument?: boolean }) =>
    withTenant(t.db, w.organizerId, (tx) => tx.update(event).set(values).where(eq(event.id, w.eventId)));

  it('sin cédula ni nombre solo vende si el evento dispensó los dos', async () => {
    const w = await seedWorld(t.db);
    await expect(sell(t.db, anonima(w))).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await set(w, { requireHolderName: false });
    await expect(sell(t.db, anonima(w))).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringMatching(/cédula/) });
    await set(w, { requireHolderDocument: false });
    await expect(sell(t.db, anonima(w))).resolves.toMatchObject({ replayed: false });
  });

  it('con la cédula dispensada el tope por comprador solo cuenta dentro de la venta', async () => {
    const w = await seedWorld(t.db, { maxPerDocument: 2 });
    await set(w, { requireHolderName: false, requireHolderDocument: false });
    const two = (n: number) =>
      saleFor(w, n, {
        buyer: { name: '', document: '' },
        items: [
          {
            rateId: w.generalRateId,
            holders: [
              { name: '', document: '' },
              { name: '', document: '' },
            ],
          },
        ],
        payments: [{ method: 'cash', amount: 100_000 }],
      });
    await sell(t.db, two(6));
    await sell(t.db, two(7)); // otro comprador anónimo: no se suma al anterior
    const three = saleFor(w, 8, {
      buyer: { name: '', document: '' },
      items: [{ rateId: w.generalRateId, holders: [1, 2, 3].map(() => ({ name: '', document: '' })) }],
      payments: [{ method: 'cash', amount: 150_000 }],
    });
    await expect(sell(t.db, three)).rejects.toMatchObject({ code: 'DOCUMENT_LIMIT' });
  });
});

describe('venta', () => {
  it('vende, descuenta cupo y deja auditoría', async () => {
    const w = await seedWorld(t.db);
    const r = await sell(
      t.db,
      saleFor(w, 1, {
        items: [{ rateId: w.generalRateId, holders: [person(1), person(2)] }],
        payments: [{ method: 'cash', amount: 100_000 }],
      }),
    );
    expect(r.total).toBe(100_000);
    expect(r.tickets).toHaveLength(2);
    expect(r.tickets[0]).toMatchObject({ sessionMask: 1, revision: 0, keyId: 1 });
    expect(await soldOf(w)).toBe(2);
    const logs = await withTenant(t.db, w.organizerId, (tx) => tx.select().from(auditLog));
    expect(logs.map((l) => l.action)).toEqual(['sale.completed']);
  });

  it('cupo 10 con 30 cajas pidiendo a la vez: se venden exactamente 10', async () => {
    const w = await seedWorld(t.db, { quota: 10 });
    const results = await Promise.allSettled(Array.from({ length: 30 }, (_, n) => sell(t.db, saleFor(w, n))));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(10);
    expect(failed.every((f) => f.reason instanceof DomainError && f.reason.code === 'SOLD_OUT')).toBe(true);
    expect(await soldOf(w)).toBe(10);
  });

  it('la misma clave de idempotencia, incluso simultánea, crea una sola orden', async () => {
    const w = await seedWorld(t.db);
    const input = saleFor(w, 1);
    const results = await Promise.all(Array.from({ length: 5 }, () => sell(t.db, input)));
    expect(new Set(results.map((r) => r.orderId)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await soldOf(w)).toBe(1);
  });

  it('límite por documento, aun con ventas simultáneas', async () => {
    const w = await seedWorld(t.db, { maxPerDocument: 10, quota: 100 });
    const buyer = person(99);
    const three = [person(1), person(2), person(3)];
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        sell(
          t.db,
          saleFor(w, 99, { buyer, items: [{ rateId: w.generalRateId, holders: three }], payments: [{ method: 'cash', amount: 150_000 }] }),
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3); // 3 × 3 = 9 ≤ 10; la cuarta pasaría a 12
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(failed.every((f) => f.reason instanceof DomainError && f.reason.code === 'DOCUMENT_LIMIT')).toBe(true);
  });

  it('si el pago no cuadra, no se descuenta cupo', async () => {
    const w = await seedWorld(t.db);
    await expect(sell(t.db, saleFor(w, 1, { payments: [{ method: 'cash', amount: 1 }] }))).rejects.toMatchObject({
      code: 'PAYMENT_MISMATCH',
    });
    expect(await soldOf(w)).toBe(0);
  });

  it('POS y transferencia exigen número de operación', async () => {
    const w = await seedWorld(t.db);
    await expect(sell(t.db, saleFor(w, 1, { payments: [{ method: 'pos', amount: 50_000 }] }))).rejects.toThrow();
    expect(await soldOf(w)).toBe(0);
    await expect(
      sell(t.db, saleFor(w, 2, { payments: [{ method: 'transfer', amount: 50_000, reference: 'OP-123' }] })),
    ).resolves.toMatchObject({ total: 50_000 });
  });

  it('sin turno de caja abierto no se vende', async () => {
    const w = await seedWorld(t.db);
    await t.pool.query(`update cashier.cash_shift set closed_at = now() where user_id = $1`, [w.cashierId]);
    await expect(sell(t.db, saleFor(w, 1))).rejects.toMatchObject({ code: 'NO_OPEN_SHIFT' });
  });

  it('un cajero no puede tener dos turnos abiertos', async () => {
    const w = await seedWorld(t.db);
    await expect(
      t.pool.query(`insert into cashier.cash_shift (id, organizer_id, user_id) values ($1, $2, $3)`, [
        uuidv7(),
        w.organizerId,
        w.cashierId,
      ]),
    ).rejects.toThrow();
  });

  it('un evento que no está a la venta no vende', async () => {
    const w = await seedWorld(t.db);
    await t.pool.query(`update catalog.event set status = 'closed' where id = $1`, [w.eventId]);
    await expect(sell(t.db, saleFor(w, 1))).rejects.toMatchObject({ code: 'EVENT_NOT_ON_SALE' });
  });

  it('rechaza pedidos mal formados antes de tocar la base', async () => {
    const w = await seedWorld(t.db);
    await expect(sell(t.db, saleFor(w, 1, { items: [{ rateId: w.generalRateId, holders: [] }] }))).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
    await expect(
      sell(t.db, saleFor(w, 1, { items: [{ rateId: w.generalRateId, holders: [{ name: ' ', document: '1' }] }] })),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(sell(t.db, saleFor(w, 1, { payments: [{ method: 'cash', amount: -5 }] }))).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });
});

describe('aislamiento y garantías de la base', () => {
  it('un organizador no ve ni usa datos de otro', async () => {
    const a = await seedWorld(t.db);
    const b = await seedWorld(t.db);
    await sell(t.db, saleFor(a, 1));

    const seenByB = await withTenant(t.db, b.organizerId, (tx) => tx.select().from(ticket));
    expect(seenByB.filter((x) => x.organizerId === a.organizerId)).toHaveLength(0);

    // B intenta vender en el evento de A: para B ese evento no existe.
    await expect(sell(t.db, saleFor(a, 2, { organizerId: b.organizerId, sellerId: b.cashierId }))).rejects.toMatchObject({
      code: 'EVENT_NOT_ON_SALE',
    });
    expect(await soldOf(a)).toBe(1);
  });

  it('sin declarar organizador no se ve nada', async () => {
    const w = await seedWorld(t.db);
    await sell(t.db, saleFor(w, 1));
    const rows = await t.db.transaction(async (tx) => {
      await tx.execute(sql`set local role acceso_app`);
      return tx.select().from(ticket);
    });
    expect(rows).toHaveLength(0);
  });

  it('toda tabla con organizer_id tiene Row Level Security activo', async () => {
    const { rows } = await t.pool.query(`
      select c.table_schema || '.' || c.table_name as tbl
      from information_schema.columns c
      join pg_class k on k.relname = c.table_name
      join pg_namespace n on n.oid = k.relnamespace and n.nspname = c.table_schema
      where c.column_name = 'organizer_id'
        and c.table_schema in ('org','identity','catalog','sales','cashier','tickets','access','audit')
        and not k.relrowsecurity`);
    expect(rows).toEqual([]);
  });

  it('la auditoría no se puede modificar ni borrar, ni siquiera como dueño', async () => {
    const w = await seedWorld(t.db);
    await sell(t.db, saleFor(w, 1));
    await expect(t.pool.query(`update audit.log set action = 'x'`)).rejects.toThrow(/solo inserción/);
    await expect(t.pool.query(`delete from audit.log`)).rejects.toThrow(/solo inserción/);
    await expect(t.pool.query(`truncate audit.log`)).rejects.toThrow(/solo inserción/);
  });

  it('la aplicación no puede borrar datos de negocio', async () => {
    const w = await seedWorld(t.db);
    await sell(t.db, saleFor(w, 1));
    await expect(withTenant(t.db, w.organizerId, (tx) => tx.delete(ticket))).rejects.toThrow();
  });

  it('la base rechaza una sobreventa aunque el código se equivoque', async () => {
    const w = await seedWorld(t.db, { quota: 3 });
    await expect(t.pool.query(`update catalog.rate set sold = 4 where id = $1`, [w.generalRateId])).rejects.toThrow(/rate_no_oversell_ck/);
  });

  it('anular una entrada exige motivo', async () => {
    const w = await seedWorld(t.db);
    const r = await sell(t.db, saleFor(w, 1));
    await expect(t.pool.query(`update tickets.ticket set status = 'void' where id = $1`, [r.tickets[0]!.id])).rejects.toThrow(
      /ticket_void_reason_ck/,
    );
    await expect(
      t.pool.query(`update tickets.ticket set status = 'void', void_reason = 'devolución' where id = $1`, [r.tickets[0]!.id]),
    ).resolves.toBeDefined();
  });
});
