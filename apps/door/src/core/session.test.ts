import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db, logout, resume } from './session';

const me = () => new Response(JSON.stringify({ name: 'Puerta', permissions: ['gate.scan'], authMethod: 'password' }));

describe('salida de la sesión', () => {
  afterEach(() => vi.unstubAllGlobals());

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
