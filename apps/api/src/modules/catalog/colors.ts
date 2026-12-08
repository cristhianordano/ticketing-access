import { asc } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import { sector } from '../../db/schema';

const COLORS = [1, 2, 3, 4, 5, 6];

/**
 * Color de cada nombre de sector (en minúsculas), el mismo en todas las sedes. Primero los elegidos; el resto, por orden de alta, toma uno libre.
 * shortcut: los automáticos pueden correrse al borrar un sector o elegir un color; elegirlo en Sedes lo deja fijo.
 */
export function assignColors(rows: { name: string; color: number | null }[]): Record<string, number> {
  const out = new Map<string, number>();
  const key = (name: string) => name.trim().toLowerCase();
  for (const r of rows) if (r.color && !out.has(key(r.name))) out.set(key(r.name), r.color);
  for (const r of rows) {
    if (out.has(key(r.name))) continue;
    const used = new Set(out.values());
    out.set(key(r.name), COLORS.find((c) => !used.has(c)) ?? (out.size % COLORS.length) + 1);
  }
  return Object.fromEntries(out);
}

export async function sectorColors(tx: Tx) {
  return assignColors(await tx.select({ name: sector.name, color: sector.color }).from(sector).orderBy(asc(sector.id)));
}
