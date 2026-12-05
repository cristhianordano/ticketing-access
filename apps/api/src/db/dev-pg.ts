// PostgreSQL embebido y persistente para desarrollo sin Docker. Datos en ~/.acceso-pgdata (el disco de Windows no admite los permisos que exige PostgreSQL) (puerto 5432).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import EmbeddedPostgres from 'embedded-postgres';

const databaseDir = `${homedir()}/.acceso-pgdata`;
const fresh = !existsSync(databaseDir);
const pg = new EmbeddedPostgres({ databaseDir, user: 'acceso', password: 'acceso_dev', port: 5432, persistent: true, onLog: () => {} });
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase('acceso');
console.log('PostgreSQL listo en :5432');
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, async () => {
    await pg.stop();
    process.exit(0);
  });
