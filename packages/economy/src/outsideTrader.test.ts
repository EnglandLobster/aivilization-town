import { describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import {
  assertOutsideTraderPolicy,
  createAmmPool,
  decideOutsideMarketDay,
  deriveValueAddedReferencePrices,
  drawOutsideShock,
  getSpotPrice,
  outsideQuote,
  type OutsideTraderPolicy,
} from './index';

// Default outside-trader calibration.
const policy: OutsideTraderPolicy = COUNTY_TOWN_2024_G2_DEFINITION.economy.outsideTrader ?? {
  version: 'outside-market-trader-v2',
  halfSpread: 0.25,
  intervalMs: 86_400_000,
  dailyReversion: 0.25,
  valueAddedPremium: 0.25,
  shock: {
    dailyProbability: 0.1,
    minMagnitude: 0.3,
    maxMagnitude: 0.5,
    minDays: 2,
    maxDays: 4,
  },
  priceRecordLimit: 20,
};
const day = policy.intervalMs;

describe('outside-market-trader-v2', () => {
  test('the policy validates and refuses out-of-range parameters', () => {
    expect(() => assertOutsideTraderPolicy(policy)).not.toThrow();
    for (const bad of [
      { ...policy, halfSpread: 1 },
      { ...policy, halfSpread: -0.1 },
      { ...policy, dailyReversion: 1.5 },
      { ...policy, intervalMs: 0 },
      { ...policy, priceRecordLimit: 0 },
      { ...policy, shock: { ...policy.shock, minDays: 3, maxDays: 2 } },
      { ...policy, shock: { ...policy.shock, minMagnitude: 0.6, maxMagnitude: 0.5 } },
      { ...policy, shock: { ...policy.shock, maxMagnitude: 0.6 } },
    ] as OutsideTraderPolicy[])
      expect(() => assertOutsideTraderPolicy(bad)).toThrow('invalid-outside-trader-policy');
    expect(() =>
      assertOutsideTraderPolicy({
        ...policy,
        version: 'outside-market-trader-v1',
      } as unknown as OutsideTraderPolicy),
    ).toThrow('invalid-outside-trader-policy');
  });

  test('bid and ask sit the half-spread below and above spot', () => {
    const q = outsideQuote(
      createAmmPool({ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1000 }),
      policy,
    );
    expect(q).toEqual({ spot: 10, bid: 7.5, ask: 12.5 });
  });

  test('a recipe output is worth at least its inputs plus the premium, through the chain', () => {
    const prices = deriveValueAddedReferencePrices({
      basePrices: { Wheat: 10, Flour: 10, Bread: 10, Apple: 10, 'Apple Pie': 10 },
      recipes: [
        // Listed out of order: the derivation does not depend on the order of recipes.
        { inputs: { Apple: 1, Flour: 1 }, outputs: { 'Apple Pie': 1 } },
        { inputs: { Flour: 1 }, outputs: { Bread: 1 } },
        { inputs: { Wheat: 1 }, outputs: { Flour: 1 } },
      ],
      premium: 0.25,
    });
    expect(prices.Wheat).toBe(10);
    expect(prices.Flour).toBe(12.5);
    expect(prices.Bread).toBe(15.625);
    expect(prices['Apple Pie']).toBe(28.125);
    // A seeded price above the floor is kept.
    expect(
      deriveValueAddedReferencePrices({
        basePrices: { Wood: 10, Book: 40 },
        recipes: [{ inputs: { Wood: 1 }, outputs: { Book: 1 } }],
        premium: 0.25,
      }).Book,
    ).toBe(40);
    expect(() =>
      deriveValueAddedReferencePrices({
        basePrices: { A: 1, B: 1 },
        recipes: [
          { inputs: { A: 1 }, outputs: { B: 1 } },
          { inputs: { B: 1 }, outputs: { A: 1 } },
        ],
        premium: 0.25,
      }),
    ).toThrow('value-added-recipe-cycle');
  });

  test('a drained pool closes the reversion share of its gap at the boundary', () => {
    const reference = { commodity: 'Apple', commodityReserve: 100, currencyReserve: 1000 };
    const pool = createAmmPool({ commodity: 'Apple', commodityReserve: 200, currencyReserve: 500 });
    const quiet = { ...policy, shock: { ...policy.shock, dailyProbability: 0 } };
    const result = decideOutsideMarketDay({
      policy: quiet,
      seed: 's',
      foundedAt: 0,
      at: day,
      pools: { Apple: pool },
      references: { Apple: reference },
      shock: undefined,
    });
    expect(result.day).toBe(1);
    const move = result.moves[0]!;
    expect(move.poolAfter.commodityReserve).toBe(175);
    expect(move.poolAfter.currencyReserve).toBe(625);
    expect(move.commodityDelta).toBe(-25);
    expect(move.currencyDelta).toBe(125);
    expect(getSpotPrice(move.poolAfter)).toBeGreaterThan(getSpotPrice(pool));
    expect(() =>
      decideOutsideMarketDay({
        policy: quiet,
        seed: 's',
        foundedAt: 0,
        at: day + 1,
        pools: { Apple: pool },
        references: { Apple: reference },
        shock: undefined,
      }),
    ).toThrow('outside-day-not-at-boundary');
    // A pool at its reference does not move.
    expect(
      decideOutsideMarketDay({
        policy: quiet,
        seed: 's',
        foundedAt: 0,
        at: day,
        pools: { Apple: createAmmPool(reference) },
        references: { Apple: reference },
        shock: undefined,
      }).moves,
    ).toEqual([]);
  });

  test('a shock is drawn from the seed and the day, shifts its good while it lasts, then ends', () => {
    const commodities = ['Apple', 'Wheat'];
    const draw = (d: number) =>
      drawOutsideShock({ seed: 'town', day: d, at: d * day, commodities, policy });
    const first = Array.from({ length: 200 }, (_, i) => i + 1).find((d) => draw(d) !== undefined)!;
    expect(first).toBeDefined();
    const shock = draw(first)!;
    expect(draw(first)).toEqual(shock); // replays exactly
    expect(shock.since).toBe(first * day);
    expect((shock.until - shock.since) / day).toBeGreaterThanOrEqual(policy.shock.minDays);
    expect((shock.until - shock.since) / day).toBeLessThanOrEqual(policy.shock.maxDays);
    expect(Math.abs(Math.log(shock.factor))).toBeGreaterThanOrEqual(
      policy.shock.minMagnitude - 1e-9,
    );
    expect(Math.abs(Math.log(shock.factor))).toBeLessThanOrEqual(policy.shock.maxMagnitude + 1e-9);

    const references = Object.fromEntries(
      commodities.map((c) => [
        c,
        { commodity: c, commodityReserve: 100, currencyReserve: 100_000 },
      ]),
    );
    const pools = Object.fromEntries(commodities.map((c) => [c, createAmmPool(references[c]!)]));
    const started = decideOutsideMarketDay({
      policy,
      seed: 'town',
      foundedAt: 0,
      at: first * day,
      pools,
      references,
      shock: undefined,
    });
    expect(started.shockStarted).toEqual(shock);
    const shocked = started.moves.find((m) => m.commodity === shock.commodity)!;
    expect(getSpotPrice(shocked.poolAfter)).toBeCloseTo(1_000 * shock.factor, 1);
    // While it lasts no other shock starts and the good stays at its shifted reference.
    const during = decideOutsideMarketDay({
      policy,
      seed: 'town',
      foundedAt: 0,
      at: shock.until - day,
      pools: { ...pools, [shock.commodity]: shocked.poolAfter },
      references,
      shock,
    });
    expect(during.shockStarted).toBeUndefined();
    expect(during.shockEnded).toBeUndefined();
    expect(during.moves).toEqual([]);
    const ended = decideOutsideMarketDay({
      policy,
      seed: 'town',
      foundedAt: 0,
      at: shock.until,
      pools: { ...pools, [shock.commodity]: shocked.poolAfter },
      references,
      shock,
    });
    expect(ended.shockEnded).toEqual(shock);
    const back = ended.moves.find((m) => m.commodity === shock.commodity);
    const after = back?.poolAfter ?? pools[shock.commodity]!;
    const expectedAfter =
      shocked.poolAfter.currencyReserve +
      policy.dailyReversion * (100_000 - shocked.poolAfter.currencyReserve);
    expect(getSpotPrice(after)).toBeCloseTo(expectedAfter / 100, 1);
  });
});
