import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadConfig } from '../config';
import { createDb } from './client';

const { db, pool } = createDb(loadConfig().DATABASE_URL);
await migrate(db, { migrationsFolder: new URL('../../migrations', import.meta.url).pathname });
await pool.end();
console.log('Migraciones aplicadas');
