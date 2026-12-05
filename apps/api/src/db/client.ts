import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 20 });
  // Sin este manejador, un reinicio de la base en una conexión inactiva tumbaría todo el proceso.
  pool.on('error', (err) => console.error('Error en una conexión inactiva de la base:', err.message));
  return { pool, db: drizzle(pool, { schema }) as Db };
}

/**
 * Toda operación de negocio corre aquí. La transacción pasa al rol sin privilegios de dueño y declara
 * su organizador: PostgreSQL (Row Level Security) solo muestra y deja escribir filas de ese organizador.
 */
export function withTenant<T>(db: Db, organizerId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role acceso_app`);
    await tx.execute(sql`select set_config('app.organizer_id', ${organizerId}, true)`);
    return fn(tx);
  });
}

/** Para lo que ocurre antes de conocer al organizador (login, reconocer un token): solo ejecuta las funciones de identity. */
export function asApp<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role acceso_app`);
    return fn(tx);
  });
}
