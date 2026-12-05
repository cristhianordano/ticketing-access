/**
 * Números de entradas físicas escritos a mano: "1-5, 8, 10-12".
 * Devuelve la lista ordenada o un mensaje para mostrar al cajero.
 */
export function parseNumbers(input: string, max = 500): { numbers: number[] } | { error: string } {
  const parts = input
    .split(/[,;\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { error: 'Escriba los números de las entradas' };
  const out = new Set<number>();
  for (const part of parts) {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (to < from) return { error: `El rango ${part} está al revés` };
      if (to - from > max) return { error: `El rango ${part} es demasiado grande` };
      for (let n = from; n <= to; n++) out.add(n);
    } else if (/^\d+$/.test(part)) {
      out.add(Number(part));
    } else {
      return { error: `No se entiende "${part}". Use números o rangos como 1-5` };
    }
    if (out.size > max) return { error: `Como máximo ${max} números por operación` };
  }
  if (out.has(0)) return { error: 'Los números empiezan en 1' };
  return { numbers: [...out].sort((a, b) => a - b) };
}

/** Muestra una lista de números como rangos cortos: [1,2,3,5] → "1–3, 5". */
export function formatRanges(numbers: number[]): string {
  if (numbers.length === 0) return '—';
  const sorted = [...numbers].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0] as number;
  let prev = start;
  for (const n of sorted.slice(1)) {
    if (n === prev + 1) {
      prev = n;
      continue;
    }
    ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = n;
    prev = n;
  }
  ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
  return ranges.join(', ');
}
