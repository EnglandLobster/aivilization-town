import { describe, expect, test } from 'vitest';
import {
  assertWasteStock,
  assertWasteStockTerms,
  wasteStockNamedGoods,
  type WasteStock,
  type WasteStockTerms,
} from './wasteStock';

const stock = (): WasteStock => ({
  version: 'waste-stock-v1',
  locationId: 'near-market',
  commodity: 'kitchen-waste',
  quantity: 3,
  kind: 'bad-thing',
  since: 0,
});

const terms = (): WasteStockTerms => ({ version: 'waste-stock-v1', stocks: [stock()] });

describe('waste stock contract', () => {
  test('accepts a bad-thing stock and counts its commodity', () => {
    expect(() => assertWasteStock(stock())).not.toThrow();
    expect(() => assertWasteStockTerms(terms())).not.toThrow();
    expect(wasteStockNamedGoods(terms())).toEqual(['kitchen-waste']);
  });

  test('rejects a negative quantity, a duplicate place/commodity and a wrong kind', () => {
    expect(() => assertWasteStock({ ...stock(), quantity: -1 })).toThrow('quantity');
    expect(() => assertWasteStock({ ...stock(), kind: 'good-thing' as never })).toThrow('kind');
    expect(() => assertWasteStockTerms({ ...terms(), stocks: [stock(), stock()] })).toThrow(
      'duplicate',
    );
    expect(() => assertWasteStockTerms({ ...terms(), version: 'x' as never })).toThrow('version');
  });
});
