import { describe, expect, it } from 'vitest';
import { assignColors } from './colors';

describe('color de sector', () => {
  it('respeta el elegido, no repite mientras queden y agrupa por nombre', () => {
    const colors = assignColors([
      { name: 'Platea', color: null },
      { name: 'Popular', color: null },
      { name: 'VIP', color: 1 },
      { name: ' vip ', color: null },
    ]);
    expect(colors).toEqual({ vip: 1, platea: 2, popular: 3 });
  });
});
