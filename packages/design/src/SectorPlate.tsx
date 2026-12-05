const COLORS = 6;

/** Color estable de un sector: el mismo nombre da la misma placa en el panel y en la puerta. */
// shortcut: se asigna por nombre, así que dos sectores pueden compartir color; si un organizador lo necesita, pasar a un color elegido por sector.
export function sectorIndex(name: string): number {
  let h = 5381;
  for (const c of name.trim().toLowerCase()) h = (h * 33 + c.charCodeAt(0)) >>> 0;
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
