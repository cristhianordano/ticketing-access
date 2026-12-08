import type { GateDB } from './db';

// El celular firma cada petición con una clave que no se puede extraer (ver docs/adr/0002). Copiar la cookie a otro equipo
// no sirve de nada.

const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const b64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** La clave se crea una vez y queda guardada en este equipo (el navegador la conserva sin poder leerla). */
export async function deviceKeys(db: GateDB): Promise<CryptoKeyPair> {
  const saved = await db.getMeta<CryptoKeyPair>('deviceKeys');
  if (saved) return saved;
  const keys = await crypto.subtle.generateKey(ALG, false, ['sign', 'verify']);
  await db.setMeta('deviceKeys', keys);
  return keys;
}

export async function proof(keys: CryptoKeyPair, method: string, path: string, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  const jti = crypto.randomUUID();
  const data = new TextEncoder().encode(`${method}\n${path}\n${iat}\n${jti}`);
  return `${iat}.${jti}.${b64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, data))}`;
}

/** Diferencia con el reloj del servidor, si el del celular está mal. */
let skew = 0;

/** `fetch` de la app de puerta: dice que es la puerta, manda el token de desarrollo si lo hay y firma la petición. */
export function doorFetch(db: GateDB, token?: string) {
  return async (url: string, init: RequestInit = {}): Promise<Response> => {
    const keys = await deviceKeys(db);
    const target = new URL(url, globalThis.location?.origin ?? 'http://localhost');
    const send = async () => {
      const headers = new Headers(init.headers);
      headers.set('x-acceso-app', 'puerta');
      if (token) headers.set('authorization', `Bearer ${token}`);
      headers.set('x-device-proof', await proof(keys, init.method ?? 'GET', target.pathname + target.search, Date.now() + skew));
      return fetch(url, { ...init, headers });
    };
    const res = await send();
    if (res.status !== 401) return res;
    const server = Date.parse(res.headers.get('date') ?? '');
    const code = await res
      .clone()
      .json()
      .then((b) => b.code)
      .catch(() => '');
    if (code !== 'DEVICE_PROOF' || !server || Math.abs(server - Date.now() - skew) < 60_000) return res;
    skew = server - Date.now();
    return send();
  };
}

export type Send = ReturnType<typeof doorFetch>;
