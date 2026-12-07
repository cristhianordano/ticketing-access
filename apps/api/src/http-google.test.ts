// Inicio con Google de punta a punta contra un emisor OpenID Connect local, con la librería real.
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { checkAuthConfig, loadConfig } from './config';
import * as s from './db/schema';
import { oidcProvider } from './modules/identity/oidc';
import { DOCS, SECRETS, seedWorld, startTestDb, type World } from './test/helpers';

const CLIENT = { id: 'cliente-prueba', secret: 'secreto-de-prueba' };
const PUBLIC_URL = 'https://localhost:8443';

/** Lo que "Google" dirá en el próximo inicio. */
let account = { sub: 'g-1', email: 'ana@gmail.com', email_verified: true };
let issuer = '';
let server: Server;
const codes = new Map<string, { nonce: string; challenge: string }>();

let t: Awaited<ReturnType<typeof startTestDb>>;
let app: FastifyInstance;
let w: World;
let admin: { authorization: string };

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', issuer);
    const json = (body: unknown, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/.well-known/openid-configuration')
      return json({
        issuer,
        authorization_endpoint: `${issuer}/auth`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/keys`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
      });
    if (url.pathname === '/keys') return json({ keys: [jwk] });
    if (url.pathname === '/token') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', async () => {
        const form = new URLSearchParams(body);
        const grant = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        const proof = createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url');
        if (!grant || proof !== grant.challenge) return json({ error: 'invalid_grant' }, 400);
        const idToken = await new SignJWT({ ...account, nonce: grant.nonce })
          .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
          .setIssuer(issuer)
          .setAudience(CLIENT.id)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);
        json({ access_token: 'x', token_type: 'Bearer', id_token: idToken });
      });
      return;
    }
    json({ error: 'not_found' }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  t = await startTestDb();
  app = await buildApp({
    db: t.db,
    keys: { secretKey: () => undefined },
    devLogin: true,
    loginRateMax: 1000,
    publicUrl: PUBLIC_URL,
    google: { provider: oidcProvider({ issuer, clientId: CLIENT.id, clientSecret: CLIENT.secret }), secret: CLIENT.secret },
  });
  w = await seedWorld(t.db);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { organizer: w.slug, document: DOCS.admin, secret: SECRETS.admin },
  });
  admin = { authorization: `Bearer ${res.json().token}` };
});
afterAll(async () => {
  await app.close();
  await t.stop();
  server.close();
});

type Jar = Record<string, string>;
const cookies = (res: { cookies: { name: string; value: string }[] }, jar: Jar = {}) => {
  for (const c of res.cookies) {
    if (c.value) jar[c.name] = c.value;
    else delete jar[c.name];
  }
  return jar;
};

/** Recorre inicio → Google → regreso, como lo haría el navegador. */
async function signIn(query = '', tamper: (state: string) => string = (x) => x) {
  const start = await app.inject({ method: 'GET', url: `/v1/auth/google/start${query}` });
  const to = new URL(start.headers.location as string);
  expect(to.searchParams.get('code_challenge_method')).toBe('S256');
  expect(to.searchParams.get('redirect_uri')).toBe(`${PUBLIC_URL}/v1/auth/google/callback`);
  const code = uuidv7();
  codes.set(code, { nonce: to.searchParams.get('nonce') ?? '', challenge: to.searchParams.get('code_challenge') ?? '' });
  const jar = cookies(start);
  const back = await app.inject({
    method: 'GET',
    url: `/v1/auth/google/callback?code=${code}&state=${tamper(to.searchParams.get('state') ?? '')}`,
    cookies: jar,
  });
  return { location: back.headers.location as string, jar: cookies(back, jar), set: back.cookies };
}

const invite = async (email: string, grants = [{ role: 'cashier', eventId: null as string | null }]) => {
  const res = await app.inject({ method: 'POST', url: '/v1/admin/invitations', headers: admin, payload: { name: email, email, grants } });
  expect(res.statusCode).toBe(201);
  return { id: res.json().id as string, token: new URL(res.json().link).searchParams.get('invitacion') as string };
};
const me = (jar: Jar, extra: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: '/v1/auth/me', cookies: jar, headers: extra });

describe('inicio de sesión con Google', () => {
  it('una cuenta sin invitación no entra', async () => {
    account = { sub: 'g-extrano', email: 'extrano@gmail.com', email_verified: true };
    const r = await signIn();
    expect(r.location).toBe('/?error=sin_acceso');
    expect(r.jar.session).toBeUndefined();
  });

  it('la invitación solo sirve para el correo invitado, una vez; después se entra sin enlace', async () => {
    const { token } = await invite('Ana@Gmail.com');
    account = { sub: 'g-otro', email: 'otro@gmail.com', email_verified: true };
    expect((await signIn(`?invite=${token}`)).location).toBe('/?error=otro_correo');
    account = { sub: 'g-ana', email: 'ana@gmail.com', email_verified: false };
    expect((await signIn(`?invite=${token}`)).location).toBe('/?error=otro_correo');
    account = { sub: 'g-ana', email: 'ana@gmail.com', email_verified: true };
    const first = await signIn(`?invite=${token}`);
    expect(first.location).toBe('/');
    const session = first.set.find((c) => c.name === 'session');
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
    expect((await me(first.jar)).json()).toMatchObject({ grants: [{ role: 'cashier', eventId: null }] });
    expect((await signIn(`?invite=${token}`)).location).toBe('/?error=invitacion_invalida');
    expect((await signIn()).location).toBe('/');
  });

  it('un `state` que no coincide se rechaza', async () => {
    account = { sub: 'g-ana', email: 'ana@gmail.com', email_verified: true };
    expect((await signIn('', () => 'otro')).location).toBe('/?error=google');
    expect((await app.inject({ method: 'GET', url: '/v1/auth/google/callback?code=x&state=y' })).headers.location).toBe('/?error=vencido');
  });

  it('la puerta recibe su propia cookie, que solo vale con la cabecera de la puerta', async () => {
    const { token } = await invite('puerta@gmail.com', [{ role: 'gate', eventId: w.eventId }]);
    account = { sub: 'g-puerta', email: 'puerta@gmail.com', email_verified: true };
    const r = await signIn(`?app=puerta&invite=${token}`);
    expect(r.location).toBe('/puerta/');
    expect(r.jar.door_session).toBeDefined();
    expect((await me(r.jar)).statusCode).toBe(401);
    expect((await me(r.jar, { 'x-acceso-app': 'puerta' })).statusCode).toBe(200);
  });

  it('quien pertenece a dos organizadores elige uno', async () => {
    account = { sub: 'g-ana', email: 'ana@gmail.com', email_verified: true };
    const other = await seedWorld(t.db);
    await t.db.insert(s.appUser).values({
      id: uuidv7(),
      organizerId: other.organizerId,
      name: 'Ana',
      email: 'ana@gmail.com',
      googleSub: 'g-ana',
      role: 'support',
    });
    const r = await signIn();
    expect(r.location).toBe('/?elegir=1');
    const list = await app.inject({ method: 'GET', url: '/v1/auth/memberships', cookies: r.jar });
    expect(list.json().memberships).toHaveLength(2);
    const pick = await app.inject({ method: 'POST', url: '/v1/auth/select', cookies: r.jar, payload: { organizer: other.slug } });
    expect(pick.statusCode).toBe(204);
    expect((await me(cookies(pick))).json().organizerId).toBe(other.organizerId);
  });

  it('desvincular con una invitación nueva cierra las sesiones de la cuenta anterior', async () => {
    const { id, token } = await invite('beto@gmail.com');
    account = { sub: 'g-beto', email: 'beto@gmail.com', email_verified: true };
    const r = await signIn(`?invite=${token}`);
    expect((await me(r.jar)).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: `/v1/admin/users/${id}/invitation`, headers: admin });
    expect((await me(r.jar)).statusCode).toBe(401);
    expect((await signIn()).location).toBe('/?error=sin_acceso');
  });
});

describe('administración de permisos', () => {
  it('nadie cambia sus propios permisos; otro administrador sí puede', async () => {
    const users = (await app.inject({ method: 'GET', url: '/v1/admin/users', headers: admin })).json().users;
    const self = users.find((u: { document: string }) => u.document === DOCS.admin);
    const own = await app.inject({
      method: 'PUT',
      url: `/v1/admin/users/${self.id}/grants`,
      headers: admin,
      payload: { grants: [] },
    });
    expect(own.statusCode).toBe(403);

    // Un segundo administrador puede quitar al primero.
    const { token } = await invite('jefa@gmail.com', [{ role: 'admin', eventId: null }]);
    account = { sub: 'g-jefa', email: 'jefa@gmail.com', email_verified: true };
    const second = (await signIn(`?invite=${token}`)).jar;
    const demote = await app.inject({
      method: 'PUT',
      url: `/v1/admin/users/${self.id}/grants`,
      cookies: second,
      payload: { grants: [{ role: 'support' }] },
    });
    expect(demote.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/users', headers: admin })).statusCode).toBe(403);
  });

  it('no se asigna un evento de otro organizador', async () => {
    const other = await seedWorld(t.db);
    const mine = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: other.slug, document: DOCS.admin, secret: SECRETS.admin },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/admin/invitations',
      headers: { authorization: `Bearer ${mine.json().token}` },
      payload: { name: 'y', email: 'y@gmail.com', grants: [{ role: 'cashier', eventId: w.eventId }] },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('configuración', () => {
  const env = { DATABASE_URL: 'postgres://u:p@localhost/db' };
  it('el acceso con contraseña no arranca fuera de localhost, y sin él hace falta Google', () => {
    expect(() => checkAuthConfig(loadConfig({ ...env, AUTH_DEV_LOGIN: 'true', PUBLIC_URL: 'https://eventos.ejemplo.com' }))).toThrow();
    expect(() => checkAuthConfig(loadConfig(env))).toThrow();
    expect(() => checkAuthConfig(loadConfig({ ...env, AUTH_DEV_LOGIN: 'true' }))).not.toThrow();
  });

  it('sin el acceso de desarrollo no se puede entrar ni crear usuarios con clave', async () => {
    const prod = await buildApp({ db: t.db, keys: { secretKey: () => undefined } });
    const res = await prod.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { organizer: w.slug, document: DOCS.cashier, secret: SECRETS.cashier },
    });
    expect(res.statusCode).toBe(404);
    await prod.close();
  });
});
