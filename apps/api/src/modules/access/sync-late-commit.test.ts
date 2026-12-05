import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld, startTestDb } from '../../test/helpers';
import { sell } from '../sales/sell';
import { changes, snapshot } from './sync';

let t: Awaited<ReturnType<typeof startTestDb>>;
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => {
  await t.stop();
});

// H09 (docs/PLAN-MEJORAS.md): la sincronización incremental usa updated_at con una ventana de 5 s.
// Una anulación hecha por una transacción lenta, que confirma después de que el celular ya pidió cambios,
// queda fuera de la ventana y nunca llega al celular. Esa entrada podría ingresar sin conexión.
// `it.fails` hace que hoy pase como "falla esperada". Al corregir H09 (paso 1.1) hay que cambiarlo a `it`.
describe('sincronización: cambio confirmado tarde', () => {
  it.fails('una anulación de una transacción lenta llega al celular en la siguiente sincronización', async () => {
    const w = await seedWorld(t.db);
    const sold = await sell(t.db, {
      organizerId: w.organizerId,
      eventId: w.eventId,
      sellerId: w.cashierId,
      buyer: { name: 'Ana Gómez', document: '1234567' },
      items: [{ rateId: w.generalRateId, holders: [{ name: 'Ana Gómez', document: '1234567' }] }],
      payments: [{ method: 'cash', amount: 50_000 }],
      idempotencyKey: uuidv7(),
    });
    const ticketId = sold.tickets[0]!.id;
    const q = { organizerId: w.organizerId, checkpointId: w.gateId, sessionId: w.sessionId };

    // El celular descarga todo y guarda el cursor.
    const first = await snapshot(t.db, q);

    // Una transacción lenta anula la entrada (su updated_at es de hace 10 s) pero todavía no confirma.
    const slow = await t.pool.connect();
    try {
      await slow.query('begin');
      await slow.query(`update tickets.ticket set status = 'void', updated_at = now() - interval '10 seconds' where id = $1`, [ticketId]);

      // Mientras tanto el celular pide cambios: no ve nada (correcto, no está confirmado) y recibe un cursor nuevo.
      const during = await changes(t.db, { ...q, since: new Date(first.cursor) });
      expect(during.tickets.find((x) => x.id === ticketId)?.status).not.toBe('void');

      await slow.query('commit');

      // La siguiente sincronización, con el cursor recibido, tiene que traer la anulación.
      const after = await changes(t.db, { ...q, since: new Date(during.cursor) });
      expect(after.tickets.find((x) => x.id === ticketId)?.status).toBe('void');
    } finally {
      slow.release();
    }
  });
});
