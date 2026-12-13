import { describe, expect, it } from 'vitest';
import {
  change,
  emptyDraft,
  holdersFor,
  idempotencyKey,
  nextIncomplete,
  quickCash,
  type Rate,
  type SaleDraft,
  ticketCount,
  toRequest,
  total,
  validate,
} from './sale';

const rates: Rate[] = [
  { id: 'g', sectorName: 'General', stage: 'general', price: 50_000, available: 10 },
  { id: 'v', sectorName: 'VIP', stage: 'general', price: 200_000, available: 5 },
];
const draft = (over: Partial<SaleDraft> = {}): SaleDraft => ({
  ...emptyDraft('e1'),
  buyer: { name: 'Ana Gómez', document: '3841926' },
  qty: { g: 2, v: 1 },
  holders: [
    { name: '', document: '' },
    { name: 'Luis Pérez', document: '6159284' },
    { name: 'Marta Díaz', document: '2468135' },
  ],
  ...over,
});

describe('venta', () => {
  it('con el nombre dispensado alcanza el documento, pero el nombre escrito sigue debiendo ser real', () => {
    const only = (name: string, document: string) =>
      validate(
        draft({
          buyer: { name, document },
          holders: [
            { name: '', document: '' },
            { name: '', document: '6159284' },
            { name: '', document: '2468135' },
          ],
        }),
        rates,
        undefined,
        { name: false, document: true },
      );
    expect(only('', '3841926')).toBeNull();
    expect(only('', '')).toMatch(/cédula/);
    expect(only('asdf qwer', '3841926')).toMatch(/nombre/);
  });

  it('con nombre y cédula dispensados se puede cobrar sin ellos, pero lo escrito sigue validándose', () => {
    const none = { name: false, document: false };
    const anon = draft({ buyer: { name: '', document: '' }, holders: [] });
    expect(validate(anon, rates, undefined, none)).toBeNull();
    expect(validate(anon, rates)).toMatch(/nombre y cédula/);
    expect(validate(draft({ buyer: { name: '', document: '1234567' }, holders: [] }), rates, undefined, none)).toMatch(/documento/);
  });

  it('no deja cobrar con un nombre o documento inventado', () => {
    const bad = (buyer: { name: string; document: string }) => validate(draft({ buyer }), rates);
    expect(bad({ name: 'asdf qwer', document: '3841926' })).toMatch(/nombre del comprador/);
    expect(bad({ name: 'Ana Gómez', document: '1234567' })).toMatch(/documento del comprador/);
    expect(bad({ name: 'Ana Gómez', document: '3.841.926' })).toBeNull();
  });

  it('calcula cantidad y total', () => {
    expect(ticketCount(draft(), rates)).toBe(3);
    expect(total(draft(), rates)).toBe(300_000);
  });

  it('la primera entrada sale a nombre del comprador y las otras de la lista', () => {
    expect(holdersFor(draft(), rates).map((h) => h.name)).toEqual(['Ana Gómez', 'Luis Pérez', 'Marta Díaz']);
    expect(holdersFor(draft({ firstIsBuyer: false, holders: [{ name: 'Otro', document: '1' }] }), rates)[0]?.name).toBe('Otro');
  });

  it('arma el pedido con los asistentes repartidos por tarifa, en orden', () => {
    const req = toRequest(draft(), rates);
    expect(req.items).toEqual([
      {
        rateId: 'g',
        holders: [
          { name: 'Ana Gómez', document: '3841926' },
          { name: 'Luis Pérez', document: '6159284' },
        ],
      },
      { rateId: 'v', holders: [{ name: 'Marta Díaz', document: '2468135' }] },
    ]);
    expect(req.payments).toEqual([{ method: 'cash', amount: 300_000 }]);
  });

  it('dice qué falta antes de cobrar', () => {
    expect(validate(draft(), rates)).toBeNull();
    expect(validate(draft({ eventId: '' }), rates)).toMatch(/evento/);
    expect(validate(draft({ qty: {} }), rates)).toMatch(/al menos una/);
    expect(validate(draft({ buyer: { name: '', document: '1' } }), rates)).toMatch(/comprador/);
    expect(
      validate(
        draft({
          holders: [
            { name: '', document: '' },
            { name: '', document: '' },
            { name: 'M', document: '1' },
          ],
        }),
        rates,
      ),
    ).toMatch(/Cada entrada/);
    expect(validate(draft({ method: 'pos' }), rates)).toMatch(/operación/);
    expect(validate(draft({ method: 'pos', reference: 'OP-1' }), rates)).toBeNull();
    expect(validate(draft({ method: 'courtesy' }), rates)).toMatch(/sin costo/);
  });

  it('la clave de idempotencia es igual para la misma venta y distinta si cambia algo o la sesión', async () => {
    const a = toRequest(draft(), rates);
    const k1 = await idempotencyKey('n1', a);
    expect(await idempotencyKey('n1', toRequest(draft(), rates))).toBe(k1);
    expect(await idempotencyKey('n1', toRequest(draft({ qty: { g: 1 } }), rates))).not.toBe(k1);
    expect(await idempotencyKey('n2', a)).not.toBe(k1);
  });

  it('frena la venta que pasa el máximo por comprador', () => {
    expect(validate(draft(), rates, 2)).toBe('Máximo 2 entradas por comprador');
    expect(validate(draft(), rates, 3)).toBeNull();
  });

  it('ofrece solo montos que alcanzan para pagar', () => {
    expect(quickCash(210_000)).toEqual([220_000, 250_000, 300_000]);
    expect(quickCash(50_000)).toEqual([60_000, 100_000]);
    expect(quickCash(0)).toEqual([]);
  });

  it('calcula el vuelto', () => {
    expect(change(100_000, 70_000)).toBe(30_000);
    expect(change(50_000, 70_000)).toBeNull();
    expect(change(Number.NaN, 70_000)).toBeNull();
  });
});

describe('nextIncomplete', () => {
  it('salta los completos, da la vuelta y avisa cuando no queda otro', () => {
    const ok = { name: 'Ana', document: '1' };
    const no = { name: '', document: '' };
    expect(nextIncomplete([no, ok, no], 0)).toBe(2);
    expect(nextIncomplete([no, ok, ok], 2)).toBe(0);
    expect(nextIncomplete([ok, no], 1)).toBe(-1);
  });
});
