import * as ed from '@noble/ed25519';

// Formato del QR: "AC1." + base64url(payload || firma)
//
// payload (53 bytes)
//   0      versión del formato (1)
//   1      id de la clave de firma (permite rotar claves)
//   2-17   id de la entrada (UUID)
//   18-33  id del evento (UUID)
//   34-49  id del sector (UUID)
//   50-51  máscara de sesiones válidas (u16, bit 0 = sesión 0)
//   52     revisión (sube con cada reimpresión o cambio de nombre)
// firma (64 bytes): Ed25519 sobre el payload completo
//
// Sin datos personales: nombre y documento nunca viajan en el QR.

export const QR_PREFIX = 'AC1.';
export const FORMAT_VERSION = 1;
const PAYLOAD_LENGTH = 53;
const SIGNATURE_LENGTH = 64;

export interface TicketClaims {
  ticketId: string;
  eventId: string;
  sectorId: string;
  /** Bit i encendido = la entrada vale para la sesión i (máximo 16 sesiones). */
  sessionMask: number;
  revision: number;
  keyId: number;
}

export type VerifyFailure = 'format' | 'version' | 'unknown_key' | 'signature';
export type VerifyResult = { ok: true; claims: TicketClaims } | { ok: false; reason: VerifyFailure };

/** Clave pública por id de clave. Acepta Map o función para que la app pueda cargarlas del celular. */
export type PublicKeys = ReadonlyMap<number, Uint8Array> | ((keyId: number) => Uint8Array | undefined);

export async function generateKeyPair(): Promise<{ secretKey: Uint8Array; publicKey: Uint8Array }> {
  return ed.keygenAsync();
}

export async function signTicket(claims: TicketClaims, secretKey: Uint8Array): Promise<string> {
  const payload = encodePayload(claims);
  const signature = await ed.signAsync(payload, secretKey);
  const bytes = new Uint8Array(PAYLOAD_LENGTH + SIGNATURE_LENGTH);
  bytes.set(payload);
  bytes.set(signature, PAYLOAD_LENGTH);
  return QR_PREFIX + toBase64Url(bytes);
}

/** Verifica autenticidad. No dice si la entrada ya se usó: eso lo decide la base. */
export async function verifyTicket(qr: string, publicKeys: PublicKeys): Promise<VerifyResult> {
  const bytes = parseQr(qr);
  if (!bytes) return { ok: false, reason: 'format' };

  const payload = bytes.subarray(0, PAYLOAD_LENGTH);
  if (payload[0] !== FORMAT_VERSION) return { ok: false, reason: 'version' };

  const keyId = payload[1]!;
  const publicKey = typeof publicKeys === 'function' ? publicKeys(keyId) : publicKeys.get(keyId);
  if (!publicKey) return { ok: false, reason: 'unknown_key' };

  const valid = await ed.verifyAsync(bytes.subarray(PAYLOAD_LENGTH), payload, publicKey);
  return valid ? { ok: true, claims: decodePayload(payload) } : { ok: false, reason: 'signature' };
}

/** ¿La entrada vale para la sesión `index`? */
export function validForSession(claims: Pick<TicketClaims, 'sessionMask'>, index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < 16 && (claims.sessionMask & (1 << index)) !== 0;
}

function parseQr(qr: string): Uint8Array | null {
  if (typeof qr !== 'string' || !qr.startsWith(QR_PREFIX)) return null;
  const bytes = fromBase64Url(qr.slice(QR_PREFIX.length));
  return bytes && bytes.length === PAYLOAD_LENGTH + SIGNATURE_LENGTH ? bytes : null;
}

function encodePayload(c: TicketClaims): Uint8Array {
  if (!Number.isInteger(c.keyId) || c.keyId < 0 || c.keyId > 255) throw new RangeError('keyId fuera de rango');
  if (!Number.isInteger(c.revision) || c.revision < 0 || c.revision > 255) throw new RangeError('revision fuera de rango');
  if (!Number.isInteger(c.sessionMask) || c.sessionMask < 0 || c.sessionMask > 0xffff) throw new RangeError('sessionMask fuera de rango');

  const out = new Uint8Array(PAYLOAD_LENGTH);
  out[0] = FORMAT_VERSION;
  out[1] = c.keyId;
  out.set(uuidToBytes(c.ticketId), 2);
  out.set(uuidToBytes(c.eventId), 18);
  out.set(uuidToBytes(c.sectorId), 34);
  out[50] = c.sessionMask >> 8;
  out[51] = c.sessionMask & 0xff;
  out[52] = c.revision;
  return out;
}

function decodePayload(p: Uint8Array): TicketClaims {
  return {
    keyId: p[1]!,
    ticketId: bytesToUuid(p.subarray(2, 18)),
    eventId: bytesToUuid(p.subarray(18, 34)),
    sectorId: bytesToUuid(p.subarray(34, 50)),
    sessionMask: (p[50]! << 8) | p[51]!,
    revision: p[52]!,
  };
}

function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '');
  if (uuid.length !== 36 || !/^[0-9a-fA-F]{32}$/.test(hex)) throw new TypeError(`UUID inválido: ${uuid}`);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToUuid(b: Uint8Array): string {
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// btoa/atob existen en navegadores y en Node, así que el mismo código corre en servidor y en la puerta.
function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
