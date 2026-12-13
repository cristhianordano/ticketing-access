import type { Alert, GateDB, LocalTicket, StoredAlert, StoredTicket } from './db';

// Cifra nombre y documento de la copia local. La clave AES-GCM no se puede extraer: el navegador la usa sin poder leerla,
// así que una copia de la base (o de un respaldo) no sirve. No protege un celular desbloqueado con la app abierta: eso lo cubre el PIN.
// No se puede cifrar dentro de una transacción de Dexie (WebCrypto la dejaría cerrar): por eso se sella antes y se abre después.

const keys = new WeakMap<GateDB, Promise<CryptoKey>>();

function dataKey(db: GateDB): Promise<CryptoKey> {
  let key = keys.get(db);
  if (!key) {
    key = (async () => {
      const saved = await db.getMeta<CryptoKey>('dataKey');
      if (saved) return saved;
      const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await db.setMeta('dataKey', fresh);
      return fresh;
    })();
    keys.set(db, key);
    key.catch(() => keys.delete(db));
  }
  return key;
}

async function seal(db: GateDB, data: object): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await dataKey(db), new TextEncoder().encode(JSON.stringify(data)));
  return Uint8Array.from([...iv, ...new Uint8Array(body)]);
}

async function open<T>(db: GateDB, blob: Uint8Array): Promise<T> {
  const body = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.slice(0, 12) }, await dataKey(db), blob.slice(12));
  return JSON.parse(new TextDecoder().decode(body));
}

type TicketPii = Pick<LocalTicket, 'holderName' | 'documentLast3' | 'document'>;

export async function sealTicket(db: GateDB, t: LocalTicket): Promise<StoredTicket> {
  const { holderName, documentLast3, document, ...rest } = t;
  return { ...rest, pii: await seal(db, { holderName, documentLast3, document }) };
}

/** Acepta también copias guardadas antes del cifrado. */
export async function openTicket(db: GateDB, s: StoredTicket): Promise<LocalTicket> {
  const { pii, ...rest } = s;
  return (pii ? { ...rest, ...(await open<TicketPii>(db, pii)) } : s) as LocalTicket;
}

export async function sealAlert(db: GateDB, a: Alert): Promise<StoredAlert> {
  const { holder, ...rest } = a;
  return { ...rest, pii: await seal(db, { holder }) };
}

export async function openAlert(db: GateDB, s: StoredAlert): Promise<Alert> {
  const { pii, ...rest } = s;
  return (pii ? { ...rest, ...(await open<{ holder: string }>(db, pii)) } : s) as Alert;
}
