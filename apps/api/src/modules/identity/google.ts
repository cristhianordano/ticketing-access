import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client';
import { DomainError } from '../../errors';
import { acceptInvitation, createSession, type Membership, membershipsOf } from './auth';
import { type Challenge, type IdentityProvider, newChallenge, sealer } from './oidc';

export const APPS = { panel: { cookie: 'session', home: '/' }, puerta: { cookie: 'door_session', home: '/puerta/' } } as const;
export type AppName = keyof typeof APPS;

export interface GoogleDeps {
  provider: IdentityProvider;
  /** Secreto del cliente OAuth: de él se deriva la clave de las cookies del viaje a Google. */
  secret: string;
}

interface Trip extends Challenge {
  app: AppName;
  invite?: string;
}

const FLOW = 'oidc';
const PENDING = 'oidc_pending';

/** Rutas del inicio de sesión con Google (ver docs/adr/0002). */
export function googleRoutes(
  app: FastifyInstance,
  o: { db: Db; google: GoogleDeps; publicUrl: string; secureCookies: boolean; ttlHours: number },
) {
  const { db, google } = o;
  const box = sealer(google.secret);
  const base = o.publicUrl.replace(/\/$/, '');
  const redirectUri = `${base}/v1/auth/google/callback`;
  // Lax: el regreso desde Google es una navegación entre sitios y con Strict la cookie no viajaría.
  const temp = { httpOnly: true, sameSite: 'lax' as const, secure: o.secureCookies, path: '/v1/auth' };
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };

  async function enter(reply: FastifyReply, name: AppName, m: Membership) {
    const { token, expiresAt } = await createSession(db, {
      organizerId: m.organizerId,
      userId: m.userId,
      ttlHours: o.ttlHours,
      authMethod: 'google',
    });
    reply.setCookie(APPS[name].cookie, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: o.secureCookies,
      path: '/',
      // La sesión de puerta se extiende al descargar el evento: la cookie dura lo máximo y el servidor decide.
      expires: name === 'puerta' ? new Date(Date.now() + 8 * 86_400_000) : expiresAt,
    });
  }

  app.get('/v1/auth/google/start', limit, async (req, reply) => {
    const q = z.object({ app: z.enum(['panel', 'puerta']).default('panel'), invite: z.string().max(100).optional() }).parse(req.query);
    const trip: Trip = { ...newChallenge(), app: q.app, invite: q.invite };
    reply.setCookie(FLOW, box.seal(trip, 600), { ...temp, maxAge: 600 });
    return reply.redirect(await google.provider.authorizationUrl(trip, redirectUri));
  });

  app.get('/v1/auth/google/callback', limit, async (req, reply) => {
    const trip = box.open<Trip>(req.cookies[FLOW]);
    reply.clearCookie(FLOW, { path: temp.path });
    if (!trip) return reply.redirect('/?error=vencido');
    const { home } = APPS[trip.app];
    try {
      const identity = await google.provider.exchange(new URL(req.url, base), trip);
      if (trip.invite) await acceptInvitation(db, trip.invite, identity);
      const found = await membershipsOf(db, identity.sub);
      if (found.length === 0) return reply.redirect(`${home}?error=sin_acceso`);
      if (found.length > 1) {
        reply.setCookie(PENDING, box.seal({ sub: identity.sub, app: trip.app }, 300), { ...temp, maxAge: 300 });
        return reply.redirect(`${home}?elegir=1`);
      }
      await enter(reply, trip.app, found[0] as Membership);
      return reply.redirect(home);
    } catch (err) {
      if (err instanceof DomainError) return reply.redirect(`${home}?error=${encodeURIComponent(err.message)}`);
      req.log.warn(err);
      return reply.redirect(`${home}?error=google`);
    }
  });

  const pending = (req: FastifyRequest) => {
    const p = box.open<{ sub: string; app: AppName }>(req.cookies[PENDING]);
    if (!p) throw new DomainError('UNAUTHENTICATED', 'Vuelva a entrar con Google');
    return p;
  };

  app.get('/v1/auth/memberships', async (req) => ({
    memberships: (await membershipsOf(db, pending(req).sub)).map((m) => ({ organizer: m.slug, name: m.organizerName })),
  }));

  app.post('/v1/auth/select', limit, async (req, reply) => {
    const p = pending(req);
    const { organizer } = z.object({ organizer: z.string().max(60) }).parse(req.body);
    const m = (await membershipsOf(db, p.sub)).find((x) => x.slug === organizer);
    if (!m) throw new DomainError('FORBIDDEN', 'No tiene acceso a ese organizador');
    await enter(reply, p.app, m);
    reply.clearCookie(PENDING, { path: temp.path });
    return reply.code(204).send();
  });
}
