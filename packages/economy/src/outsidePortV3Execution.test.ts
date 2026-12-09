import { describe, expect, test } from 'vitest';
import {
  addPortDepthUsage,
  decidePortTrade,
  initialPortDayState,
  PORT_DAY_MS,
  portDayOf,
  portReferencePriceAt,
  portReferencePriceSeries,
  rollPortDayState,
  type OutsidePortV3Terms,
} from './index';

const terms: OutsidePortV3Terms = {
  version: 'outside-port-v3',
  currency: 'CNY',
  portDistanceKm: 10,
  freightPerKgKm: 0.5,
  goods: [
    {
      commodity: 'Apple',
      unitWeightKg: 1,
      path: { referencePrice: 10, meanReversion: 0.1, volatility: 0.05, min: 5, max: 20 },
      importMarkup: 0.1,
      exportDiscount: 0.1,
      dailyImportDepth: 100,
      dailyExportDepth: 50,
    },
  ],
};

const apple = terms.goods[0]!;

describe('port v3 reference-price path', () => {
  test('the same seed and commodity reproduce the series byte for byte', () => {
    const first = portReferencePriceSeries(apple, 'audit-seed', 90);
    const second = portReferencePriceSeries(apple, 'audit-seed', 90);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(portReferencePriceAt(apple, 'audit-seed', 45)).toBe(first[45]);
  });

  test('a different seed produces a different path but stays inside the bounds', () => {
    const first = portReferencePriceSeries(apple, 'audit-seed', 90);
    const second = portReferencePriceSeries(apple, 'other-seed', 90);
    expect(JSON.stringify(first)).not.toBe(JSON.stringify(second));
    for (const price of second) {
      expect(price).toBeGreaterThanOrEqual(apple.path.min);
      expect(price).toBeLessThanOrEqual(apple.path.max);
    }
  });

  test('day 0 is the definition reference and a zero-volatility path reverts to it', () => {
    expect(portReferencePriceSeries(apple, 'audit-seed', 1)).toEqual([10]);
    const reverting = {
      ...apple,
      path: { ...apple.path, volatility: 0 },
    };
    const series = portReferencePriceSeries(reverting, 'audit-seed', 200);
    expect(series[0]).toBe(10);
    expect(Math.abs(series[199]! - 10)).toBeLessThan(1e-9);
  });

  test('days must be a non-negative safe integer and the seed must not be empty', () => {
    expect(() => portReferencePriceSeries(apple, '', 1)).toThrow('invalid-port-seed');
    expect(() => portReferencePriceSeries(apple, 's', -1)).toThrow('invalid-port-days');
    expect(() => portReferencePriceAt(apple, 's', 1.5)).toThrow('invalid-port-day');
  });
});

describe('port v3 pricing and depth', () => {
  test('import pays reference + markup + freight, export receives reference - discount - freight', () => {
    const importTrade = decidePortTrade({
      terms,
      commodity: 'Apple',
      direction: 'import',
      quantity: 2,
      referencePrice: 10,
      usage: {},
      at: 0,
    });
    expect(importTrade.accepted).toBe(true);
    if (!importTrade.accepted) throw new Error('expected acceptance');
    expect(importTrade.quote.freight).toBe(5);
    expect(importTrade.quote.unitPrice).toBeCloseTo(16);
    expect(importTrade.quote.total).toBeCloseTo(32);
    expect(importTrade.quote.day).toBe(0);

    const exportTrade = decidePortTrade({
      terms,
      commodity: 'Apple',
      direction: 'export',
      quantity: 2,
      referencePrice: 10,
      usage: {},
      at: 0,
    });
    if (!exportTrade.accepted) throw new Error('expected acceptance');
    expect(exportTrade.quote.unitPrice).toBeCloseTo(4);
  });

  test('depth rejects the excess and reports what remains today', () => {
    const first = decidePortTrade({
      terms,
      commodity: 'Apple',
      direction: 'import',
      quantity: 100,
      referencePrice: 10,
      usage: {},
      at: 0,
    });
    if (!first.accepted) throw new Error('expected acceptance');
    expect(first.quote.depthRemaining).toBe(0);

    const usage = addPortDepthUsage({}, 'Apple', 'import', 100);
    const second = decidePortTrade({
      terms,
      commodity: 'Apple',
      direction: 'import',
      quantity: 1,
      referencePrice: 10,
      usage,
      at: 0,
    });
    expect(second.accepted).toBe(false);
    if (second.accepted) throw new Error('expected rejection');
    expect(second.reason).toBe('depth-exceeded');
    expect(second.remaining).toBe(0);
    expect(second.detail).toContain('100');
  });

  test('quantity, commodity and unknown-good refusals are stable reasons', () => {
    const badQuantity = decidePortTrade({
      terms,
      commodity: 'Apple',
      direction: 'import',
      quantity: 0,
      referencePrice: 10,
      usage: {},
      at: 0,
    });
    expect(badQuantity.accepted).toBe(false);
    if (!badQuantity.accepted) expect(badQuantity.reason).toBe('invalid-quantity');

    const unknown = decidePortTrade({
      terms,
      commodity: 'Pear',
      direction: 'import',
      quantity: 1,
      referencePrice: 10,
      usage: {},
      at: 0,
    });
    expect(unknown.accepted).toBe(false);
    if (!unknown.accepted) expect(unknown.reason).toBe('unknown-good');
  });

  test('a day roll clears depth and never moves backwards', () => {
    const state = initialPortDayState(PORT_DAY_MS * 3);
    const used = { ...state, usage: addPortDepthUsage(state.usage, 'Apple', 'import', 10) };
    expect(rollPortDayState(used, PORT_DAY_MS * 3)).toBe(used);
    expect(rollPortDayState(used, PORT_DAY_MS * 4)).toEqual({
      day: 4,
      usage: {},
    });
    expect(() => rollPortDayState(used, PORT_DAY_MS * 2)).toThrow('port-day-went-backwards');
    expect(portDayOf(PORT_DAY_MS * 3 + 1)).toBe(3);
  });
});
