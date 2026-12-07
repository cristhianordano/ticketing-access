// Primer administrador de un organizador: genera el enlace de invitación.
// Uso: pnpm --filter @acceso/api identity:invite-admin --organizer demo --email persona@gmail.com --name "Nombre"
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config';
import { inviteUser, listUsers, reinvite, setGrants } from '../modules/identity/admin';
import { createDb } from './client';
import { organizer } from './schema';

const { values } = parseArgs({
  options: { organizer: { type: 'string' }, email: { type: 'string' }, name: { type: 'string' } },
});
if (!values.organizer || !values.email) {
  console.error('Faltan datos: --organizer <identificador> --email <correo> [--name <nombre>]');
  process.exit(1);
}

const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
const [org] = await db.select().from(organizer).where(eq(organizer.slug, values.organizer));
if (!org) {
  console.error(`No existe el organizador "${values.organizer}"`);
  process.exit(1);
}
const email = values.email.trim().toLowerCase();
// No hay un usuario que actúe: en la auditoría queda sin autor.
const ctx = { organizerId: org.id, actorId: null as unknown as string };
const existing = (await listUsers(db, org.id)).find((u) => u.email === email);
let token: string;
if (existing) {
  await setGrants(db, ctx, existing.id, [{ role: 'admin', eventId: null }]);
  token = (await reinvite(db, ctx, existing.id)).token;
} else {
  token = (await inviteUser(db, ctx, { name: values.name ?? email, email, grants: [{ role: 'admin', eventId: null }] })).token;
}
console.log(
  `\nEnlace de invitación para ${email} (un solo uso, 72 horas):\n\n  ${config.PUBLIC_URL.replace(/\/$/, '')}/?invitacion=${token}\n`,
);
await pool.end();
