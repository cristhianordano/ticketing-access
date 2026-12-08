import type { Grant, Permission } from '@acceso/contracts';

/** Error del servidor ya traducido: `detail` está en español y se puede mostrar tal cual. */
export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

export const errText = (e: unknown) =>
  e instanceof ApiProblem ? e.message : 'Algo falló. Intente de nuevo; si se repite, avise al administrador.';

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.timeoutMs ? AbortSignal.timeout(init.timeoutMs) : undefined,
    });
  } catch {
    throw new ApiProblem(0, 'NETWORK', 'No hay conexión con el servidor. Revise la red e intente de nuevo.');
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/v1/auth/login')) onUnauthorized();
  if (!res.ok) throw new ApiProblem(res.status, body.code ?? 'ERROR', body.detail ?? 'Ocurrió un error');
  return body as T;
}

/** Miles con punto, siempre: no depende del idioma del navegador (guaraníes enteros, sin decimales). */
export const fmtInt = (n: number) => String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const gs = (n: number) => `${n < 0 ? '−' : ''}Gs. ${fmtInt(Math.abs(n))}`;
export const when = (iso: string) =>
  new Date(iso).toLocaleString('es-PY', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export interface User {
  userId: string;
  name: string;
  grants: Grant[];
  permissions: Permission[];
}
export interface PrintableTicket {
  ticketId: string;
  qr: string;
  holderName: string;
  holderDocument: string;
  eventName: string;
  sectorName: string;
  revision: number;
}
export interface ShiftSummary {
  shiftId: string;
  openedAt: string;
  openingAmount: number;
  expectedCash: number;
  byMethod: Record<string, number>;
  refunds: Record<string, number>;
}
