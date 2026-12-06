import { describe, expect, it } from 'vitest';
import { cashDifference } from './cash';

describe('cashDifference', () => {
  it('cuadra cuando el contado es igual a lo esperado', () => {
    expect(cashDifference(1_000_000, 1_000_000)).toMatchObject({ diff: 0, text: 'Caja cuadrada', balanced: true, suspicious: false });
  });
  it('sobra y falta con el monto en guaraníes', () => {
    expect(cashDifference(1_050_000, 1_000_000)).toMatchObject({ text: 'Sobra Gs. 50.000', balanced: false, suspicious: false });
    expect(cashDifference(990_000, 1_000_000)).toMatchObject({ text: 'Falta Gs. 10.000', suspicious: false });
  });
  it('avisa de recontar cuando la diferencia pasa de la mitad de lo esperado', () => {
    expect(cashDifference(10_000_000, 1_000_000).suspicious).toBe(true);
    expect(cashDifference(400_000, 1_000_000).suspicious).toBe(true);
  });
  it('sin efectivo esperado, cualquier monto contado es sospechoso', () => {
    expect(cashDifference(5_000, 0).suspicious).toBe(true);
    expect(cashDifference(0, 0).suspicious).toBe(false);
  });
});
