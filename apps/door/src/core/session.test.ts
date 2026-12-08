import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db, logout, resume } from './session';

const me = () => new Response(JSON.stringify({ name: 'Puerta', permissions: ['gate.scan'], authMethod: 'password' }));

describe('salida de la sesión', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('borra la copia de las entradas y conserva los escaneos sin subir', async () => {
    await db.tickets.put({
      id: 't',
      revision: 0,
      status: 'issued',
      sectorId: 's',
      sessionMask: 1,
      holderName: 'Ana',
      documentLast3: '567',
      document: '1234567',
    });
    await db.setMeta('config', {});
    await db.outbox.add({
      scanId: 'e',
      qr: 'x',
      sessionId: 's',
      checkpointId: 'c',
      occurredAt: '2026-12-08T00:00:00Z',
      status: 'pending',
      localResult: 'accepted',
    });
    vi.stubGlobal('fetch', async () => new Response(null, { status: 204 }));
    await logout({ name: 'Puerta' });
    expect(await db.tickets.count()).toBe(0);
    expect(await db.getMeta('config')).toBeUndefined();
    expect(await db.outbox.count()).toBe(1);
  });

  it('sin red, recargar no recupera la sesión; al volver la red se cierra en el servidor', async () => {
    await db.setMeta('auth', { name: 'Puerta' });
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('sin red')));
    await logout({ name: 'Puerta' });
    expect(await resume()).toBeNull();

    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url));
      return String(url).endsWith('/logout') ? new Response(null, { status: 204 }) : me();
    });
    expect(await resume()).toBeNull();
    expect(calls).toEqual(['/v1/auth/logout']);
    expect(await db.getMeta('signOut')).toBeUndefined();
  });
});
