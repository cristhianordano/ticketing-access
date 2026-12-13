import { describe, expect, it } from 'vitest';
import { nameKey, normalizeDocument, validDocument, validName } from '@acceso/contracts';

describe('validName', () => {
  it.each(['Ana Gómez', 'José Peña', "María D'Angelo", 'Juan P. Díaz', 'Li Ng'])('acepta %s', (n) => expect(validName(n)).toBe(true));
  it.each(['Ana', 'asdf qwer', 'aaa bbb', 'Juan 2', 'Persona 1', 'x y', '  ', '123 456'])('rechaza %s', (n) =>
    expect(validName(n)).toBe(false),
  );
});

describe('validDocument', () => {
  it.each(['4560099', '4.560.099', 'AB123456', 'X1234567'])('acepta %s', (d) => expect(validDocument(normalizeDocument(d))).toBe(true));
  it.each(['1', '1234', '1111111', '1234567', '7654321', '123456789012', 'abcdefg', 'AAAAAAA'])('rechaza %s', (d) =>
    expect(validDocument(normalizeDocument(d))).toBe(false),
  );
});

it('nameKey ignora tildes, mayúsculas, signos y orden', () => {
  expect(nameKey('Pérez, Ana')).toBe(nameKey('ana perez'));
});
