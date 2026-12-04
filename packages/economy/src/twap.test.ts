import { describe, expect, test } from 'vitest';
import { buyFromPool, createAmmPool, sellToPool } from './amm';
import {
  AMM_TWAP_VERSION,
  assertTwapAccumulator,
  createTwapAccumulator,
  observeTwap,
  observeTwapPool,
  queryTwap,
  type TwapAccumulator,
  type TwapPolicy,
} from './twap';

const HOUR = 3_600_000;
const policy: TwapPolicy = {
  policyVersion: AMM_TWAP_VERSION,
  observationIntervalMs: 0,
  capacity: 64,
  windowMs: 24 * HOUR,
};

describe('amm-twap-v1', () => {
  test('a constant price averages to itself, with no elapsed time it is the current price', () => {
    const acc = createTwapAccumulator({ policy, at: 0, price: 10 });
    expect(queryTwap(acc, { policy, at: 0 })).toEqual({
      arithmeticMean: 10,
      geometricMean: 10,
      fromAt: 0,
      toAt: 0,
      coveredMs: 0,
    });
    const later = queryTwap(acc, { policy, at: 5 * HOUR });
    expect(later.arithmeticMean).toBeCloseTo(10, 12);
    expect(later.geometricMean).toBeCloseTo(10, 12);
    expect(later.coveredMs).toBe(5 * HOUR);
  });

  test('a step is weighted by how long each price held', () => {
    let acc = createTwapAccumulator({ policy, at: 0, price: 10 });
    acc = observeTwap(acc, { policy, at: 1_000, price: 20 });
    const q = queryTwap(acc, { policy, at: 2_000, windowMs: 2_000 });
    expect(q.arithmeticMean).toBeCloseTo(15, 12);
    expect(q.geometricMean).toBeCloseTo(Math.sqrt(200), 12);
    // A window inside the second segment sees only the second price.
    expect(queryTwap(acc, { policy, at: 2_000, windowMs: 500 }).arithmeticMean).toBeCloseTo(20, 12);
  });

  test('a pump reverted at the same instant carries no weight', () => {
    let acc = createTwapAccumulator({ policy, at: 0, price: 10 });
    acc = observeTwap(acc, { policy, at: HOUR, price: 400_000 });
    acc = observeTwap(acc, { policy, at: HOUR, price: 10 });
    const q = queryTwap(acc, { policy, at: 24 * HOUR });
    expect(q.arithmeticMean).toBeCloseTo(10, 9);
    expect(q.geometricMean).toBeCloseTo(10, 9);
  });

  test('a 40,000× spike held for a minute barely moves the geometric daily TWAP', () => {
    let pool = createAmmPool({ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 });
    let acc = createTwapAccumulator({ policy, at: 0, price: 10 });
    // One buy drains 99.5% of the reserve: spot × 40,000.
    const pump = buyFromPool(pool, 99.5);
    pool = pump.poolAfter;
    expect(pool.currencyReserve / pool.commodityReserve).toBeCloseTo(400_000, 3);
    acc = observeTwapPool(acc, { policy, at: 12 * HOUR, pool });
    pool = sellToPool(pool, 99.5).poolAfter;
    acc = observeTwapPool(acc, { policy, at: 12 * HOUR + 60_000, pool });
    const q = queryTwap(acc, { policy, at: 24 * HOUR });
    expect(q.geometricMean).toBeLessThan(10 * 1.01);
    // The arithmetic mean is pulled much harder: geometric is the manipulation-resistant anchor.
    expect(q.arithmeticMean).toBeGreaterThan(q.geometricMean * 20);
  });

  test('the ring keeps at most `capacity` spaced checkpoints and reports its covered window', () => {
    const spaced: TwapPolicy = { ...policy, observationIntervalMs: HOUR, capacity: 4 };
    let acc = createTwapAccumulator({ policy: spaced, at: 0, price: 10 });
    for (let minute = 1; minute <= 10 * 60; minute++) {
      acc = observeTwap(acc, { policy: spaced, at: minute * 60_000, price: 10 + (minute % 7) });
    }
    expect(acc.checkpoints).toHaveLength(4);
    expect(acc.checkpoints.map((c) => c.at)).toEqual([7, 8, 9, 10].map((h) => h * HOUR));
    const q = queryTwap(acc, { policy: spaced, at: 10 * HOUR, windowMs: 24 * HOUR });
    expect(q.fromAt).toBe(7 * HOUR);
    expect(q.coveredMs).toBe(3 * HOUR);
    expect(q.arithmeticMean).toBeGreaterThan(10);
    expect(q.arithmeticMean).toBeLessThan(17);
    expect(() => assertTwapAccumulator(acc, spaced)).not.toThrow();
  });

  test('interpolation between checkpoints is exact when the price was flat between them', () => {
    const spaced: TwapPolicy = { ...policy, observationIntervalMs: HOUR, capacity: 8 };
    let acc = createTwapAccumulator({ policy: spaced, at: 0, price: 10 });
    acc = observeTwap(acc, { policy: spaced, at: HOUR, price: 30 });
    acc = observeTwap(acc, { policy: spaced, at: 2 * HOUR, price: 30 });
    // Window start falls at 1.5 h, between checkpoints (1 h, 2 h) with price 30 throughout.
    const q = queryTwap(acc, { policy: spaced, at: 3 * HOUR, windowMs: 1.5 * HOUR });
    expect(q.arithmeticMean).toBeCloseTo(30, 9);
  });

  test('the state is plain JSON, replays identically, and refuses time going backwards', () => {
    const run = (): TwapAccumulator => {
      let acc = createTwapAccumulator({ policy, at: 1_000, price: 3 });
      for (let i = 1; i <= 20; i++)
        acc = observeTwap(acc, { policy, at: 1_000 + i * 997, price: 3 + i });
      return acc;
    };
    const acc = run();
    expect(JSON.parse(JSON.stringify(acc))).toEqual(acc);
    expect(run()).toEqual(acc);
    expect(() => observeTwap(acc, { policy, at: 1_000, price: 5 })).toThrow(
      'twap-time-went-backwards',
    );
    expect(() => queryTwap(acc, { policy, at: 1_000 })).toThrow('twap-time-went-backwards');
    expect(() => observeTwap(acc, { policy, at: acc.lastObservedAt + 1, price: 0 })).toThrow(
      'positive',
    );
    expect(() => assertTwapAccumulator({ ...acc, checkpoints: [] }, policy)).toThrow(
      'invalid-twap-accumulator',
    );
    expect(() =>
      createTwapAccumulator({ policy: { ...policy, capacity: 1 }, at: 0, price: 1 }),
    ).toThrow('capacity');
  });
});
