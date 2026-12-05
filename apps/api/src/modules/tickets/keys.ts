import { existsSync, readFileSync } from 'node:fs';

/** Claves privadas de firma. Nunca están en la base: en producción vendrán de Secrets Manager / KMS. */
export interface KeyStore {
  secretKey(organizerId: string, keyId: number): Uint8Array | undefined;
}

/** Formato: { "<organizerId>": { "<keyId>": "<clave en base64>" } } */
// shortcut: relee el archivo en cada uso para que `seed:dev` funcione con el servidor ya encendido. Solo desarrollo;
// en producción esto se reemplaza por Secrets Manager / KMS con caché.
export function keyStoreFromFile(path: string | undefined): KeyStore {
  return {
    secretKey(organizerId, keyId) {
      if (!path || !existsSync(path)) return undefined;
      const data: Record<string, Record<string, string>> = JSON.parse(readFileSync(path, 'utf8'));
      const b64 = data[organizerId]?.[String(keyId)];
      return b64 ? new Uint8Array(Buffer.from(b64, 'base64')) : undefined;
    },
  };
}
