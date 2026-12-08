/** El servidor no respondió a tiempo o no se pudo llegar a él: la puerta sigue sola. */
export class NetworkError extends Error {}
/** La sesión venció o fue revocada: hay que volver a iniciar sesión. */
export class AuthError extends Error {}
/** El servidor rechazó el pedido (datos inválidos). No es un problema de red. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type ServerResult =
  | { result: 'accepted'; holder: string; sector: string; verifyDocument?: string }
  | { result: 'rejected'; reason: string; holder?: string; first?: { at: string; checkpointId: string } }
  | { result: 'conflict'; holder: string; first: { at: string; checkpointId: string } };

export interface SyncTicket {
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
export interface SyncPayload {
  cursor: string;
  tickets: SyncTicket[];
  entered: string[];
}
export interface Snapshot extends SyncPayload {
  session: { id: string; idx: number; eventName: string };
  checkpoint: { id: string; name: string; sectorIds: string[] };
  publicKeys: { keyId: number; publicKey: string }[];
  requireDocumentSectorIds: string[];
  sectorNames?: Record<string, string>;
  sectorGates?: Record<string, string[]>;
  sectorColors?: Record<string, number>;
}
export interface ScanBody {
  scanId: string;
  qr: string;
  sessionId: string;
  checkpointId: string;
  offline?: boolean;
  occurredAt?: string;
  /** Qué decidió el celular. Un rechazo local no deja pasar a nadie: el servidor solo lo registra. */
  decision?: 'accepted' | 'rejected';
  deviceReason?: string;
}
export type BatchResult = (ServerResult & { scanId: string }) | { scanId: string; error: string; detail: string };

/** Lo que la app necesita del servidor. En las pruebas se reemplaza por uno falso. */
export interface Api {
  scan(body: ScanBody): Promise<ServerResult>;
  manual(body: { scanId: string; ticketId: string; sessionId: string; checkpointId: string }): Promise<ServerResult>;
  syncScans(scans: ScanBody[]): Promise<BatchResult[]>;
  mismatch(scanId: string, body: { id: string; sessionId: string; occurredAt: string }): Promise<unknown>;
  changes(q: { checkpointId: string; sessionId: string; since: string }): Promise<SyncPayload>;
  snapshot(q: { checkpointId: string; sessionId: string }): Promise<Snapshot>;
}

/** Tiempo máximo de espera antes de validar con los datos del celular (ver PLAN.md 6.3). */
export const ONLINE_TIMEOUT_MS = 800;

export function httpApi(send: (url: string, init?: RequestInit) => Promise<Response> = fetch, base = ''): Api {
  async function call<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
    const ctl = new AbortController();
    const timer = init.timeoutMs ? setTimeout(() => ctl.abort(), init.timeoutMs) : undefined;
    let res: Response;
    try {
      res = await send(base + path, {
        ...init,
        signal: ctl.signal,
        headers: { 'content-type': 'application/json', ...init.headers },
      });
    } catch {
      throw new NetworkError('Sin conexión con el servidor');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401) throw new AuthError('Sesión vencida');
    if (res.status >= 500) throw new NetworkError('El servidor no está disponible');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(body.code ?? 'ERROR', body.detail ?? 'Error');
    return body as T;
  }
  const post = (path: string, body: unknown, timeoutMs?: number) =>
    call<never>(path, { method: 'POST', body: JSON.stringify(body), timeoutMs });
  const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

  return {
    scan: (b) => post('/v1/scans', b, ONLINE_TIMEOUT_MS),
    manual: (b) => post('/v1/scans/manual', b, 5000),
    syncScans: async (scans) =>
      (await call<{ results: BatchResult[] }>('/v1/sync/scans', { method: 'POST', body: JSON.stringify({ scans }), timeoutMs: 20_000 }))
        .results,
    mismatch: (scanId, b) => post(`/v1/scans/${scanId}/mismatch`, b, 5000),
    changes: (q) => call(`/v1/sync/changes?${qs(q)}`, { timeoutMs: 20_000 }),
    snapshot: (q) => call(`/v1/sync/snapshot?${qs(q)}`, { timeoutMs: 120_000 }),
  };
}
