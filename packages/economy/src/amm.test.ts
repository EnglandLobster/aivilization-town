import { expect, test } from 'vitest';
import { createAmmPool, getSpotPrice } from './index';

test('quotes spot price as currency reserve divided by commodity reserve', () => {
  const pool = createAmmPool({
    commodity: 'Apple',
    commodityReserve: 100,
    currencyReserve: 100_000,
  });

  expect(getSpotPrice(pool)).toBe(1_000);
});
