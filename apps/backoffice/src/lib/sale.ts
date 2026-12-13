import { normalizeDocument, type SaleRequest, validDocument, validName } from '@acceso/contracts';

export type Method = 'cash' | 'pos' | 'transfer' | 'courtesy';
/** Un solo nombre por medio de pago en todas las pantallas. */
export const METHOD_LABEL: Record<Method, string> = { cash: 'Efectivo', pos: 'Tarjeta', transfer: 'Transferencia', courtesy: 'Cortesía' };
export interface Person {
  name: string;
  /** Sin puntos. */
  document: string;
  /** Pasaporte o documento extranjero: sin formato ni límite de 7 cifras. */
  other?: boolean;
}
export interface Rate {
  id: string;
  sectorName: string;
  stage: string;
  price: number;
  available: number;
}
export interface SaleDraft {
  eventId: string;
  buyer: Person;
  /** La primera entrada queda a nombre del comprador (lo más común en taquilla). */
  firstIsBuyer: boolean;
  /** Cantidad por tarifa. */
  qty: Record<string, number>;
  holders: Person[];
  method: Method;
  reference: string;
}

export const emptyDraft = (eventId = ''): SaleDraft => ({
  eventId,
  buyer: { name: '', document: '' },
  firstIsBuyer: true,
  qty: {},
  holders: [],
  method: 'cash',
  reference: '',
});

const picked = (d: SaleDraft, rates: Rate[]) => rates.filter((r) => (d.qty[r.id] ?? 0) > 0);

export const ticketCount = (d: SaleDraft, rates: Rate[]) => picked(d, rates).reduce((n, r) => n + (d.qty[r.id] ?? 0), 0);
export const total = (d: SaleDraft, rates: Rate[]) => picked(d, rates).reduce((sum, r) => sum + r.price * (d.qty[r.id] ?? 0), 0);

/** Un asistente por entrada, en el orden de las tarifas elegidas. El primero puede ser el comprador. */
export function holdersFor(d: SaleDraft, rates: Rate[]): Person[] {
  return Array.from({ length: ticketCount(d, rates) }, (_, i) =>
    i === 0 && d.firstIsBuyer ? d.buyer : (d.holders[i] ?? { name: '', document: '' }),
  );
}

/** Qué datos exige el evento de cada persona. */
export interface Need {
  name: boolean;
  document: boolean;
}
const ALL: Need = { name: true, document: true };

/** Una persona está lista cuando tiene lo que el evento exige. */
export const personReady = (p: Person, need: Need = ALL) => (!need.document || !!p.document.trim()) && (!need.name || !!p.name.trim());

/** Próxima persona sin nombre o documento después de `from`, dando la vuelta; -1 si no queda otra. */
export function nextIncomplete(people: Person[], from: number, need: Need = ALL): number {
  for (let step = 1; step <= people.length; step++) {
    const i = (from + step) % people.length;
    const p = people[i] as Person;
    if (i !== from && !personReady(p, need)) return i;
  }
  return -1;
}

/** Devuelve el motivo por el que no se puede cobrar todavía, o null si está listo. */
export function validate(d: SaleDraft, rates: Rate[], maxPerBuyer = Number.POSITIVE_INFINITY, need: Need = ALL): string | null {
  if (!d.eventId) return 'Elija un evento';
  if (ticketCount(d, rates) === 0) return 'Elija al menos una entrada';
  if (ticketCount(d, rates) > maxPerBuyer) return `Máximo ${maxPerBuyer} entradas por comprador`;
  const what = [need.name && 'nombre', need.document && 'cédula'].filter(Boolean).join(' y ');
  if (what) {
    if (!personReady(d.buyer, need)) return `Falta ${what} del comprador`;
    if (holdersFor(d, rates).some((h) => !personReady(h, need))) return `Cada entrada necesita ${what}`;
  }
  const people = [{ who: 'del comprador', p: d.buyer }, ...holdersFor(d, rates).map((p) => ({ who: 'de la entrada', p }))];
  for (const { who, p } of people) {
    if (p.name.trim() && !validName(p.name)) return `Revise el nombre ${who}: nombre y apellido reales, solo con letras`;
    if (p.document.trim() && !validDocument(normalizeDocument(p.document))) return `Revise el documento ${who} (${p.document.trim()})`;
  }
  if ((d.method === 'pos' || d.method === 'transfer') && !d.reference.trim()) return 'Falta el número de operación';
  if (d.method === 'courtesy' && total(d, rates) !== 0) return 'Cortesía: solo para entradas sin costo';
  return null;
}

export function toRequest(d: SaleDraft, rates: Rate[]): SaleRequest {
  const all = holdersFor(d, rates);
  let at = 0;
  const items = picked(d, rates).map((r) => {
    const n = d.qty[r.id] ?? 0;
    const holders = all.slice(at, at + n).map((h) => ({ name: h.name.trim(), document: h.document.trim() }));
    at += n;
    return { rateId: r.id, holders };
  });
  return {
    eventId: d.eventId,
    buyer: { name: d.buyer.name.trim(), document: d.buyer.document.trim() },
    items,
    payments: [{ method: d.method, amount: total(d, rates), ...(d.reference.trim() ? { reference: d.reference.trim() } : {}) }],
  };
}

/**
 * Clave de idempotencia = sesión de venta + contenido. Reintentar la MISMA venta (corte de red) reutiliza la clave y
 * el servidor devuelve la misma orden; cambiar algo genera otra, y tras cada venta exitosa se renueva `nonce`.
 */
export async function idempotencyKey(nonce: string, body: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${nonce}:${hex.slice(0, 32)}`;
}

/** Vuelto a dar en efectivo; null si el recibido no alcanza o no se indicó. */
export const change = (received: number, due: number) => (Number.isFinite(received) && received >= due ? received - due : null);

/** Montos que el cliente probablemente entregue: el total redondeado hacia arriba a cada billete común. */
export const quickCash = (due: number) =>
  [...new Set([20_000, 50_000, 100_000].map((bill) => Math.ceil(due / bill) * bill))].filter((amount) => amount > due);
