import { describe, expect, test } from 'vitest';
import { assertWasteConservation, settleWastePeriod, wastePileMagnitude } from './wasteStockFlow';

describe('waste stock conservation', () => {
  test('opening plus generated equals closing plus collected plus processed', () => {
    const flow = settleWastePeriod({
      locationId: 'place-a',
      commodity: 'scrap',
      opening: 5,
      generated: 10,
      collected: 6,
      processed: 2,
    });
    expect(flow.closing).toBe(7);
    expect(() => assertWasteConservation(flow)).not.toThrow();
    expect(() => assertWasteConservation({ ...flow, closing: 8 })).toThrow('not-conserved');
  });

  test('collecting more than the stock is refused, never silently clamped', () => {
    expect(() =>
      settleWastePeriod({
        locationId: 'place-a',
        commodity: 'scrap',
        opening: 1,
        generated: 0,
        collected: 2,
        processed: 0,
      }),
    ).toThrow('collected-above-stock');
    expect(
      wastePileMagnitude(
        [
          { locationId: 'place-a', quantity: 4 },
          { locationId: 'place-b', quantity: 3 },
          { locationId: 'place-a', quantity: 1 },
        ],
        'place-a',
      ),
    ).toBe(5);
  });
});
