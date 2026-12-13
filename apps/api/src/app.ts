import {
  addSessionRequest,
  assignNumbersRequest,
  buyerLookupRequest,
  can,
  canAnywhere,
  changesQuery,
  checkpointRequest,
  closeShiftRequest,
  createBatchRequest,
  createEventRequest,
  createRateRequest,
  createSectorRequest,
  createUserRequest,
  createVenueRequest,
  eventsWith,
  inviteUserRequest,
  loginRequest,
  manualScanRequest,
  mismatchRequest,
  openingAmountRequest,
  openShiftRequest,
  type Permission,
  passwordRule,
  permissionsOf,
  physicalSaleRequest,
  pinRule,
  registerDeviceRequest,
  reissueTicketRequest,
  renameTicketRequest,
  resetSecretRequest,
  returnNumbersRequest,
  saleRequest,
  scanRequest,
  sectorPolicyRequest,
  setGrantsRequest,
  syncQuery,
  syncScansRequest,
  updateEventRequest,
  updateRateRequest,
  updateUserRequest,
  voidNumbersRequest,
  voidTicketRequest,
} from '@acceso/contracts';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { sql } from 'drizzle-orm';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError, z } from 'zod';
import type { Db } from './db/client';
import { withTenant } from './db/client';
import { DomainError } from './errors';
import { documentMismatch, manualCheckIn, recordDeviceRejection, scanQr } from './modules/access/scan';
import { changes, gateContext, snapshot } from './modules/access/sync';
import * as setup from './modules/admin/setup';
import { createBatch, listBatches, printBatch, stock } from './modules/batches';
import { closeShift, correctOpening, currentShift, openingDefault, openShift, setOpeningDefault } from './modules/cashier';
import { saleCatalog } from './modules/catalog';
import { sectorColors } from './modules/catalog/colors';
import * as usersAdmin from './modules/identity/admin';
import { type AuthUser, authenticate, login, logout } from './modules/identity/auth';
import { bindDevice, extendForEvent, verifyProof } from './modules/identity/device';
import { APPS, type GoogleDeps, googleRoutes } from './modules/identity/google';
import { eventOf, type Resource } from './modules/identity/scope';
import {
  assignNumbers,
  control as physicalControl,
  mine as physicalMine,
  registerPhysicalSale,
  returnNumbers,
  voidNumbers,
} from './modules/physical';
import { type PrinterConfig, printOrder } from './modules/printing';
import * as reports from './modules/reports';
import { lastNameFor, sell } from './modules/sales/sell';
import type { KeyStore } from './modules/tickets/keys';
import { reissueTicket, renameTicket, searchTickets, voidTicket } from './modules/tickets/manage';
import { printableTickets } from './modules/tickets/print';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthUser;
  }
}

export interface AppDeps {
  db: Db;
  keys: KeyStore;
  printer?: PrinterConfig;
  sessionTtlHours?: number;
  loginRateMax?: number;
  secureCookies?: boolean;
  /** Acceso con documento y clave (desarrollo y pruebas). */
  devLogin?: boolean;
  google?: GoogleDeps;
  publicUrl?: string;
  logger?: boolean;
}

const STATUS: Record<DomainError['code'], number> = {
  INVALID_REQUEST: 400,
  UNAUTHENTICATED: 401,
  DEVICE_PROOF: 401,
  DEVICE_REQUIRED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  EVENT_NOT_ON_SALE: 409,
  SOLD_OUT: 409,
  DOCUMENT_LIMIT: 409,
  IDENTITY_CONFLICT: 409,
  NO_OPEN_SHIFT: 409,
  SHIFT_ALREADY_OPEN: 409,
  PAYMENT_MISMATCH: 422,
  RATE_UNAVAILABLE: 404,
  NO_SIGNING_KEY: 500,
  NOT_SUPPORTED: 501,
  PRINTER_NOT_CONFIGURED: 503,
  PRINTER_UNAVAILABLE: 503,
  TICKET_ALREADY_USED: 409,
  TICKET_VOID: 409,
  CAPACITY_EXCEEDED: 409,
  DUPLICATE: 409,
};

z.config(z.locales.es()); // mensajes de validación en español, porque los lee el operario

const uuidSchema = z.string().uuid();

export async function buildApp(deps: AppDeps) {
  const { db, keys } = deps;
  const ttlHours = deps.sessionTtlHours ?? 12;
  const app = Fastify({ logger: deps.logger ?? false });
  // Se esperan los plugins antes de declarar rutas: si no, el límite de intentos no alcanza a las rutas.
  await app.register(compress); // la descarga inicial de un estadio pesa varios MB
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  const publicUrl = (deps.publicUrl ?? 'https://localhost:8443').replace(/\/$/, '');
  const secureCookies = deps.secureCookies ?? false;
  /** La puerta usa su propia cookie para no pisar la sesión del panel en el mismo equipo. */
  const cookieOf = (req: FastifyRequest) => APPS[req.headers['x-acceso-app'] === 'puerta' ? 'puerta' : 'panel'].cookie;

  // Errores en formato RFC 9457 (Problem Details). `detail` está en español porque lo lee el operario.
  const problem = (reply: FastifyReply, status: number, code: string, detail: string) =>
    reply.code(status).type('application/problem+json').send({ type: 'about:blank', title: code, status, code, detail });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof ZodError)
      return problem(
        reply,
        400,
        'INVALID_REQUEST',
        err.issues.map((i) => (i.code === 'custom' ? i.message : `${i.path.join('.') || 'cuerpo'}: ${i.message}`)).join('; '),
      );
    if (err instanceof DomainError) return problem(reply, STATUS[err.code], err.code, err.message);
    // Un registro repetido (mismo documento, misma clave de idempotencia...) se explica en vez de dar error interno.
    const pgCode = (err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
    if (pgCode === '23505') return problem(reply, 409, 'DUPLICATE', 'Ya existe un registro igual');
    if (err.statusCode === 429) return problem(reply, 429, 'TOO_MANY_REQUESTS', 'Demasiados intentos. Espere un minuto.');
    if (err.statusCode && err.statusCode < 500) return problem(reply, err.statusCode, 'BAD_REQUEST', err.message);
    req.log.error(err);
    return problem(reply, 500, 'INTERNAL', 'Error interno');
  });

  /** De dónde sale el evento de una petición. */
  type Scope = 'any' | ((req: FastifyRequest) => Promise<string | null>);
  const from =
    (resource: Resource, pick: (req: FastifyRequest) => unknown): Scope =>
    (req) =>
      eventOf(db, (req.auth as AuthUser).organizerId, resource, pick(req));
  const param = (resource: Resource) => from(resource, (req) => (req.params as { id?: string }).id);
  const query = (resource: Resource, key: string) => from(resource, (req) => (req.query as Record<string, string>)[key]);
  const body = (resource: Resource, key: string) => from(resource, (req) => (req.body as Record<string, unknown> | undefined)?.[key]);

  /**
   * Acepta el token en `Authorization: Bearer` (apps de puerta) o en la cookie de sesión (panel web).
   * Sin `scope` el permiso se exige en todo el organizador; con 'any' basta tenerlo en algún evento (la ruta filtra
   * lo que devuelve); con un resolvedor, en el evento del recurso pedido.
   */
  const guard = (permission?: Permission, scope?: Scope) =>
    async function requirePermission(req: FastifyRequest) {
      const header = req.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies[cookieOf(req)];
      const user = token ? await authenticate(db, token) : null;
      if (!user) throw new DomainError('UNAUTHENTICATED', 'Inicie sesión');
      req.auth = user;
      // Una sesión atada a un celular solo vale firmada por ese celular.
      if (user.deviceKey && !(await verifyProof(user.deviceKey, req.headers['x-device-proof'], req.method, req.url)))
        throw new DomainError('DEVICE_PROOF', 'No se pudo comprobar el celular. Revise la fecha y hora, o vuelva a entrar.');
      if (!permission) return;
      // Con Google, escanear exige un celular registrado.
      if (permission === 'gate.scan' && user.authMethod === 'google' && !user.deviceId)
        throw new DomainError('DEVICE_REQUIRED', 'Registre este celular desde la app de puerta');
      const forbidden = () => new DomainError('FORBIDDEN', 'No tiene permiso para esta acción');
      // Primero lo barato: quien no tiene el permiso en ningún lado no llega a consultar la base.
      if (!canAnywhere(user.grants, permission)) throw forbidden();
      if (scope === 'any' || can(user.grants, permission)) return;
      if (!scope) throw forbidden();
      const eventId = await scope(req);
      // Recurso inexistente: la ruta contesta "no existe".
      if (eventId && !can(user.grants, permission, eventId)) throw forbidden();
    };
  /** Solo los elementos de eventos donde tiene el permiso. */
  const visible = <T>(req: FastifyRequest, permission: Permission, items: T[], eventId: (item: T) => string): T[] => {
    const allowed = eventsWith((req.auth as AuthUser).grants, permission);
    return allowed ? items.filter((item) => allowed.includes(eventId(item))) : items;
  };
  const me = (req: FastifyRequest) => req.auth as AuthUser;

  // Sirve para el balanceador y para saber si la base responde.
  app.get('/health', async (_req, reply) => {
    try {
      await db.execute(sql`select 1`);
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'db_unavailable' });
    }
  });

  const devOnly = () => {
    if (!deps.devLogin) throw new DomainError('NOT_FOUND', 'El acceso con contraseña no está disponible');
  };

  // ---------- sesión ----------
  app.get('/v1/auth/config', async () => ({ google: !!deps.google, devLogin: !!deps.devLogin }));
  if (deps.google) googleRoutes(app, { db, google: deps.google, publicUrl, secureCookies, ttlHours });

  app.post(
    '/v1/auth/login',
    {
      config: {
        rateLimit: {
          max: deps.loginRateMax ?? 8,
          timeWindow: '1 minute',
          hook: 'preHandler',
          // Por IP y usuario: frena la fuerza bruta de un PIN sin bloquear a toda la sede.
          keyGenerator: (req: FastifyRequest) =>
            `${req.ip}:${(req.body as { organizer?: string; document?: string } | undefined)?.organizer}:${(req.body as { document?: string } | undefined)?.document}`,
        },
      },
    },
    async (req, reply) => {
      devOnly();
      const body = loginRequest.parse(req.body);
      const result = await login(db, body, ttlHours);
      if (!result) throw new DomainError('UNAUTHENTICATED', 'Documento o clave incorrectos');
      reply.setCookie(cookieOf(req), result.token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: secureCookies,
        path: '/',
        expires: result.expiresAt,
      });
      return { token: result.token, expiresAt: result.expiresAt, user: result.user };
    },
  );

  app.get('/v1/auth/me', { preHandler: guard() }, async (req) => {
    const u = me(req);
    return {
      userId: u.userId,
      organizerId: u.organizerId,
      name: u.name,
      grants: u.grants,
      permissions: permissionsOf(u.grants),
      authMethod: u.authMethod,
      device: !!u.deviceId,
    };
  });

  app.post('/v1/auth/logout', { preHandler: guard() }, async (req, reply) => {
    await logout(db, me(req));
    reply.clearCookie(cookieOf(req), { path: '/' });
    return reply.code(204).send();
  });

  app.post('/v1/devices', { preHandler: guard() }, async (req, reply) => {
    if (!canAnywhere(me(req).grants, 'gate.scan')) throw new DomainError('FORBIDDEN', 'Este usuario no opera la puerta');
    return reply.code(201).send(await bindDevice(db, me(req), registerDeviceRequest.parse(req.body)));
  });

  // ---------- caja ----------
  app.get('/v1/shifts/current', { preHandler: guard('shift.operate', 'any') }, async (req) => ({
    shift: await currentShift(db, { organizerId: me(req).organizerId, userId: me(req).userId }),
  }));

  app.get('/v1/shifts/opening-default', { preHandler: guard('shift.operate', 'any') }, async (req) => ({
    openingAmount: await openingDefault(db, me(req).organizerId),
  }));

  app.put('/v1/admin/opening-default', { preHandler: guard('shift.manage_opening') }, async (req) => {
    const body = openingAmountRequest.parse(req.body);
    const u = me(req);
    return { openingAmount: await setOpeningDefault(db, { organizerId: u.organizerId, actorId: u.userId, amount: body.openingAmount }) };
  });

  app.post('/v1/shifts/open', { preHandler: guard('shift.operate', 'any') }, async (req, reply) => {
    const body = openShiftRequest.parse(req.body ?? {});
    const u = me(req);
    const standard = await openingDefault(db, u.organizerId);
    // Solo el administrador define el efectivo inicial; el resto abre siempre con el predeterminado.
    if (!can(u.grants, 'shift.manage_opening') && body.openingAmount !== undefined && body.openingAmount !== standard)
      throw new DomainError('FORBIDDEN', 'Solo el administrador puede cambiar el efectivo inicial');
    const shift = await openShift(db, { organizerId: u.organizerId, userId: u.userId, openingAmount: body.openingAmount ?? standard });
    return reply.code(201).send({ shiftId: shift.id, openedAt: shift.openedAt });
  });

  app.patch('/v1/shifts/:id/opening', { preHandler: guard('shift.manage_opening') }, async (req) => {
    const body = openingAmountRequest.parse(req.body);
    const { id } = z.object({ id: uuidSchema }).parse(req.params);
    const u = me(req);
    return correctOpening(db, { organizerId: u.organizerId, actorId: u.userId, shiftId: id, amount: body.openingAmount });
  });

  app.post('/v1/shifts/close', { preHandler: guard('shift.operate', 'any') }, async (req) => {
    const body = closeShiftRequest.parse(req.body);
    return closeShift(db, { organizerId: me(req).organizerId, userId: me(req).userId, declaredAmount: body.declaredAmount });
  });

  // ---------- ventas ----------
  app.get('/v1/catalog/sale', { preHandler: guard('sale.create', 'any') }, async (req) => ({
    events: visible(req, 'sale.create', await saleCatalog(db, me(req).organizerId), (e) => e.id),
  }));

  // POST para que el documento no quede en las direcciones registradas. El límite frena a quien quiera recorrer números.
  app.post(
    '/v1/sales/buyer-lookup',
    {
      preHandler: guard('sale.create', body('event', 'eventId')),
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (req) => ({ name: await lastNameFor(db, me(req).organizerId, buyerLookupRequest.parse(req.body).document) }),
  );

  app.post('/v1/sales', { preHandler: guard('sale.create', body('event', 'eventId')) }, async (req, reply) => {
    const body = saleRequest.parse(req.body);
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !key.trim() || key.length > 100)
      throw new DomainError('INVALID_REQUEST', 'Falta el encabezado Idempotency-Key');
    const u = me(req);

    const result = await sell(db, {
      organizerId: u.organizerId,
      sellerId: u.userId,
      eventId: body.eventId,
      buyer: body.buyer,
      items: body.items,
      payments: body.payments,
      idempotencyKey: key.trim(),
      canIssueCourtesy: can(u.grants, 'sale.courtesy', body.eventId),
      identityConfirmed: !!body.confirmIdentity && can(u.grants, 'sale.confirm_identity', body.eventId),
    });
    const tickets = await printableTickets(db, keys, { organizerId: u.organizerId, orderId: result.orderId });
    return reply
      .code(result.replayed ? 200 : 201)
      .send({ orderId: result.orderId, total: result.total, replayed: result.replayed, tickets });
  });

  // Impresión directa a la impresora térmica. Si falla, el cajero puede usar la impresión del navegador: la venta no se pierde.
  app.post('/v1/orders/:id/print', { preHandler: guard('ticket.print', param('order')) }, async (req) => {
    const { id } = req.params as { id: string };
    return printOrder(db, keys, deps.printer ?? { port: 9100, dpi: 203, widthMm: 80, heightMm: 60 }, {
      organizerId: me(req).organizerId,
      orderId: uuidSchema.parse(id),
      actorId: me(req).userId,
    });
  });

  app.get('/v1/orders/:id/tickets', { preHandler: guard('ticket.read', param('order')) }, async (req) => {
    const { id } = req.params as { id: string };
    return { tickets: await printableTickets(db, keys, { organizerId: me(req).organizerId, orderId: id }) };
  });

  // ---------- después de la venta ----------
  const idParam = (req: FastifyRequest) => uuidSchema.parse((req.params as { id: string }).id);

  app.get('/v1/tickets/search', { preHandler: guard('ticket.read', 'any') }, async (req) => {
    const { q, eventId } = req.query as { q?: string; eventId?: string };
    const hits = await searchTickets(db, {
      organizerId: me(req).organizerId,
      q: q ?? '',
      eventId: eventId ? uuidSchema.parse(eventId) : undefined,
      eventIds: eventsWith(me(req).grants, 'ticket.read') ?? undefined,
    });
    return { tickets: hits };
  });

  // Anular y devolver dinero: solo supervisor o administrador.
  app.post('/v1/tickets/:id/void', { preHandler: guard('ticket.void', param('ticket')) }, async (req) => {
    const body = voidTicketRequest.parse(req.body);
    return voidTicket(db, { organizerId: me(req).organizerId, actorId: me(req).userId, ticketId: idParam(req), ...body });
  });

  app.post('/v1/tickets/:id/reissue', { preHandler: guard('ticket.reissue', param('ticket')) }, async (req) => {
    const body = reissueTicketRequest.parse(req.body);
    const u = me(req);
    const ticketId = idParam(req);
    const allowAnonymous = can(u.grants, 'ticket.void', await eventOf(db, u.organizerId, 'ticket', ticketId));
    await reissueTicket(db, { organizerId: u.organizerId, actorId: u.userId, ticketId, allowAnonymous, ...body });
    return { tickets: await printableTickets(db, keys, { organizerId: u.organizerId, ticketId }) };
  });

  app.post('/v1/tickets/:id/rename', { preHandler: guard('ticket.rename', param('ticket')) }, async (req) => {
    const body = renameTicketRequest.parse(req.body);
    const u = me(req);
    const ticketId = idParam(req);
    const { confirmIdentity, ...rest } = body;
    const identityConfirmed =
      !!confirmIdentity && can(u.grants, 'sale.confirm_identity', await eventOf(db, u.organizerId, 'ticket', ticketId));
    await renameTicket(db, { organizerId: u.organizerId, actorId: u.userId, ticketId, ...rest, identityConfirmed });
    return { tickets: await printableTickets(db, keys, { organizerId: u.organizerId, ticketId }) };
  });

  // ---------- administración (solo administrador) ----------
  const ctx = (req: FastifyRequest) => ({ organizerId: me(req).organizerId, actorId: me(req).userId });
  const created = (reply: FastifyReply, body: unknown) => reply.code(201).send(body);

  app.get('/v1/sectors/colors', { preHandler: guard() }, async (req) => ({
    colors: await withTenant(db, me(req).organizerId, sectorColors),
  }));
  app.get('/v1/admin/venues', { preHandler: guard('event.read') }, async (req) => ({
    venues: await setup.listVenues(db, me(req).organizerId),
  }));
  app.post('/v1/admin/venues', { preHandler: guard('event.manage') }, async (req, reply) =>
    created(reply, await setup.createVenue(db, ctx(req), createVenueRequest.parse(req.body))),
  );
  app.post('/v1/admin/venues/:id/sectors', { preHandler: guard('event.manage') }, async (req, reply) =>
    created(reply, await setup.addSector(db, ctx(req), idParam(req), createSectorRequest.parse(req.body))),
  );
  app.post('/v1/admin/venues/:id/checkpoints', { preHandler: guard('event.manage') }, async (req, reply) =>
    created(reply, await setup.addCheckpoint(db, ctx(req), idParam(req), checkpointRequest.parse(req.body))),
  );
  app.put('/v1/admin/checkpoints/:id', { preHandler: guard('event.manage') }, async (req) =>
    setup.updateCheckpoint(db, ctx(req), idParam(req), checkpointRequest.parse(req.body)),
  );

  app.patch('/v1/admin/venues/:id', { preHandler: guard('event.manage') }, async (req) =>
    setup.updateVenue(db, ctx(req), idParam(req), createVenueRequest.parse(req.body)),
  );
  app.delete('/v1/admin/venues/:id', { preHandler: guard('event.manage') }, async (req) => setup.deleteVenue(db, ctx(req), idParam(req)));
  app.patch('/v1/admin/sectors/:id', { preHandler: guard('event.manage') }, async (req) =>
    setup.updateSector(db, ctx(req), idParam(req), createSectorRequest.parse(req.body)),
  );
  app.delete('/v1/admin/sectors/:id', { preHandler: guard('event.manage') }, async (req) => setup.deleteSector(db, ctx(req), idParam(req)));
  app.delete('/v1/admin/checkpoints/:id', { preHandler: guard('event.manage') }, async (req) =>
    setup.deleteCheckpoint(db, ctx(req), idParam(req)),
  );
  const sessionParam = (req: FastifyRequest) => uuidSchema.parse((req.params as { sessionId: string }).sessionId);
  app.patch('/v1/admin/events/:id/sessions/:sessionId', { preHandler: guard('event.manage', param('event')) }, async (req) =>
    setup.updateSession(db, ctx(req), idParam(req), sessionParam(req), addSessionRequest.parse(req.body)),
  );
  app.delete('/v1/admin/events/:id/sessions/:sessionId', { preHandler: guard('event.manage', param('event')) }, async (req) =>
    setup.deleteSession(db, ctx(req), idParam(req), sessionParam(req)),
  );
  app.delete('/v1/admin/rates/:id', { preHandler: guard('event.manage', param('rate')) }, async (req) =>
    setup.deleteRate(db, ctx(req), idParam(req)),
  );

  app.get('/v1/admin/events', { preHandler: guard('event.read', 'any') }, async (req) => ({
    events: visible(req, 'event.read', await setup.listEvents(db, me(req).organizerId), (e) => e.id),
  }));
  app.post('/v1/admin/events', { preHandler: guard('event.manage') }, async (req, reply) =>
    created(reply, await setup.createEvent(db, ctx(req), createEventRequest.parse(req.body))),
  );
  app.get('/v1/admin/events/:id', { preHandler: guard('event.read', param('event')) }, async (req) =>
    setup.getEvent(db, me(req).organizerId, idParam(req)),
  );
  app.patch('/v1/admin/events/:id', { preHandler: guard('event.manage', param('event')) }, async (req) =>
    setup.updateEvent(db, ctx(req), idParam(req), updateEventRequest.parse(req.body)),
  );
  app.post('/v1/admin/events/:id/sessions', { preHandler: guard('event.manage', param('event')) }, async (req, reply) =>
    created(reply, await setup.addSession(db, ctx(req), idParam(req), addSessionRequest.parse(req.body))),
  );
  app.post('/v1/admin/events/:id/rates', { preHandler: guard('event.manage', param('event')) }, async (req, reply) =>
    created(reply, await setup.addRate(db, ctx(req), idParam(req), createRateRequest.parse(req.body))),
  );
  app.patch('/v1/admin/rates/:id', { preHandler: guard('event.manage', param('rate')) }, async (req) =>
    setup.updateRate(db, ctx(req), idParam(req), updateRateRequest.parse(req.body)),
  );
  app.put('/v1/admin/events/:id/sectors/:sectorId', { preHandler: guard('event.manage', param('event')) }, async (req) => {
    const { sectorId } = req.params as { sectorId: string };
    return setup.setSectorPolicy(
      db,
      ctx(req),
      idParam(req),
      uuidSchema.parse(sectorId),
      sectorPolicyRequest.parse(req.body).requireDocument,
    );
  });

  app.get('/v1/admin/users', { preHandler: guard('user.manage') }, async (req) => ({
    users: await usersAdmin.listUsers(db, me(req).organizerId),
  }));
  const invitationLink = (token: string) => `${publicUrl}/?invitacion=${token}`;
  app.post('/v1/admin/invitations', { preHandler: guard('user.manage') }, async (req, reply) => {
    const { id, token } = await usersAdmin.inviteUser(db, ctx(req), inviteUserRequest.parse(req.body));
    return created(reply, { id, link: invitationLink(token) });
  });
  app.post('/v1/admin/users/:id/invitation', { preHandler: guard('user.manage') }, async (req) => {
    const { id, token } = await usersAdmin.reinvite(db, ctx(req), idParam(req));
    return { id, link: invitationLink(token) };
  });
  app.put('/v1/admin/users/:id/grants', { preHandler: guard('user.manage') }, async (req) =>
    usersAdmin.setGrants(db, ctx(req), idParam(req), setGrantsRequest.parse(req.body).grants),
  );
  app.post('/v1/admin/users', { preHandler: guard('user.manage') }, async (req, reply) => {
    devOnly();
    return created(reply, await usersAdmin.createUser(db, ctx(req), createUserRequest.parse(req.body)));
  });
  app.patch('/v1/admin/users/:id', { preHandler: guard('user.manage') }, async (req) =>
    usersAdmin.updateUser(db, ctx(req), idParam(req), updateUserRequest.parse(req.body)),
  );
  app.post('/v1/admin/users/:id/reset-secret', { preHandler: guard('user.manage') }, async (req, reply) => {
    devOnly();
    const { secret } = resetSecretRequest.parse(req.body);
    const id = idParam(req);
    const usesPin = (await usersAdmin.listUsers(db, me(req).organizerId)).find((u) => u.id === id)?.usesPin;
    const rule = usesPin ? pinRule : passwordRule;
    const ok = rule.safeParse(secret);
    if (!ok.success) throw new DomainError('INVALID_REQUEST', ok.error.issues[0]?.message ?? 'Clave inválida');
    await usersAdmin.resetSecret(db, ctx(req), id, secret);
    return reply.code(204).send();
  });

  // ---------- reportes ----------
  // Los agregados (sin datos personales) los ven también contador y organizador externo; las listas con nombres y documentos, no.
  const csv = (reply: FastifyReply, name: string, body: string) =>
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}"`).send(body);
  const rangeQuery = z.object({ from: z.string().datetime().optional(), to: z.string().datetime().optional() });
  const parseRange = (req: FastifyRequest) => {
    const q = rangeQuery.parse(req.query);
    return { from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined };
  };

  app.get('/v1/reports/events', { preHandler: guard('report.view', 'any') }, async (req) => ({
    events: visible(req, 'report.view', await reports.reportEvents(db, me(req).organizerId), (e) => e.id),
  }));
  app.get('/v1/reports/live', { preHandler: guard('report.view', query('event', 'eventId')) }, async (req) => {
    const q = z.object({ eventId: uuidSchema, sessionId: uuidSchema }).parse(req.query);
    return reports.liveStats(db, me(req).organizerId, q.eventId, q.sessionId);
  });
  app.get('/v1/reports/event/:id', { preHandler: guard('report.view', param('event')) }, async (req) =>
    reports.eventReport(db, me(req).organizerId, idParam(req)),
  );
  app.get('/v1/reports/cash', { preHandler: guard('report.cash') }, async (req) => ({
    shifts: await reports.cashReport(db, me(req).organizerId, parseRange(req)),
  }));
  app.get('/v1/reports/tickets.csv', { preHandler: guard('report.export', query('event', 'eventId')) }, async (req, reply) => {
    const { eventId } = z.object({ eventId: uuidSchema }).parse(req.query);
    return csv(reply, 'entradas.csv', await reports.ticketsCsv(db, me(req).organizerId, eventId));
  });
  app.get('/v1/reports/sales.csv', { preHandler: guard('report.export', query('event', 'eventId')) }, async (req, reply) => {
    const { eventId } = z.object({ eventId: uuidSchema }).parse(req.query);
    return csv(reply, 'ventas.csv', await reports.salesCsv(db, me(req).organizerId, eventId));
  });
  app.get('/v1/reports/cash.csv', { preHandler: guard('report.export') }, async (req, reply) =>
    csv(reply, 'caja.csv', await reports.cashCsv(db, me(req).organizerId, parseRange(req))),
  );

  // ---------- control de entradas físicas (puestos de cajero) ----------
  const actorOf = (req: FastifyRequest, eventId: string) => ({
    organizerId: me(req).organizerId,
    actorId: me(req).userId,
    staff: can(me(req).grants, 'physical.assign', eventId),
  });

  // Entrega números de la bodega a un cajero (su puesto).
  app.post('/v1/physical/assign', { preHandler: guard('physical.assign', body('event', 'eventId')) }, async (req) => {
    const b = assignNumbersRequest.parse(req.body);
    return assignNumbers(db, actorOf(req, b.eventId), b);
  });

  // El cajero devuelve números que no vendió.
  app.post('/v1/physical/return', { preHandler: guard('physical.sell', body('event', 'eventId')) }, async (req) => {
    const b = returnNumbersRequest.parse(req.body);
    return returnNumbers(db, actorOf(req, b.eventId), b);
  });

  // Dañada, perdida o error de impresión: queda anulada con su motivo.
  app.post('/v1/physical/void', { preHandler: guard('physical.sell', body('event', 'eventId')) }, async (req) => {
    const b = voidNumbersRequest.parse(req.body);
    return voidNumbers(db, actorOf(req, b.eventId), b);
  });

  // El cajero registra lo que vendió en el papel: números, medio de pago y, si quiere, los titulares.
  app.post('/v1/physical/sales', { preHandler: guard('physical.sell', body('event', 'eventId')) }, async (req, reply) => {
    const body = physicalSaleRequest.parse(req.body);
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !key.trim()) throw new DomainError('INVALID_REQUEST', 'Falta el encabezado Idempotency-Key');
    const u = me(req);
    const result = await registerPhysicalSale(db, actorOf(req, body.eventId), {
      ...body,
      idempotencyKey: key.trim(),
      canIssueCourtesy: can(u.grants, 'sale.courtesy', body.eventId),
    });
    return reply.code(result.replayed ? 200 : 201).send(result);
  });

  // Tablero del administrador: por cajero, cuántos tiene sin rendir, cuántos vendió y cuánto debe.
  app.get('/v1/physical/control', { preHandler: guard('physical.control', query('event', 'eventId')) }, async (req) => {
    const { eventId } = z.object({ eventId: uuidSchema }).parse(req.query);
    return physicalControl(db, me(req).organizerId, eventId);
  });

  // Lo que el propio cajero tiene en su puesto y lo que ya vendió.
  app.get('/v1/physical/mine', { preHandler: guard('physical.sell', query('event', 'eventId')) }, async (req) => {
    const { eventId } = z.object({ eventId: uuidSchema }).parse(req.query);
    return physicalMine(db, me(req).organizerId, me(req).userId, eventId, actorOf(req, eventId).staff);
  });

  // ---------- lotes de entradas físicas ----------
  const printerConfig = () => deps.printer ?? { port: 9100, dpi: 203, widthMm: 80, heightMm: 60 };
  // Registra un lote de entradas numeradas para una tarifa: el lote es el stock y se imprime en la misma operación.
  app.post('/v1/admin/rates/:id/batches', { preHandler: guard('batch.manage', param('rate')) }, async (req, reply) => {
    const body = createBatchRequest.parse(req.body ?? {});
    const u = me(req);
    const result = await createBatch(
      db,
      keys,
      printerConfig(),
      { organizerId: u.organizerId, actorId: u.userId },
      { rateId: idParam(req), ...body },
    );
    return reply.code(201).send(result);
  });

  // Reimprime las etiquetas que quedan disponibles de un lote (por ejemplo, si la impresora estaba apagada).
  app.post('/v1/batches/:id/print', { preHandler: guard('batch.manage', param('batch')) }, async (req) => {
    const u = me(req);
    return printBatch(db, keys, printerConfig(), { organizerId: u.organizerId, actorId: u.userId }, idParam(req));
  });

  // Stock por tarifa: emitido, vendido y disponible.
  app.get('/v1/batches/stock', { preHandler: guard('batch.stock', query('event', 'eventId')) }, async (req) => {
    const { eventId } = z.object({ eventId: uuidSchema }).parse(req.query);
    const org = me(req).organizerId;
    return { stock: await stock(db, org, eventId), batches: await listBatches(db, org, eventId) };
  });

  // ---------- puerta ----------
  app.post('/v1/scans', { preHandler: guard('gate.scan', body('session', 'sessionId')) }, async (req) => {
    const b = scanRequest.parse(req.body);
    return scanQr(db, {
      organizerId: me(req).organizerId,
      operatorId: me(req).userId,
      deviceId: me(req).deviceId ?? undefined,
      scanId: b.scanId,
      qr: b.qr,
      sessionId: b.sessionId,
      checkpointId: b.checkpointId,
      offline: b.offline,
      occurredAt: b.occurredAt ? new Date(b.occurredAt) : new Date(),
    });
  });

  app.post('/v1/scans/manual', { preHandler: guard('gate.scan', body('session', 'sessionId')) }, async (req) => {
    const b = manualScanRequest.parse(req.body);
    return manualCheckIn(db, {
      organizerId: me(req).organizerId,
      operatorId: me(req).userId,
      deviceId: me(req).deviceId ?? undefined,
      ...b,
    });
  });

  app.post('/v1/scans/:scanId/mismatch', { preHandler: guard('gate.scan', body('session', 'sessionId')) }, async (req) => {
    const { scanId } = req.params as { scanId: string };
    const b = mismatchRequest.parse(req.body);
    return documentMismatch(db, {
      organizerId: me(req).organizerId,
      operatorId: me(req).userId,
      deviceId: me(req).deviceId ?? undefined,
      id: b.id,
      scanId: z.uuid().parse(scanId),
      sessionId: b.sessionId,
      occurredAt: new Date(b.occurredAt),
    });
  });

  // ---------- sincronización de la app de puerta ----------
  app.get('/v1/sync/context', { preHandler: guard('gate.scan', 'any') }, async (req) => ({
    events: visible(req, 'gate.scan', await gateContext(db, me(req).organizerId), (e) => e.id),
  }));

  app.get('/v1/sync/snapshot', { preHandler: guard('gate.scan', query('session', 'sessionId')) }, async (req) => {
    const q = syncQuery.parse(req.query);
    const data = await snapshot(db, { organizerId: me(req).organizerId, ...q });
    if (me(req).deviceId) await extendForEvent(db, me(req), q.sessionId);
    return data;
  });

  app.get('/v1/sync/changes', { preHandler: guard('gate.scan', query('session', 'sessionId')) }, async (req) => {
    const q = changesQuery.parse(req.query);
    return changes(db, {
      organizerId: me(req).organizerId,
      checkpointId: q.checkpointId,
      sessionId: q.sessionId,
      since: new Date(q.since),
    });
  });

  // Escaneos hechos sin conexión. Un error en uno no tumba el lote: el celular reintenta solo los que fallaron.
  app.post('/v1/sync/scans', { preHandler: guard('gate.scan', 'any') }, async (req) => {
    const { scans } = syncScansRequest.parse(req.body);
    const allowed = new Map<string, boolean>();
    for (const sessionId of new Set(scans.map((x) => x.sessionId))) {
      const eventId = await eventOf(db, me(req).organizerId, 'session', sessionId);
      allowed.set(sessionId, !eventId || can(me(req).grants, 'gate.scan', eventId));
    }
    // Sin permiso sobre ninguno se rechaza todo: el celular conserva los escaneos y los sube quien sí pueda.
    if (![...allowed.values()].some(Boolean)) throw new DomainError('FORBIDDEN', 'No tiene permiso para este evento');
    const ordered = [...scans].sort((a, b) => (a.occurredAt ?? '').localeCompare(b.occurredAt ?? ''));
    const byScan = new Map<string, unknown>();
    for (const b of ordered) {
      if (!allowed.get(b.sessionId)) {
        byScan.set(b.scanId, { scanId: b.scanId, error: 'FORBIDDEN', detail: 'No tiene permiso para este evento' });
        continue;
      }
      try {
        const common = {
          organizerId: me(req).organizerId,
          operatorId: me(req).userId,
          deviceId: me(req).deviceId ?? undefined,
          scanId: b.scanId,
          qr: b.qr,
          checkpointId: b.checkpointId,
          occurredAt: b.occurredAt ? new Date(b.occurredAt) : new Date(),
        };
        // Lo que el celular rechazó solo se registra; lo que dejó pasar se vuelve a validar (y puede salir "conflicto").
        const r =
          b.decision === 'rejected'
            ? await recordDeviceRejection(db, { ...common, reason: b.deviceReason })
            : await scanQr(db, { ...common, sessionId: b.sessionId, offline: true });
        byScan.set(b.scanId, { scanId: b.scanId, ...r });
      } catch (err) {
        if (!(err instanceof DomainError)) throw err;
        byScan.set(b.scanId, { scanId: b.scanId, error: err.code, detail: err.message });
      }
    }
    // Se procesan por hora de escaneo, pero se responde en el orden recibido.
    return { results: scans.map((b) => byScan.get(b.scanId)) };
  });

  return app;
}
