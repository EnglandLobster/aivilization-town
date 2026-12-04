import { describe, expect, test } from 'vitest';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import {
  OUTSIDE_MARKET_TRADER_V2_VERSION,
  assertOutsideTraderPolicy,
  buyFromPool,
  createAmmPool,
  decideOutsideMarketDay,
  drawOutsideShock,
  getSpotPrice,
  outsideReferencePrice,
  outsideRoundTripFriction,
  sellToPool,
  type AmmPool,
  type OutsideReference,
  type OutsideShock,
  type OutsideTraderPolicy,
} from './index';

const v1: OutsideTraderPolicy = TOWN_DEFINITION_V0.economy.outsideTrader!;
const v2: OutsideTraderPolicy = { ...v1, version: OUTSIDE_MARKET_TRADER_V2_VERSION };
const day = v1.intervalMs;
const reference: OutsideReference = {
  commodity: 'Apple',
  commodityReserve: 100,
  currencyReserve: 1_000,
};
const SIZES = [0.001, 0.01, 0.1, 1, 3, 10, 30, 60];

/**
 * Buy `size` through the outside just before the boundary `at` (paying the ask: pool cost ×
 * (1 + halfSpread)), let the outside settle the day on the pool as the purchase left it, then
 * sell the same goods back just after (receiving the bid). Returns proceeds − cost.
 */
function roundTripAcross(input: {
  readonly policy: OutsideTraderPolicy;
  readonly pool: AmmPool;
  readonly at: number;
  readonly shock: OutsideShock | undefined;
  readonly size: number;
  readonly seed?: string;
}): number {
  const h = input.policy.halfSpread;
  const buy = buyFromPool(input.pool, input.size);
  const settled = decideOutsideMarketDay({
    policy: input.policy,
    seed: input.seed ?? 'round-trip',
    foundedAt: 0,
    at: input.at,
    pools: { Apple: buy.poolAfter },
    references: { Apple: reference },
    shock: input.shock,
  });
  const after = settled.moves[0]?.poolAfter ?? buy.poolAfter;
  const sell = sellToPool(after, input.size);
  return -sell.currencyDelta * (1 - h) - buy.currencyDelta * (1 + h);
}

/** Walks the outside day by day from founding, threading the shock state (no resident trades). */
function* outsideDays(policy: OutsideTraderPolicy, seed: string, days: number) {
  let pool = createAmmPool(reference);
  let shock: OutsideShock | undefined;
  for (let d = 1; d <= days; d++) {
    const at = d * day;
    yield { at, pool, shock };
    const result = decideOutsideMarketDay({
      policy,
      seed,
      foundedAt: 0,
      at,
      pools: { Apple: pool },
      references: { Apple: reference },
      shock,
    });
    pool = result.moves[0]?.poolAfter ?? pool;
    if (result.shockEnded) shock = undefined;
    if (result.shockStarted) shock = result.shockStarted;
  }
}

describe('outside-market-trader-v1 shock end (the hole v2 closes)', () => {
  test('buying before a dated down-shock end and selling after is a certain profit', () => {
    const shock: OutsideShock = {
      commodity: 'Apple',
      direction: 'down',
      magnitude: 0.5,
      factor: 0.5,
      since: 0,
      until: 3 * day,
    };
    // The pool sits at its shifted reference when the end is known to come at `until`.
    const shifted = createAmmPool({ ...reference, currencyReserve: 500 });
    const quiet = { ...v1, shock: { ...v1.shock, dailyProbability: 0 } };
    expect(1 / shock.factor).toBeGreaterThan(outsideRoundTripFriction(v1));
    const profits = SIZES.map((size) =>
      roundTripAcross({ policy: quiet, pool: shifted, at: shock.until, shock, size }),
    );
    expect(profits.filter((p) => p > 0).length).toBeGreaterThan(0);
    expect(Math.max(...profits)).toBeGreaterThan(1);
  });
});

describe('outside-market-trader-v2', () => {
  test('v0 calibration validates as v2; a shock step at or beyond the friction is refused', () => {
    expect(() => assertOutsideTraderPolicy(v2)).not.toThrow();
    const tooStrong = {
      ...v2,
      shock: { ...v2.shock, maxMagnitude: Math.log(outsideRoundTripFriction(v2)) },
    };
    expect(() => assertOutsideTraderPolicy(tooStrong)).toThrow('invalid-outside-trader-policy');
    // The same magnitudes stay valid for v1 (unchanged rules).
    expect(() => assertOutsideTraderPolicy({ ...tooStrong, version: v1.version })).not.toThrow();
  });

  test('shocks are log-symmetric: up and down move the price by exp(±magnitude)', () => {
    const shocks = Array.from({ length: 400 }, (_, i) =>
      drawOutsideShock({
        seed: 'town',
        day: i + 1,
        at: (i + 1) * day,
        commodities: ['Apple'],
        policy: v2,
      }),
    ).filter((s): s is OutsideShock => s !== undefined);
    expect(shocks.some((s) => s.direction === 'up')).toBe(true);
    expect(shocks.some((s) => s.direction === 'down')).toBe(true);
    for (const s of shocks) {
      expect(Math.log(s.factor)).toBeCloseTo(s.direction === 'up' ? s.magnitude : -s.magnitude, 12);
      // Same draw sequence as v1: only the factor's form differs.
      const old = drawOutsideShock({
        seed: 'town',
        day: s.since / day,
        at: s.since,
        commodities: ['Apple'],
        policy: v1,
      })!;
      expect({ ...old, factor: s.factor }).toEqual(s);
    }
  });

  test('a shock ends without a step: the pool walks back by reversion', () => {
    const shock: OutsideShock = {
      commodity: 'Apple',
      direction: 'down',
      magnitude: 0.5,
      factor: Math.exp(-0.5),
      since: 0,
      until: 3 * day,
    };
    const quiet = { ...v2, shock: { ...v2.shock, dailyProbability: 0 } };
    const shifted = createAmmPool({ ...reference, currencyReserve: 1_000 * shock.factor });
    const ended = decideOutsideMarketDay({
      policy: quiet,
      seed: 's',
      foundedAt: 0,
      at: shock.until,
      pools: { Apple: shifted },
      references: { Apple: reference },
      shock,
    });
    expect(ended.shockEnded).toEqual(shock);
    const next = getSpotPrice(ended.moves[0]!.poolAfter);
    const expected = 1 - v2.dailyReversion + v2.dailyReversion * Math.exp(0.5);
    expect(next / getSpotPrice(shifted)).toBeCloseTo(expected, 12);
    expect(expected).toBeLessThan(outsideRoundTripFriction(v2));
    // The outside reference price is exogenous: it moves with the shock, not with trades.
    expect(outsideReferencePrice(reference, shock)).toBeCloseTo(10 * shock.factor, 12);
    expect(outsideReferencePrice(reference, undefined)).toBe(10);
  });

  test('over whole down-shock cycles no boundary round trip is a riskless profit', () => {
    // What a resident can know ahead of a boundary is the active shock's end date and the
    // reversion; whether a new shock starts there is a seeded draw they cannot see, so the round
    // trip is judged without onsets (their step alone is held below the friction by the validator).
    const knowable = { ...v2, shock: { ...v2.shock, dailyProbability: 0 } };
    const seen = { down: 0, boundaries: 0 };
    for (const seed of ['town', 'harbor', 'mill', 'quarry']) {
      for (const { at, pool, shock } of outsideDays(v2, seed, 240)) {
        if (shock?.direction === 'down') seen.down++;
        seen.boundaries++;
        for (const size of SIZES) {
          expect(roundTripAcross({ policy: knowable, pool, at, shock, size, seed })).toBeLessThan(
            0,
          );
        }
      }
    }
    expect(seen.down).toBeGreaterThan(20);
  });

  test('the same walk under v1 does contain riskless profits at down-shock ends', () => {
    const knowable = { ...v1, shock: { ...v1.shock, dailyProbability: 0 } };
    let profitable = 0;
    for (const seed of ['town', 'harbor', 'mill', 'quarry']) {
      for (const { at, pool, shock } of outsideDays(v1, seed, 240)) {
        if (shock?.direction !== 'down' || shock.until !== at) continue;
        if (
          SIZES.some(
            (size) => roundTripAcross({ policy: knowable, pool, at, shock, size, seed }) > 0,
          )
        )
          profitable++;
      }
    }
    expect(profitable).toBeGreaterThan(0);
  });
});
