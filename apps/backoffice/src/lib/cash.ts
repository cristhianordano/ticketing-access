import { gs } from './api';

/** Compara el efectivo contado con el que debería haber. `suspicious`: la diferencia es tan grande que conviene recontar. */
export function cashDifference(counted: number, expected: number) {
  const diff = counted - expected;
  const text = diff === 0 ? 'Caja cuadrada' : `${diff > 0 ? 'Sobra' : 'Falta'} ${gs(Math.abs(diff))}`;
  // Más de la mitad de lo esperado (o cualquier monto si no se esperaba nada): casi seguro un error de conteo o de tipeo.
  const suspicious = Math.abs(diff) > Math.max(expected, 1) / 2;
  return { diff, text, balanced: diff === 0, suspicious };
}
