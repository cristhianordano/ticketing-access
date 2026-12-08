import Dexie, { type Table } from 'dexie';

/** Copia local de una entrada: lo mínimo para decidir en la puerta. Sin documento completo. */
export interface LocalTicket {
  id: string;
  revision: number;
  status: string;
  sectorId: string;
  sessionMask: number;
  holderName: string;
  documentLast3: string;
  /** sha256 hex de `sesión:documento normalizado` (ver la API). Ausente en copias bajadas antes de este cambio. */
  documentHash?: string;
}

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
  tickets!: Table<LocalTicket, string>;
  entered!: Table<LocalEntered, string>;
  outbox!: Table<OutboxItem, string>;
  alerts!: Table<Alert, string>;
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
