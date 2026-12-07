import { createHash, randomBytes } from 'node:crypto';
import type { Grant } from '@acceso/contracts';
import { hash, verify } from '@node-rs/argon2';
import { eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { asApp, type Db, withTenant } from '../../db/client';
import { session } from '../../db/schema';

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

const sha256 = (token: string) => createHash('sha256').update(token).digest();

export async function login(
  db: Db,
  input: { organizer: string; document: string; secret: string },
  ttlHours: number,
): Promise<{ token: string; expiresAt: Date; user: Omit<AuthUser, 'sessionId' | 'grants'> } | null> {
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

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);
  await withTenant(db, u.organizer_id, (tx) =>
    tx.insert(session).values({ id: uuidv7(), organizerId: u.organizer_id, userId: u.user_id, tokenHash: sha256(token), expiresAt }),
  );
  return { token, expiresAt, user: { userId: u.user_id, organizerId: u.organizer_id, name: u.name, role: u.role } };
}

export async function authenticate(db: Db, token: string): Promise<AuthUser | null> {
  const rows = await asApp(
    db,
    async (tx) =>
      (
        await tx.execute<{ session_id: string; user_id: string; organizer_id: string; name: string; role: string; grants: Grant[] }>(
          sql`select * from identity.session_lookup(${sha256(token)})`,
        )
      ).rows,
  );
  const r = rows[0];
  return r
    ? { sessionId: r.session_id, userId: r.user_id, organizerId: r.organizer_id, name: r.name, role: r.role, grants: r.grants }
    : null;
}

export async function logout(db: Db, user: AuthUser): Promise<void> {
  await withTenant(db, user.organizerId, (tx) => tx.update(session).set({ revokedAt: new Date() }).where(eq(session.id, user.sessionId)));
}
