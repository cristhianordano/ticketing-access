import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Un esquema por módulo (ver PLAN.md 4A.1). Un módulo solo escribe en su propio esquema.
// Toda tabla de negocio lleva organizer_id y tiene Row Level Security (ver migración 0001_guarantees).
// Los ids los genera la aplicación (UUID v7) para que sirvan igual desde el servidor y desde la puerta.

const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });
const ts = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid('id').primaryKey();
const organizerId = () => uuid('organizer_id').notNull();
const createdAt = () => ts('created_at').notNull().defaultNow();
/** Dinero en guaraníes enteros (PYG no usa decimales). Nunca float. */
const money = (name: string) => bigint(name, { mode: 'number' });

export const org = pgSchema('org');
export const identity = pgSchema('identity');
export const catalog = pgSchema('catalog');
export const sales = pgSchema('sales');
export const cashier = pgSchema('cashier');
export const tickets = pgSchema('tickets');
export const access = pgSchema('access');
export const audit = pgSchema('audit');

// ---------- org ----------
export const organizer = org.table('organizer', {
  id: id(),
  /** Identificador corto que se escribe al iniciar sesión (ej. "demo"). */
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  taxId: text('tax_id'),
  status: text('status').notNull().default('active'),
  /** Efectivo con que abre caja el personal de venta; solo el administrador lo cambia. */
  defaultOpeningAmount: money('default_opening_amount').notNull().default(0),
  createdAt: createdAt(),
});

/** Clave pública de firma de QR. La clave privada NUNCA se guarda aquí (Secrets Manager / .env en desarrollo). */
export const signingKey = org.table(
  'signing_key',
  {
    organizerId: organizerId().references(() => organizer.id),
    keyId: smallint('key_id').notNull(),
    publicKey: bytea('public_key').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.organizerId, t.keyId] })],
);

// ---------- identity ----------
export const appUser = identity.table(
  'app_user',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    name: text('name').notNull(),
    /** Documento de identidad. Solo es el usuario de acceso en desarrollo; con Google puede faltar. */
    document: text('document'),
    /** Correo invitado, en minúsculas. */
    email: text('email'),
    /** Identificador estable de la cuenta de Google. Vacío hasta que se acepta la invitación. */
    googleSub: text('google_sub'),
    passwordHash: text('password_hash'),
    pinHash: text('pin_hash'),
    active: boolean('active').notNull().default(true),
    /** Personal eventual: la cuenta vence sola. */
    expiresAt: ts('expires_at'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('app_user_org_document_uq').on(t.organizerId, t.document),
    unique('app_user_org_email_uq').on(t.organizerId, t.email),
    unique('app_user_org_google_uq').on(t.organizerId, t.googleSub),
  ],
);

/** Un rol en todo el organizador (sin evento) o en un evento, con vencimiento opcional. Revocar no borra. */
export const roleAssignment = identity.table(
  'role_assignment',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id),
    role: text('role').notNull(),
    /** Vacío = todo el organizador. La referencia al evento se declara en la migración (evento se define más abajo). */
    eventId: uuid('event_id'),
    expiresAt: ts('expires_at'),
    grantedBy: uuid('granted_by').references(() => appUser.id),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('role_assignment_user_idx').on(t.userId),
    check('role_assignment_role_ck', sql`${t.role} in ('admin','cashier','gate','supervisor','support','auditor','external_organizer')`),
    check('role_assignment_external_ck', sql`${t.role} <> 'external_organizer' or ${t.eventId} is not null`),
  ],
);

/** Solo se guarda el hash del token: una filtración de la base no entrega sesiones válidas. */
export const session = identity.table(
  'session',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id),
    tokenHash: bytea('token_hash').notNull().unique(),
    /** 'google' o 'password' (solo desarrollo). */
    authMethod: text('auth_method').notNull().default('password'),
    /** Celular al que quedó atada la sesión: sus peticiones deben ir firmadas. */
    deviceId: uuid('device_id'),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('session_user_idx').on(t.userId)],
);

/** Enlace de un solo uso para vincular una cuenta de Google. Solo se guarda su hash. */
export const invitation = identity.table(
  'invitation',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id),
    tokenHash: bytea('token_hash').notNull().unique(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdBy: uuid('created_by').references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [index('invitation_user_idx').on(t.userId)],
);

export const device = identity.table('device', {
  id: id(),
  organizerId: organizerId().references(() => organizer.id),
  label: text('label').notNull(),
  /** Clave pública del celular (JWK, ECDSA P-256). La privada no sale del equipo. */
  publicKey: jsonb('public_key'),
  status: text('status').notNull().default('active'),
  lastSyncAt: ts('last_sync_at'),
  appVersion: text('app_version'),
  createdAt: createdAt(),
});

// ---------- catalog ----------
export const venue = catalog.table('venue', {
  id: id(),
  organizerId: organizerId().references(() => organizer.id),
  name: text('name').notNull(),
  address: text('address'),
});

export const sector = catalog.table('sector', {
  id: id(),
  organizerId: organizerId().references(() => organizer.id),
  venueId: uuid('venue_id')
    .notNull()
    .references(() => venue.id),
  name: text('name').notNull(),
  capacity: integer('capacity').notNull(),
  /** Color de la placa (1 a 6). Vacío: se asigna solo, sin repetir mientras queden. */
  color: smallint('color'),
});

/** kind = 'gate' (acceso al predio, consume el ingreso) o 'zone' (verifica sector, no consume). */
export const checkpoint = catalog.table(
  'checkpoint',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venue.id),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('gate'),
  },
  (t) => [check('checkpoint_kind_ck', sql`${t.kind} in ('gate','zone')`)],
);

export const checkpointSector = catalog.table(
  'checkpoint_sector',
  {
    organizerId: organizerId().references(() => organizer.id),
    checkpointId: uuid('checkpoint_id')
      .notNull()
      .references(() => checkpoint.id),
    sectorId: uuid('sector_id')
      .notNull()
      .references(() => sector.id),
  },
  (t) => [primaryKey({ columns: [t.checkpointId, t.sectorId] })],
);

export const event = catalog.table(
  'event',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venue.id),
    name: text('name').notNull(),
    status: text('status').notNull().default('draft'),
    /** Límite de entradas por documento del comprador, en todo el evento. */
    maxTicketsPerDocument: integer('max_tickets_per_document').notNull().default(10),
    /** Si es falso, el nombre del comprador y de los titulares se puede dejar vacío. */
    requireHolderName: boolean('require_holder_name').notNull().default(true),
    /** Si es falso, la cédula también se puede dejar vacía. Sin documento no hay límite por comprador ni control en la puerta. */
    requireHolderDocument: boolean('require_holder_document').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [check('event_status_ck', sql`${t.status} in ('draft','on_sale','closed')`)],
);

export const eventSession = catalog.table(
  'event_session',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id),
    /** Posición 0..15: es el bit que usa la máscara de sesiones del QR. */
    idx: smallint('idx').notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
  },
  (t) => [unique('event_session_idx_uq').on(t.eventId, t.idx), check('event_session_idx_ck', sql`${t.idx} between 0 and 15`)],
);

export const eventSector = catalog.table(
  'event_sector',
  {
    organizerId: organizerId().references(() => organizer.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id),
    sectorId: uuid('sector_id')
      .notNull()
      .references(() => sector.id),
    requireDocument: boolean('require_document').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.sectorId] })],
);

/** Tarifa: sector + etapa de precio de un evento. `sold <= quota` lo garantiza la base, no solo el código. */
export const rate = catalog.table(
  'rate',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id),
    sectorId: uuid('sector_id')
      .notNull()
      .references(() => sector.id),
    stage: text('stage').notNull(),
    price: money('price').notNull(),
    quota: integer('quota').notNull(),
    sold: integer('sold').notNull().default(0),
    sessionMask: integer('session_mask').notNull(),
    validFrom: ts('valid_from'),
    validUntil: ts('valid_until'),
    /** Tarifa con entradas físicas numeradas: se venden las ya impresas en lotes, no se crean al vender. */
    physical: boolean('physical').notNull().default(false),
  },
  (t) => [
    check('rate_no_oversell_ck', sql`${t.sold} >= 0 and ${t.sold} <= ${t.quota}`),
    check('rate_price_ck', sql`${t.price} >= 0`),
    check('rate_mask_ck', sql`${t.sessionMask} between 1 and 65535`),
  ],
);

// ---------- cashier ----------
export const cashShift = cashier.table(
  'cash_shift',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id),
    openingAmount: money('opening_amount').notNull().default(0),
    declaredAmount: money('declared_amount'),
    openedAt: ts('opened_at').notNull().defaultNow(),
    closedAt: ts('closed_at'),
  },
  (t) => [
    // Un cajero no puede tener dos turnos abiertos a la vez.
    uniqueIndex('cash_shift_one_open_per_user').on(t.userId).where(sql`${t.closedAt} is null`),
  ],
);

// ---------- sales ----------
export const order = sales.table(
  'orders',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => appUser.id),
    cashShiftId: uuid('cash_shift_id').references(() => cashShift.id),
    buyerName: text('buyer_name').notNull(),
    buyerDocument: text('buyer_document').notNull(),
    total: money('total').notNull(),
    status: text('status').notNull().default('completed'),
    /** Reenviar la misma venta (cortes de red en taquilla) no la duplica. */
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('order_idem_uq').on(t.organizerId, t.idempotencyKey),
    index('order_event_buyer_idx').on(t.eventId, t.buyerDocument),
    check('order_status_ck', sql`${t.status} in ('completed','voided')`),
    check('order_total_ck', sql`${t.total} >= 0`),
  ],
);

export const payment = sales.table(
  'payment',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => order.id),
    method: text('method').notNull(),
    amount: money('amount').notNull(),
    reference: text('reference'),
    createdAt: createdAt(),
  },
  (t) => [
    check('payment_method_ck', sql`${t.method} in ('cash','pos','transfer','courtesy')`),
    // POS y transferencia exigen número de operación para poder conciliar (V8).
    check('payment_reference_ck', sql`${t.method} not in ('pos','transfer') or coalesce(${t.reference}, '') <> ''`),
    check('payment_courtesy_ck', sql`${t.method} <> 'courtesy' or ${t.amount} = 0`),
    check('payment_amount_ck', sql`${t.amount} >= 0`),
  ],
);

/** Una devolución anula una entrada y saca dinero de la caja. Una entrada se devuelve una sola vez. */
export const refund = sales.table(
  'refund',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => order.id),
    ticketId: uuid('ticket_id').notNull().unique(),
    amount: money('amount').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    cashShiftId: uuid('cash_shift_id').references(() => cashShift.id),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('refund_method_ck', sql`${t.method} in ('cash','pos','transfer')`),
    check('refund_amount_ck', sql`${t.amount} >= 0`),
    check('refund_reference_ck', sql`${t.method} = 'cash' or coalesce(${t.reference}, '') <> ''`),
  ],
);

// ---------- lotes de entradas físicas ----------
/** Un lote: N entradas numeradas que se registran y se imprimen juntas. El lote es el stock disponible. */
export const ticketBatch = tickets.table(
  'batch',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id),
    rateId: uuid('rate_id')
      .notNull()
      .references(() => rate.id),
    quantity: integer('quantity').notNull(),
    firstNumber: integer('first_number').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAt(),
  },
  (t) => [check('batch_quantity_ck', sql`${t.quantity} between 1 and 1000`)],
);

/**
 * Entrada física pre-impresa. Su id es el que lleva el QR: al venderla se crea la entrada normal con el mismo id,
 * así que el papel impreso sigue siendo válido sin reimprimir.
 */
export const physicalTicket = tickets.table(
  'physical_ticket',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => ticketBatch.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id),
    rateId: uuid('rate_id')
      .notNull()
      .references(() => rate.id),
    sectorId: uuid('sector_id')
      .notNull()
      .references(() => sector.id),
    number: integer('number').notNull(),
    price: money('price').notNull(),
    sessionMask: integer('session_mask').notNull(),
    keyId: smallint('key_id').notNull(),
    /**
     * available: en la bodega central, sin asignar. assigned: en el puesto de un cajero, sin vender.
     * sold: vendida en un turno. void: dañada o perdida (no vuelve a venderse).
     */
    status: text('status').notNull().default('available'),
    printedAt: ts('printed_at'),
    /** Cajero al que se le entregó el número (su lote de puesto). */
    assignedTo: uuid('assigned_to').references(() => appUser.id),
    assignedAt: ts('assigned_at'),
    /** Venta física: quién la registró, en qué turno y cuándo. */
    soldBy: uuid('sold_by').references(() => appUser.id),
    cashShiftId: uuid('cash_shift_id').references(() => cashShift.id),
    soldAt: ts('sold_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    unique('physical_number_uq').on(t.eventId, t.number),
    check('physical_status_ck', sql`${t.status} in ('available','assigned','sold','void')`),
    check('physical_void_reason_ck', sql`${t.status} <> 'void' or coalesce(${t.voidReason}, '') <> ''`),
    index('physical_rate_status_idx').on(t.rateId, t.status),
  ],
);

// ---------- tickets ----------
export const ticket = tickets.table(
  'ticket',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id),
    sectorId: uuid('sector_id')
      .notNull()
      .references(() => sector.id),
    rateId: uuid('rate_id')
      .notNull()
      .references(() => rate.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => order.id),
    holderName: text('holder_name').notNull(),
    holderDocument: text('holder_document').notNull(),
    sessionMask: integer('session_mask').notNull(),
    /** Precio pagado, congelado al vender: una devolución devuelve esto aunque la tarifa cambie después. */
    price: money('price').notNull().default(0),
    /** Sube con cada reimpresión o cambio de nombre: los QR de revisiones anteriores se rechazan. */
    revision: smallint('revision').notNull().default(0),
    keyId: smallint('key_id').notNull().default(1),
    status: text('status').notNull().default('issued'),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
    /** Los celulares piden "lo que cambió desde X" usando esta fecha. */
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('ticket_updated_idx').on(t.organizerId, t.updatedAt),
    index('ticket_event_idx').on(t.eventId),
    index('ticket_order_idx').on(t.orderId),
    check('ticket_status_ck', sql`${t.status} in ('issued','void')`),
    check('ticket_revision_ck', sql`${t.revision} between 0 and 255`),
    // Anular exige motivo (nada se borra, todo se explica).
    check('ticket_void_reason_ck', sql`${t.status} <> 'void' or coalesce(${t.voidReason}, '') <> ''`),
  ],
);

// ---------- access ----------
/**
 * Fuente de verdad de "esta entrada ya entró en esta sesión".
 * La clave primaria es el cerrojo: insertar la fila es entrar; si ya existe, es doble uso.
 */
export const presence = access.table(
  'presence',
  {
    organizerId: organizerId().references(() => organizer.id),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => eventSession.id),
    entryId: uuid('entry_id').notNull(),
    checkpointId: uuid('checkpoint_id')
      .notNull()
      .references(() => checkpoint.id),
    enteredAt: ts('entered_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.sessionId] })],
);

/**
 * Registro de ingresos aceptados o en conflicto. El id lo genera el celular:
 * reenviar el mismo lote (reintentos de red) no duplica nada.
 */
export const entry = access.table(
  'entry',
  {
    id: uuid('id').primaryKey(),
    organizerId: organizerId().references(() => organizer.id),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => eventSession.id),
    checkpointId: uuid('checkpoint_id')
      .notNull()
      .references(() => checkpoint.id),
    deviceId: uuid('device_id').references(() => device.id),
    operatorId: uuid('operator_id').references(() => appUser.id),
    outcome: text('outcome').notNull(),
    offline: boolean('offline').notNull().default(false),
    /** Hora del celular (informativa). La que manda es recordedAt, del servidor. */
    occurredAt: ts('occurred_at').notNull(),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
  },
  (t) => [index('entry_ticket_idx').on(t.ticketId), check('entry_outcome_ck', sql`${t.outcome} in ('accepted','conflict')`)],
);

/** Todo intento de escaneo, aceptado o rechazado, para auditoría y para el panel. */
export const scanAttempt = access.table(
  'scan_attempt',
  {
    id: uuid('id').primaryKey(),
    organizerId: organizerId().references(() => organizer.id),
    ticketId: uuid('ticket_id'),
    checkpointId: uuid('checkpoint_id').references(() => checkpoint.id),
    deviceId: uuid('device_id'),
    operatorId: uuid('operator_id'),
    result: text('result').notNull(),
    reason: text('reason'),
    offline: boolean('offline').notNull().default(false),
    occurredAt: ts('occurred_at').notNull(),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
  },
  (t) => [
    index('scan_attempt_ticket_idx').on(t.ticketId),
    check('scan_attempt_result_ck', sql`${t.result} in ('accepted','rejected','conflict')`),
  ],
);

// ---------- audit ----------
/** Solo inserción: un trigger bloquea UPDATE, DELETE y TRUNCATE (migración 0001_guarantees). */
export const auditLog = audit.table(
  'log',
  {
    id: id(),
    organizerId: organizerId().references(() => organizer.id),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [index('audit_entity_idx').on(t.entity, t.entityId)],
);
