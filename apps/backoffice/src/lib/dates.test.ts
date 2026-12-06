import { describe, expect, it } from 'vitest';
import { suggestEnd } from './dates';

describe('suggestEnd', () => {
  it('propone dos horas después en el mismo día', () => {
    expect(suggestEnd('2026-12-06T18:00', '')).toBe('2026-12-06T20:00');
  });
  it('conserva un fin válido', () => {
    expect(suggestEnd('2026-12-06T18:00', '2026-12-06T19:30')).toBe('2026-12-06T19:30');
  });
  it('corrige un fin anterior al inicio', () => {
    expect(suggestEnd('2026-12-06T18:00', '2026-12-06T17:00')).toBe('2026-12-06T20:00');
  });
  it('cruza la medianoche si hace falta', () => {
    expect(suggestEnd('2026-12-06T23:00', '')).toBe('2026-12-07T01:00');
  });
  it('sin inicio válido no toca el fin', () => {
    expect(suggestEnd('', '')).toBe('');
  });
});
