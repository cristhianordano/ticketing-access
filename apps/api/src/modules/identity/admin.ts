import { asc, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, withTenant } from '../../db/client';
import { appUser, roleAssignment, session } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';
import { hashSecret } from './auth';

interface Ctx {
  organizerId: string;
  actorId: string;
}

export function listUsers(db: Db, organizerId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const rows = await tx.select().from(appUser).orderBy(asc(appUser.name));
    // Nunca se devuelven los hashes.
    return rows.map((u) => ({
      id: u.id,
      name: u.name,
      document: u.document,
      role: u.role,
      active: u.active,
      expiresAt: u.expiresAt,
      createdAt: u.createdAt,
    }));
  });
}

export async function createUser(
  db: Db,
  c: Ctx,
  i: { name: string; document: string; role: string; secret: string; expiresAt?: string | null },
) {
  const expiresAt = i.expiresAt ? new Date(i.expiresAt) : null;
  if (expiresAt && expiresAt <= new Date()) throw new DomainError('INVALID_REQUEST', 'La fecha de vencimiento ya pasó');
  const hash = await hashSecret(i.secret);
  return withTenant(db, c.organizerId, async (tx) => {
    const id = uuidv7();
    await tx.insert(appUser).values({
      id,
      organizerId: c.organizerId,
      name: i.name,
      document: i.document,
      role: i.role,
      // La puerta entra con PIN; el resto con contraseña.
      ...(i.role === 'gate' ? { pinHash: hash } : { passwordHash: hash }),
      expiresAt,
    });
    // El organizador externo siempre es por evento: se asigna después, evento por evento.
    if (i.role !== 'external_organizer')
      await tx.insert(roleAssignment).values({ id: uuidv7(), organizerId: c.organizerId, userId: id, role: i.role, grantedBy: c.actorId });
    await record(tx, {
      ...c,
      action: 'user.created',
      entity: 'app_user',
      entityId: id,
      after: { name: i.name, document: i.document, role: i.role, expiresAt },
    });
    return { id };
  });
}

export function updateUser(db: Db, c: Ctx, userId: string, i: { name?: string; active?: boolean; expiresAt?: string | null }) {
  if (i.active === false && userId === c.actorId) throw new DomainError('FORBIDDEN', 'No puede desactivar su propio usuario');
  return withTenant(db, c.organizerId, async (tx) => {
    const [u] = await tx.select().from(appUser).where(eq(appUser.id, userId)).for('update');
    if (!u) throw new DomainError('NOT_FOUND', 'El usuario no existe');
    const expiresAt = i.expiresAt === undefined ? u.expiresAt : i.expiresAt ? new Date(i.expiresAt) : null;
    await tx
      .update(appUser)
      .set({ ...(i.name ? { name: i.name } : {}), ...(i.active !== undefined ? { active: i.active } : {}), expiresAt })
      .where(eq(appUser.id, userId));
    // Desactivar corta las sesiones al instante (session_lookup ya exige usuario activo); además se revocan.
    if (i.active === false) await tx.update(session).set({ revokedAt: new Date() }).where(eq(session.userId, userId));
    await record(tx, {
      ...c,
      action: 'user.updated',
      entity: 'app_user',
      entityId: userId,
      before: { name: u.name, active: u.active, expiresAt: u.expiresAt },
      after: i,
    });
    return { id: userId };
  });
}

export async function resetSecret(db: Db, c: Ctx, userId: string, secret: string) {
  const hash = await hashSecret(secret);
  return withTenant(db, c.organizerId, async (tx) => {
    const [u] = await tx.select().from(appUser).where(eq(appUser.id, userId)).for('update');
    if (!u) throw new DomainError('NOT_FOUND', 'El usuario no existe');
    await tx
      .update(appUser)
      .set(u.role === 'gate' ? { pinHash: hash } : { passwordHash: hash })
      .where(eq(appUser.id, userId));
    // Quien tenía la clave vieja pierde todas sus sesiones.
    await tx.update(session).set({ revokedAt: sql`now()` }).where(eq(session.userId, userId));
    await record(tx, { ...c, action: 'user.secret_reset', entity: 'app_user', entityId: userId });
    return { id: userId, role: u.role };
  });
}
