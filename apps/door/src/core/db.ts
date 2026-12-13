import Dexie, { type Table } from 'dexie';

/** Copia local de una entrada: lo mínimo para decidir y buscar en la puerta. */
export interface LocalTicket {
  id: string;
  revision: number;
  status: string;
  sectorId: string;
  sessionMask: number;
  holderName: string;
  documentLast3: string;
  /** Documento normalizado. Ausente en copias bajadas antes de este cambio. */
  document?: string;
}

/** Lo que se guarda: nombre y documento van cifrados en `pii` (ver vault.ts). Las copias anteriores los traen en claro. */
export type StoredTicket = Omit<LocalTicket, 'holderName' | 'documentLast3'> & Partial<LocalTicket> & { pii?: Uint8Array };

/** Entrada que ya ingresó en esta sesión (aquí o en otra puerta). `at` solo existe si ingresó por este celular. */
export interface LocalEntered {
  ticketId: string;
  at?: string;
  checkpointId?: string;
}

/** Escaneo pendiente de subir al servidor. */
export interface OutboxItem {
  scanId: string;
  /** Ausente si el QR no tenía firma válida. */
  ticketId?: string;
  qr: string;
  sessionId: string;
  checkpointId: string;
  occurredAt: string;
  status: 'pending' | 'sent';
  /** Lo que se le mostró al operario. */
  localResult: string;
  /** Solo en `document_mismatch`: el escaneo cuyo ingreso se deshace. */
  revertsScanId?: string;
}

/** Aviso para el supervisor: algo que el celular aceptó pero el servidor no confirma. */
export interface Alert {
  scanId: string;
  at: string;
  holder: string;
  message: string;
  /** El operario ya lo vio. Se conserva para el supervisor. */
  seen?: boolean;
}

export type StoredAlert = Omit<Alert, 'holder'> & { holder?: string; pii?: Uint8Array };

export interface GateConfig {
  eventName: string;
  checkpointId: string;
  checkpointName: string;
  sessionId: string;
  sessionIdx: number;
  sectorIds: string[];
  /** Sectores donde el evento exige comprobar el documento en la puerta. */
  requireDocumentSectorIds: string[];
  /** Cursor de la última sincronización. */
  cursor: string;
  keys: { keyId: number; publicKey: string }[];
  /** id de puerta → nombre, para decir "ingresó por Puerta 2". */
  checkpointNames: Record<string, string>;
  /** Ausente en celulares configurados con una versión anterior. */
  sectorNames?: Record<string, string>;
  sectorGates?: Record<string, string[]>;
  sectorColors?: Record<string, number>;
}

export class GateDB extends Dexie {
  tickets!: Table<StoredTicket, string>;
  entered!: Table<LocalEntered, string>;
  outbox!: Table<OutboxItem, string>;
  alerts!: Table<StoredAlert, string>;
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor(name = 'acceso-door') {
    super(name);
    this.version(1).stores({
      tickets: 'id',
      entered: 'ticketId',
      outbox: 'scanId, status, occurredAt',
      alerts: 'scanId',
      meta: 'key',
    });
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.meta.get(key))?.value as T | undefined;
  }
  setMeta(key: string, value: unknown) {
    return this.meta.put({ key, value });
  }
}
