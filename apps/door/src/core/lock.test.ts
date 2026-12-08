import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GateDB } from './db';
import { proof } from './device';
import { clearPin, hasPin, MAX_ATTEMPTS, setPin, tryPin, validPin } from './lock';

const online = async () => true;
const offline = async () => false;

describe('PIN local', () => {
  it('abre con el PIN correcto y se bloquea tras demasiados intentos', async () => {
    const db = new GateDB(`pin-${crypto.randomUUID()}`);
    expect(await hasPin(db)).toBe(false);
    await setPin(db, '4821');
    expect(await tryPin(db, '0000', online)).toBe('wrong');
    expect(await tryPin(db, '4821', online)).toBe('ok');
    for (let i = 1; i < MAX_ATTEMPTS; i++) expect(await tryPin(db, '1111', online)).toBe('wrong');
    expect(await tryPin(db, '1111', online)).toBe('locked');
    expect(await tryPin(db, '4821', online)).toBe('locked');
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

describe('PIN sin servidor', () => {
  afterEach(() => vi.useRealTimers());

  it('hace esperar en vez de cerrar la sesión, y al pasar la espera acepta el PIN correcto', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const db = new GateDB('pin-offline');
    await setPin(db, '4821');
    for (let i = 1; i < MAX_ATTEMPTS; i++) expect(await tryPin(db, '1111', offline)).toBe('wrong');
    expect(await tryPin(db, '1111', offline)).toBe('wait');
    expect(await tryPin(db, '4821', offline)).toBe('wait');
    vi.advanceTimersByTime(30_000);
    expect(await tryPin(db, '4821', offline)).toBe('ok');
  });
});
