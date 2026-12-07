import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { GateDB } from './db';
import { proof } from './device';
import { clearPin, hasPin, MAX_ATTEMPTS, setPin, tryPin, validPin } from './lock';

describe('PIN local', () => {
  it('abre con el PIN correcto y se bloquea tras demasiados intentos', async () => {
    const db = new GateDB(`pin-${crypto.randomUUID()}`);
    expect(await hasPin(db)).toBe(false);
    await setPin(db, '4821');
    expect(await tryPin(db, '0000')).toBe('wrong');
    expect(await tryPin(db, '4821')).toBe('ok');
    for (let i = 1; i < MAX_ATTEMPTS; i++) expect(await tryPin(db, '1111')).toBe('wrong');
    expect(await tryPin(db, '1111')).toBe('locked');
    expect(await tryPin(db, '4821')).toBe('locked');
    await clearPin(db);
    expect(await hasPin(db)).toBe(false);
  });

  it('pide de 4 a 8 números', () => {
    expect(['1234', '12345678'].every(validPin)).toBe(true);
    expect(['123', '123456789', '12a4'].some(validPin)).toBe(false);
  });
});

describe('firma del celular', () => {
  it('firma método, ruta, hora e identificador, como lo verifica el servidor', async () => {
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const [iat, jti, signature] = (await proof(keys, 'POST', '/v1/scans')).split('.') as [string, string, string];
    const bytes = Uint8Array.from(atob(signature.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const data = new TextEncoder().encode(`POST\n/v1/scans\n${iat}\n${jti}`);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, keys.publicKey, bytes, data)).toBe(true);
    expect(keys.privateKey.extractable).toBe(false);
  });
});
