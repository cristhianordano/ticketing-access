import { randomBytes } from 'node:crypto';
import type { Grant } from '@acceso/contracts';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { type Db, type Tx, withTenant } from '../../db/client';
import { appUser, event, invitation, roleAssignment, session } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';
import { hashSecret, sha256 } from './auth';

interface Ctx {
  organizerId: string;
  actorId: string;
}

export interface NewGrant extends Grant {
  expiresAt?: string | null;
}

const INVITATION_HOURS = 72;

const activeGrant = sql`${roleAssignment.revokedAt} is null and (${roleAssignment.expiresAt} is null or ${roleAssignment.expiresAt} > now())`;

export function listUsers(db: Db, organizerId: string) {
  return withTenant(db, organizerId, async (tx) => {
    const rows = await tx.select().from(appUser).orderBy(asc(appUser.name));
    const grants = await tx.select().from(roleAssignment).where(activeGrant);
    // Nunca se devuelven los hashes ni el identificador de Google.
    return rows.map((u) => ({
      id: u.id,
      name: u.name,
      document: u.document,
      email: u.email,
      /** Ya aceptó la invitación. */
      linked: !!u.googleSub,
      role: u.role,
      grants: grants.filter((g) => g.userId === u.id).map((g) => ({ role: g.role, eventId: g.eventId, expiresAt: g.expiresAt })),
      active: u.active,
      expiresAt: u.expiresAt,
      createdAt: u.createdAt,
    }));
  });
}

async function insertGrants(tx: Tx, c: Ctx, userId: string, grants: NewGrant[]) {
  const eventIds = [...new Set(grants.map((g) => g.eventId).filter((id): id is string => !!id))];
  if (eventIds.length) {
    // La seguridad por fila limita la consulta al organizador: un evento ajeno no aparece.
    const found = await tx.select({ id: event.id }).from(event).where(inArray(event.id, eventIds));
    if (found.length !== eventIds.length) throw new DomainError('NOT_FOUND', 'El evento no existe');
  }
  if (grants.some((g) => g.role === 'external_organizer' && !g.eventId))
    throw new DomainError('INVALID_REQUEST', 'El organizador externo se asigna evento por evento');
  if (!grants.length) return;
  await tx.insert(roleAssignment).values(
    grants.map((g) => ({
      id: uuidv7(),
      organizerId: c.organizerId,
      userId,
      role: g.role,
      eventId: g.eventId,
      expiresAt: g.expiresAt ? new Date(g.expiresAt) : null,
      grantedBy: c.actorId,
    })),
  );
}

/** Después de este cambio debe quedar al menos un administrador activo de todo el organizador. */
async function keepAnAdmin(tx: Tx) {
  const { rows } = await tx.execute(sql`
    select 1 from identity.app_user u join identity.role_assignment a on a.user_id = u.id
    where u.active and (u.expires_at is null or u.expires_at > now())
      and a.role = 'admin' and a.event_id is null and a.revoked_at is null and (a.expires_at is null or a.expires_at > now())
    limit 1`);
  if (!rows.length) throw new DomainError('FORBIDDEN', 'Debe quedar al menos un administrador');
}
/** Los cambios de permisos de un organizador van de a uno: dos administradores no pueden quitarse a la vez. */
const lockUsers = (tx: Tx, organizerId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${organizerId}:users`}, 0))`);

const newToken = () => randomBytes(32).toString('base64url');

async function insertInvitation(tx: Tx, c: Ctx, userId: string) {
  const token = newToken();
  await tx
    .update(invitation)
    .set({ usedAt: sql`now()` })
    .where(and(eq(invitation.userId, userId), isNull(invitation.usedAt)));
  await tx.insert(invitation).values({
    id: uuidv7(),
    organizerId: c.organizerId,
    userId,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + INVITATION_HOURS * 3_600_000),
    createdBy: c.actorId,
  });
  return token;
}

function expiry(value?: string | null) {
  const date = value ? new Date(value) : null;
  if (date && date <= new Date()) throw new DomainError('INVALID_REQUEST', 'La fecha de vencimiento ya pasó');
  return date;
}

/** Alta por invitación: el usuario queda creado con sus permisos y no puede entrar hasta vincular su cuenta de Google. */
export function inviteUser(db: Db, c: Ctx, i: { name: string; email: string; grants: NewGrant[]; expiresAt?: string | null }) {
  const expiresAt = expiry(i.expiresAt);
  const email = i.email.trim().toLowerCase();
  return withTenant(db, c.organizerId, async (tx) => {
    const id = uuidv7();
    // shortcut: `role` queda por compatibilidad hasta retirarlo (fase 5).
    await tx
      .insert(appUser)
      .values({ id, organizerId: c.organizerId, name: i.name, email, role: i.grants[0]?.role ?? 'support', expiresAt });
    await insertGrants(tx, c, id, i.grants);
    const token = await insertInvitation(tx, c, id);
    await record(tx, { ...c, action: 'user.invited', entity: 'app_user', entityId: id, after: { name: i.name, email, grants: i.grants } });
    return { id, token };
  });
}

/** Enlace nuevo (venció, o la persona cambió de cuenta): desvincula la cuenta anterior y cierra sus sesiones. */
export function reinvite(db: Db, c: Ctx, userId: string) {
  if (userId === c.actorId) throw new DomainError('FORBIDDEN', 'No puede generar su propia invitación');
  return withTenant(db, c.organizerId, async (tx) => {
    const [u] = await tx.select().from(appUser).where(eq(appUser.id, userId)).for('update');
    if (!u?.email) throw new DomainError('NOT_FOUND', 'El usuario no existe o no tiene correo');
    await tx.update(appUser).set({ googleSub: null }).where(eq(appUser.id, userId));
    await tx.update(session).set({ revokedAt: sql`now()` }).where(eq(session.userId, userId));
    const token = await insertInvitation(tx, c, userId);
    await record(tx, { ...c, action: 'user.reinvited', entity: 'app_user', entityId: userId });
    return { id: userId, token };
  });
}

export function setGrants(db: Db, c: Ctx, userId: string, grants: NewGrant[]) {
  if (userId === c.actorId) throw new DomainError('FORBIDDEN', 'No puede cambiar sus propios permisos');
  return withTenant(db, c.organizerId, async (tx) => {
    await lockUsers(tx, c.organizerId);
    const [u] = await tx.select({ id: appUser.id }).from(appUser).where(eq(appUser.id, userId)).for('update');
    if (!u) throw new DomainError('NOT_FOUND', 'El usuario no existe');
    const before = await tx
      .update(roleAssignment)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(roleAssignment.userId, userId), isNull(roleAssignment.revokedAt)))
      .returning({ role: roleAssignment.role, eventId: roleAssignment.eventId });
    await insertGrants(tx, c, userId, grants);
    await keepAnAdmin(tx);
    await record(tx, { ...c, action: 'user.grants_changed', entity: 'app_user', entityId: userId, before, after: grants });
    return { id: userId };
  });
}

/** Usuario con documento y clave: solo existe con el acceso de desarrollo activado. */
export async function createUser(
  db: Db,
  c: Ctx,
  i: { name: string; document: string; role: string; secret: string; expiresAt?: string | null },
) {
  const expiresAt = expiry(i.expiresAt);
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
    // El organizador externo siempre es por evento: se asigna después.
    if (i.role !== 'external_organizer') await insertGrants(tx, c, id, [{ role: i.role as Grant['role'], eventId: null }]);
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
    await lockUsers(tx, c.organizerId);
    const [u] = await tx.select().from(appUser).where(eq(appUser.id, userId)).for('update');
    if (!u) throw new DomainError('NOT_FOUND', 'El usuario no existe');
    const expiresAt = i.expiresAt === undefined ? u.expiresAt : i.expiresAt ? new Date(i.expiresAt) : null;
    await tx
      .update(appUser)
      .set({ ...(i.name ? { name: i.name } : {}), ...(i.active !== undefined ? { active: i.active } : {}), expiresAt })
      .where(eq(appUser.id, userId));
    if (i.active === false || i.expiresAt !== undefined) await keepAnAdmin(tx);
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
