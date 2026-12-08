const COLORS = 6;

let chosen: Record<string, number> = {};

/** Colores que manda el servidor (nombre en minúsculas → 1 a 6). */
export function setSectorColors(colors: Record<string, number>) {
  chosen = colors;
}

/** El mismo nombre da la misma placa en el panel y en la puerta. Sin dato del servidor, sale del nombre. */
export function sectorIndex(name: string): number {
  const key = name.trim().toLowerCase();
  if (Object.hasOwn(chosen, key)) return chosen[key] as number;
  let h = 5381;
  for (const c of key) h = (h * 33 + c.charCodeAt(0)) >>> 0;
  return (h % COLORS) + 1;
}

/** Placa de sector, como las de las tribunas: letra o número sobre el color del sector. El nombre completo va siempre al lado, en texto. */
export function SectorPlate({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const mark = (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toUpperCase();
  return (
    <span className={`plate plate-${size}`} style={{ background: `var(--sector-${sectorIndex(name)})` }} aria-hidden="true">
      {mark}
    </span>
  );
}
