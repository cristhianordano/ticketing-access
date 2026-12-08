/** `datetime-local` entrega hora local sin zona ("2026-10-25T20:00"); la API espera ISO con zona. */
export const toIso = (local: string) => new Date(local).toISOString();

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('es-PY', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Valor para un `datetime-local` a partir de un ISO. */
export const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Posiciones (0, 1, 2…) encendidas en la máscara de sesiones. */
export const maskToIdxs = (mask: number) => Array.from({ length: 16 }, (_, i) => i).filter((i) => (mask & (1 << i)) !== 0);

/** Fin sugerido al elegir el inicio: dos horas después, para que un partido del mismo día quede válido sin retocar. */
export const suggestEnd = (from: string, to: string) => {
  const start = new Date(from);
  if (Number.isNaN(start.getTime())) return to;
  if (to && new Date(to) > start) return to;
  return toLocalInput(new Date(start.getTime() + 2 * 3600_000).toISOString());
};

const day = (d: Date) => d.toLocaleDateString('es-PY', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/[.,]/g, '');
const hour = (d: Date) => d.toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "sáb 12 dic" */
export const shortDate = (iso: string) => day(new Date(iso));
/** "sáb 12 dic · 20:00" */
export const shortWhen = (iso: string) => `${day(new Date(iso))} · ${hour(new Date(iso))}`;
/** "sáb 12 dic · 20:00–23:00"; el día de fin solo si es otro. */
export const range = (from: string, to: string) => {
  const [a, b] = [new Date(from), new Date(to)];
  const sameDay = a.toDateString() === b.toDateString();
  return `${shortWhen(from)}–${sameDay ? hour(b) : `${day(b)} ${hour(b)}`}`;
};
