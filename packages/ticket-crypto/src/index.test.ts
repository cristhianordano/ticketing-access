import * as ed from '@noble/ed25519';
import { describe, expect, it } from 'vitest';
import { generateKeyPair, QR_PREFIX, signTicket, type TicketClaims, validForSession, verifyTicket } from './index';

const SEED = new Uint8Array(32).fill(7);
const claims: TicketClaims = {
  keyId: 1,
  ticketId: '0190a000-0000-7000-8000-000000000001',
  eventId: '0190a000-0000-7000-8000-0000000000e1',
  sectorId: '0190a000-0000-7000-8000-0000000000c1',
  sessionMask: 0b101,
  revision: 2,
};

async function fixedKeys() {
  return ed.keygenAsync(SEED);
}

// Si este caso cambia, los QR ya impresos dejan de validar. No tocar sin subir FORMAT_VERSION.
const GOLDEN =
  'AC1.AQEBkKAAAABwAIAAAAAAAAABAZCgAAAAcACAAAAAAAAA4QGQoAAAAHAAgAAAAAAAAMEABQLV_ZX1sZFWY01bRfdUaOzIgqfgs4pbODl3Y8-wAphxym3MObEQOFShygpl0dokjgGUSNWkvwDLaP9CtRnLwSAF';

describe('ticket-crypto', () => {
  it('firma y verifica ida y vuelta', async () => {
    const { secretKey, publicKey } = await fixedKeys();
    const qr = await signTicket(claims, secretKey);
    const result = await verifyTicket(qr, new Map([[1, publicKey]]));
    expect(result).toEqual({ ok: true, claims });
  });

  it('produce el mismo QR para los mismos datos (caso fijo)', async () => {
    const { secretKey } = await fixedKeys();
    expect(await signTicket(claims, secretKey)).toBe(GOLDEN);
  });

  it('el QR es corto y no contiene datos legibles', async () => {
    const { secretKey } = await fixedKeys();
    const qr = await signTicket(claims, secretKey);
    expect(qr.startsWith(QR_PREFIX)).toBe(true);
    expect(qr.length).toBeLessThan(170);
  });

  it('rechaza cualquier byte alterado', async () => {
    const { secretKey, publicKey } = await fixedKeys();
    const qr = await signTicket(claims, secretKey);
    const body = qr.slice(QR_PREFIX.length);
    for (let i = 0; i < body.length; i += 7) {
      const swapped = body[i] === 'A' ? 'B' : 'A';
      const tampered = QR_PREFIX + body.slice(0, i) + swapped + body.slice(i + 1);
      const r = await verifyTicket(tampered, new Map([[1, publicKey]]));
      expect(r.ok).toBe(false);
    }
  });

  it('rechaza una firma hecha con otra clave', async () => {
    const attacker = await generateKeyPair();
    const { publicKey } = await fixedKeys();
    const forged = await signTicket(claims, attacker.secretKey);
    expect(await verifyTicket(forged, new Map([[1, publicKey]]))).toEqual({ ok: false, reason: 'signature' });
  });

  it('rechaza claves desconocidas (rotación) y formatos inválidos', async () => {
    const { secretKey, publicKey } = await fixedKeys();
    const qr = await signTicket({ ...claims, keyId: 9 }, secretKey);
    expect(await verifyTicket(qr, new Map([[1, publicKey]]))).toEqual({ ok: false, reason: 'unknown_key' });
    for (const junk of ['', 'hola', 'AC1.', 'AC1.!!!', 'AC2.AAAA', QR_PREFIX + 'AAAA']) {
      expect(await verifyTicket(junk, new Map())).toEqual({ ok: false, reason: 'format' });
    }
    expect(await verifyTicket(undefined as unknown as string, new Map())).toEqual({ ok: false, reason: 'format' });
  });

  it('acepta las claves como función', async () => {
    const { secretKey, publicKey } = await fixedKeys();
    const qr = await signTicket(claims, secretKey);
    expect((await verifyTicket(qr, (id) => (id === 1 ? publicKey : undefined))).ok).toBe(true);
  });

  it('valida sesiones por máscara', () => {
    expect(validForSession(claims, 0)).toBe(true);
    expect(validForSession(claims, 1)).toBe(false);
    expect(validForSession(claims, 2)).toBe(true);
    expect(validForSession(claims, 16)).toBe(false);
    expect(validForSession(claims, -1)).toBe(false);
  });

  it('no firma datos fuera de rango', async () => {
    const { secretKey } = await fixedKeys();
    await expect(signTicket({ ...claims, revision: 256 }, secretKey)).rejects.toThrow(RangeError);
    await expect(signTicket({ ...claims, sessionMask: 0x10000 }, secretKey)).rejects.toThrow(RangeError);
    await expect(signTicket({ ...claims, ticketId: 'no-es-uuid' }, secretKey)).rejects.toThrow(TypeError);
  });
});
