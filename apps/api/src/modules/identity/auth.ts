import { createHash, randomBytes } from 'node:crypto';
import type { Grant } from '@acceso/contracts';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { asApp, type Db, withTenant } from '../../db/client';
import { appUser, invitation, session } from '../../db/schema';
import { DomainError } from '../../errors';
import { record } from '../audit';
import type { DeviceKey } from './device';
import type { Identity } from './oidc';

// Argon2id con los parámetros mínimos recomendados por OWASP (19 MiB, 2 pasadas).
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashSecret = (secret: string) => hash(secret, ARGON);

// Se verifica contra un hash falso cuando el usuario no existe: así no se nota por el tiempo de respuesta.
let dummyHash: Promise<string> | undefined;
const fakeHash = () => {
  dummyHash ??= hashSecret('sin-usuario');
  return dummyHash;
};

export interface AuthUser {
  sessionId: string;
  userId: string;
  organizerId: string;
  name: string;
  role: string;
  /** Asignaciones vigentes: de aquí salen los permisos. */
  grants: Grant[];
  authMethod: 'google' | 'password';
  /** Celular al que está atada la sesión. */
  deviceId: string | null;
  deviceKey: DeviceKey | null;
}

type LookupRow = {
  user_id: string;
  organizer_id: string;
  name: string;
  role: string;
  password_hash: string | null;
  pin_hash: string | null;
  active: boolean;
  /** Texto ISO: las consultas SQL directas no convierten fechas. */
  expires_at: string | null;
};

export const sha256 = (token: string) => createHash('sha256').update(token).digest();

/** Solo se guarda el hash del token. */
export async function createSession(
  db: Db,
  i: { organizerId: string; userId: string; ttlHours: number; authMethod: 'google' | 'password' },
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + i.ttlHours * 3_600_000);
  await withTenant(db, i.organizerId, (tx) =>
    tx.insert(session).values({
      id: uuidv7(),
      organizerId: i.organizerId,
      userId: i.userId,
      tokenHash: sha256(token),
      expiresAt,
      authMethod: i.authMethod,
    }),
  );
  return { token, expiresAt };
}

/** Acceso con documento y clave: solo desarrollo y pruebas. */
export async function login(
  db: Db,
  input: { organizer: string; document: string; secret: string },
  ttlHours: number,
): Promise<{ token: string; expiresAt: Date; user: Pick<AuthUser, 'userId' | 'organizerId' | 'name' | 'role'> } | null> {
  const rows = await asApp(
    db,
    async (tx) => (await tx.execute<LookupRow>(sql`select * from identity.auth_lookup(${input.organizer}, ${input.document})`)).rows,
  );
  const u = rows[0];
  const usable = u && u.active && (!u.expires_at || new Date(u.expires_at) > new Date());
  // La puerta entra con PIN; el resto con contraseña.
  const stored = usable ? (u.role === 'gate' ? u.pin_hash : u.password_hash) : null;
  const ok = await verify(stored ?? (await fakeHash()), input.secret).catch(() => false);
  if (!usable || !stored || !ok) return null;

  const created = await createSession(db, { organizerId: u.organizer_id, userId: u.user_id, ttlHours, authMethod: 'password' });
  return { ...created, user: { userId: u.user_id, organizerId: u.organizer_id, name: u.name, role: u.role } };
}

export async function authenticate(db: Db, token: string): Promise<AuthUser | null> {
  const rows = await asApp(
    db,
    async (tx) =>
      (
        await tx.execute<{
          session_id: string;
          user_id: string;
          organizer_id: string;
          name: string;
          role: string;
          grants: Grant[];
          auth_method: 'google' | 'password';
          device_id: string | null;
          device_key: DeviceKey | null;
        }>(sql`select * from identity.session_lookup(${sha256(token)})`)
      ).rows,
  );
  const r = rows[0];
  return r
    ? {
        sessionId: r.session_id,
        userId: r.user_id,
        organizerId: r.organizer_id,
        name: r.name,
        role: r.role,
        grants: r.grants,
        authMethod: r.auth_method,
        deviceId: r.device_id,
        deviceKey: r.device_key,
      }
    : null;
}

export async function logout(db: Db, user: AuthUser): Promise<void> {
  await withTenant(db, user.organizerId, (tx) => tx.update(session).set({ revokedAt: new Date() }).where(eq(session.id, user.sessionId)));
}

/**
 * Vincula la cuenta de Google con el usuario invitado. El enlace sirve una vez y solo para el correo invitado.
 * Los motivos de rechazo son códigos: la pantalla los traduce.
 */
export async function acceptInvitation(db: Db, token: string, identity: Identity): Promise<void> {
  const [found] = await asApp(
    db,
    async (tx) =>
      (
        await tx.execute<{ invitation_id: string; organizer_id: string; user_id: string; email: string }>(
          sql`select * from identity.invitation_lookup(${sha256(token)})`,
        )
      ).rows,
  );
  if (!found) throw new DomainError('FORBIDDEN', 'invitacion_invalida');
  if (!identity.emailVerified || identity.email !== found.email) throw new DomainError('FORBIDDEN', 'otro_correo');
  await withTenant(db, found.organizer_id, async (tx) => {
    const claimed = await tx
      .update(invitation)
      .set({ usedAt: sql`now()` })
      .where(and(eq(invitation.id, found.invitation_id), isNull(invitation.usedAt)))
      .returning({ id: invitation.id });
    if (claimed.length === 0) throw new DomainError('FORBIDDEN', 'invitacion_invalida');
    await tx.update(appUser).set({ googleSub: identity.sub }).where(eq(appUser.id, found.user_id));
    await record(tx, {
      organizerId: found.organizer_id,
      actorId: found.user_id,
      action: 'user.invitation_accepted',
      entity: 'app_user',
      entityId: found.user_id,
    });
  });
}

export interface Membership {
  userId: string;
  organizerId: string;
  slug: string;
  organizerName: string;
}

export async function membershipsOf(db: Db, sub: string): Promise<Membership[]> {
  const rows = await asApp(
    db,
    async (tx) =>
      (
        await tx.execute<{ user_id: string; organizer_id: string; slug: string; organizer_name: string }>(
          sql`select * from identity.google_memberships(${sub})`,
        )
      ).rows,
  );
  return rows.map((r) => ({ userId: r.user_id, organizerId: r.organizer_id, slug: r.slug, organizerName: r.organizer_name }));
}
