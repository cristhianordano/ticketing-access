import { z } from 'zod';
import { roles } from './permissions';

// Contratos de la API v1. Los usan el servidor (validación) y las apps (formularios y tipos).

export const uuid = z.string().uuid();
const text = z.string().trim().min(1).max(200);
/** Una cédula escrita "4.560.099" y "4560099" es la misma: se guarda sin puntos. Pasaportes y otros quedan igual. */
export const normalizeDocument = (document: string) => {
  const trimmed = document.trim();
  return /^\d[\d. ]*$/.test(trimmed) ? trimmed.replace(/[. ]/g, '') : trimmed;
};
const documentId = text.transform(normalizeDocument);

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Para comparar nombres: sin tildes ni mayúsculas, sin importar el orden ("Pérez, Ana" = "ana perez"). */
export const nameKey = (name: string) =>
  plain(name)
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].flatMap((r) => [r, [...r].reverse().join('')]);
/** Cuatro teclas seguidas de una fila del teclado: "asdf", "qwer", "hjkl". */
const keyboardMash = (letters: string) =>
  ROWS.some((r) => Array.from({ length: Math.max(0, r.length - 3) }, (_, i) => r.slice(i, i + 4)).some((c) => letters.includes(c)));

/** Nombre y apellido con letras; rechaza lo evidentemente inventado ("asdf qwer", "aaa bbb", "Juan 2"). No prueba que la persona exista. */
export function validName(name: string): boolean {
  const words = name.trim().split(/\s+/);
  if (words.length < 2 || !words.every((w) => /^\p{L}[\p{L}'’.-]*$/u.test(w))) return false;
  const real = words.map((w) => plain(w).replace(/[^a-z]/g, '')).filter((l) => l.length >= 2);
  return real.length >= 2 && real.every((l) => !/^(.)\1+$/.test(l) && !keyboardMash(l) && (l.length < 3 || /[aeiouy]/.test(l)));
}

/** Recibe el documento ya normalizado. Cédula: 5 a 10 dígitos que no sean repetidos ni una secuencia. Pasaporte: letras y números, con al menos un dígito. */
export function validDocument(document: string): boolean {
  if (/^\d+$/.test(document)) {
    const seq = '01234567890';
    const rev = '09876543210';
    return (
      document.length >= 5 && document.length <= 10 && !/^(\d)\1+$/.test(document) && !seq.includes(document) && !rev.includes(document)
    );
  }
  return /^[A-Za-z0-9][A-Za-z0-9-]{4,19}$/.test(document) && /\d/.test(document) && !/^(.)\1+$/.test(document);
}

const person = z.object({
  /** Vacío solo vale si el evento no exige nombre (`requireHolderName`); lo comprueba la venta. */
  name: z
    .string()
    .trim()
    .max(200)
    .refine((n) => n === '' || validName(n), 'Escriba nombre y apellido reales, solo con letras'),
  /** Vacío solo vale si el evento no exige documento (`requireHolderDocument`). */
  document: z
    .string()
    .trim()
    .max(200)
    .transform(normalizeDocument)
    .refine((d) => d === '' || validDocument(d), 'Documento inválido: revise la cédula o el pasaporte'),
});

/** Para autocompletar el nombre en la venta. Solo número exacto de cédula. */
export const buyerLookupRequest = z.object({ eventId: uuid, document: documentId.pipe(z.string().min(5).max(20)) });

export const loginRequest = z.object({
  organizer: z.string().trim().min(1).max(60),
  document: text,
  /** Contraseña (administración, taquilla) o PIN (puerta). */
  secret: z.string().min(4).max(200),
});

export * from './permissions';

/** `openingAmount` solo lo puede indicar el administrador; el resto abre con el efectivo predeterminado. */
export const openShiftRequest = z.object({ openingAmount: z.number().int().min(0).optional() });
export const openingAmountRequest = z.object({ openingAmount: z.number().int().min(0).max(1_000_000_000_000) });
export const closeShiftRequest = z.object({ declaredAmount: z.number().int().min(0) });

export const saleRequest = z.object({
  eventId: uuid,
  buyer: person,
  items: z
    .array(z.object({ rateId: uuid, holders: z.array(person).min(1).max(50) }))
    .min(1)
    .max(20),
  payments: z
    .array(
      z.object({
        method: z.enum(['cash', 'pos', 'transfer', 'courtesy']),
        amount: z.number().int().min(0),
        reference: z.string().trim().max(100).optional(),
      }),
    )
    .min(1)
    .max(10),
  /** Solo con permiso de supervisión: usar un documento que ya figura con otro nombre. */
  confirmIdentity: z.boolean().optional(),
});

export const registerDeviceRequest = z.object({
  publicKey: z.object({ kty: z.literal('EC'), crv: z.literal('P-256'), x: z.string().max(100), y: z.string().max(100) }),
  label: z.string().trim().min(1).max(120),
});

export const scanRequest = z.object({
  /** Lo genera el celular (UUID v7) por escaneo: reenviarlo no duplica. */
  scanId: uuid,
  qr: z.string().min(1).max(400),
  sessionId: uuid,
  checkpointId: uuid,
  offline: z.boolean().default(false),
  occurredAt: z.string().datetime().optional(),
  /** Solo en la subida de escaneos sin conexión: qué decidió el celular. Un rechazo local no deja pasar a nadie. */
  decision: z.enum(['accepted', 'rejected']).default('accepted'),
  /** Motivo del rechazo local (ya_ingresó, anulada…), para el registro. */
  deviceReason: z.string().max(40).optional(),
});

export type SaleRequest = z.infer<typeof saleRequest>;
export type ScanRequest = z.infer<typeof scanRequest>;

const reason = z.string().trim().min(3).max(300);

export const voidTicketRequest = z.object({
  reason,
  refund: z.object({ method: z.enum(['cash', 'pos', 'transfer']), reference: z.string().trim().max(100).optional() }).optional(),
});
/** `holderDocument` vacío solo sirve para entradas sin titular; la regla la aplica el servidor. */
export const reissueTicketRequest = z.object({ holderDocument: z.union([documentId, z.literal('')]), reason });
export const renameTicketRequest = z.object({ holder: person, reason, confirmIdentity: z.boolean().optional() });

export const syncQuery = z.object({ checkpointId: uuid, sessionId: uuid });
export const changesQuery = syncQuery.extend({ since: z.string().datetime() });
/** Escaneos hechos sin conexión, subidos en lote. Reenviar el mismo lote no duplica nada. */
/** El documento no era de la persona: se deshace el ingreso `:scanId`. `id` hace que reenviarlo no duplique el registro. */
export const mismatchRequest = z.object({ id: z.uuid(), sessionId: z.uuid(), occurredAt: z.iso.datetime() });

export const syncScansRequest = z.object({ scans: z.array(scanRequest).min(1).max(500) });

export const manualScanRequest = z.object({ scanId: uuid, ticketId: uuid, sessionId: uuid, checkpointId: uuid });

// ---------- administración ----------
const name = z.string().trim().min(1).max(120);
const isoDate = z.string().datetime();
const money = z.number().int().min(0).max(2_000_000_000);

export const createVenueRequest = z.object({ name, address: z.string().trim().max(200).optional() });
export const createSectorRequest = z.object({
  name,
  capacity: z.number().int().min(1).max(500_000),
  color: z.number().int().min(1).max(6).optional(),
});
export const checkpointRequest = z.object({ name, sectorIds: z.array(uuid).min(1).max(50) });

const sessionInput = z.object({ startsAt: isoDate, endsAt: isoDate });
export const createEventRequest = z.object({
  venueId: uuid,
  name,
  maxTicketsPerDocument: z.number().int().min(1).max(500).default(10),
  requireHolderName: z.boolean().default(true),
  requireHolderDocument: z.boolean().default(true),
  sessions: z.array(sessionInput).min(1).max(16),
});
export const updateEventRequest = z.object({
  name: name.optional(),
  maxTicketsPerDocument: z.number().int().min(1).max(500).optional(),
  requireHolderName: z.boolean().optional(),
  requireHolderDocument: z.boolean().optional(),
  status: z.enum(['on_sale', 'closed']).optional(),
});
export const addSessionRequest = sessionInput;
export const createRateRequest = z.object({
  sectorId: uuid,
  stage: name,
  price: money,
  quota: z.number().int().min(1).max(500_000),
  /** Posiciones de las sesiones donde vale (0 = primera). */
  sessionIdxs: z.array(z.number().int().min(0).max(15)).min(1).max(16),
  validFrom: isoDate.nullable().optional(),
  validUntil: isoDate.nullable().optional(),
});
export const updateRateRequest = z.object({
  price: money.optional(),
  quota: z.number().int().min(1).max(500_000).optional(),
  validFrom: isoDate.nullable().optional(),
  validUntil: isoDate.nullable().optional(),
});
export const sectorPolicyRequest = z.object({ requireDocument: z.boolean() });

const grant = z.object({ role: z.enum(roles), eventId: uuid.nullable().default(null), expiresAt: isoDate.nullable().optional() });
const grants = z.array(grant).min(1).max(50);
export const inviteUserRequest = z.object({
  name,
  email: z.string().trim().toLowerCase().email().max(200),
  grants,
  expiresAt: isoDate.nullable().optional(),
});
export const setGrantsRequest = z.object({ grants: z.array(grant).max(50) });

const pin = z.string().regex(/^\d{4,8}$/, 'El PIN debe tener de 4 a 8 números');
const password = z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200);
/** La puerta entra con PIN numérico; el resto con contraseña. */
export const createUserRequest = z
  .object({ name, document: name, role: z.enum(roles), secret: z.string().max(200), expiresAt: isoDate.nullable().optional() })
  .superRefine((u, ctx) => {
    const check = (u.role === 'gate' ? pin : password).safeParse(u.secret);
    if (!check.success) ctx.addIssue({ code: 'custom', path: ['secret'], message: check.error.issues[0]?.message ?? 'Clave inválida' });
  });
export const updateUserRequest = z.object({
  name: name.optional(),
  active: z.boolean().optional(),
  expiresAt: isoDate.nullable().optional(),
});
export const resetSecretRequest = z.object({ secret: z.string().max(200) });
export { password as passwordRule, pin as pinRule };

export const createBatchRequest = z.object({
  /** Lo genera la pantalla: reintentar tras un corte de red no crea (ni imprime) el lote dos veces. */
  id: z.uuid().optional(),
  /** Cuántas entradas numeradas entran en el lote: ese número es el stock disponible. */
  quantity: z.number().int().min(1).max(1000),
  /** Primer número del lote; si se omite, sigue al último número del evento. */
  startNumber: z.number().int().min(1).optional(),
  /** Imprime las etiquetas al registrar el lote. */
  print: z.boolean().default(true),
});

// ---------- control de entradas físicas ----------
const numberList = z.array(z.number().int().min(1)).min(1).max(500);
export const assignNumbersRequest = z.object({ eventId: uuid, cashierId: uuid, numbers: numberList });
export const returnNumbersRequest = z.object({ eventId: uuid, numbers: numberList });
export const voidNumbersRequest = z.object({ eventId: uuid, numbers: numberList, reason: z.string().trim().min(3).max(200) });
export const physicalSaleRequest = z.object({
  eventId: uuid,
  numbers: numberList,
  payment: z.object({
    method: z.enum(['cash', 'pos', 'transfer', 'courtesy']),
    amount: z.number().int().min(0),
    reference: z.string().trim().max(100).optional(),
  }),
  holders: z
    .array(z.object({ name: z.string().trim().max(120), document: z.string().trim().max(30) }))
    .max(500)
    .optional(),
});
