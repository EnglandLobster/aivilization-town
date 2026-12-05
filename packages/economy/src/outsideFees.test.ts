import { describe, expect, test } from 'vitest';
import {
  buyFromPool,
  decideOutsideDirectionalFee,
  decideOutsideMarketDay,
  getSpotPrice,
  outsideDirectionalMarginalQuote,
  outsideFeeBand,
  quoteExternalTrade,
  sellToPool,
  type AmmPool,
  type ExternalTradePolicyV2,
  type OutsideDirectionalFeePolicy,
  type OutsideReference,
  type OutsideShock,
  type OutsideTraderPolicy,
} from './index';
import { assertOutsideDirectionalFeePolicy } from './outsideFees';

const DAY = 86_400_000;

const trader: OutsideTraderPolicy = {
  version: 'outside-market-trader-v2',
  halfSpread: 0.25,
  intervalMs: DAY,
  dailyReversion: 0.1,
  valueAddedPremium: 0.1,
  shock: {
    dailyProbability: 0,
    minMagnitude: 0,
    maxMagnitude: 0.2,
    minDays: 1,
    maxDays: 3,
  },
  priceRecordLimit: 50,
};
const fee: OutsideDirectionalFeePolicy = {
  version: 'outside-directional-fee-v1',
  surchargePerLogDeviation: 0.5,
  maxHalfSpread: 0.5,
  liquidity: 'price-preserving',
};

function poolAt(spot: number, invariant = 10_000_000): AmmPool {
  return {
    commodity: 'Apple',
    commodityReserve: Math.sqrt(invariant / spot),
    currencyReserve: Math.sqrt(invariant * spot),
  };
}

/** One simulated buy/sell with the directional spread applied to the plain pool amount. */
function trade(
  side: 'buy' | 'sell',
  pool: AmmPool,
  quantity: number,
  policy: OutsideDirectionalFeePolicy = fee,
  anchor = 10,
  anchorBase = 10,
) {
  const plain = side === 'buy' ? buyFromPool(pool, quantity) : sellToPool(pool, quantity);
  const quote = decideOutsideDirectionalFee({
    trader,
    fee: policy,
    side,
    poolBefore: pool,
    poolAfter: plain.poolAfter,
    anchor,
    anchorBase,
  });
  const poolAmount = side === 'buy' ? plain.currencyDelta : -plain.currencyDelta;
  return {
    poolAfter: plain.poolAfter,
    poolAmount,
    fee: quote.fee,
    total: side === 'buy' ? poolAmount + quote.fee : poolAmount - quote.fee,
    quote,
  };
}

describe('outside-directional-fee-v1: policy', () => {
  test('B-T1 the policy validates and refuses mismatches', () => {
    expect(() => assertOutsideDirectionalFeePolicy(fee, trader)).not.toThrow();
    const v1 = { ...trader, version: 'outside-market-trader-v1' as const };
    expect(() => assertOutsideDirectionalFeePolicy(fee, v1)).toThrow(
      'invalid-outside-directional-fee',
    );
    for (const bad of [
      { ...fee, surchargePerLogDeviation: -0.1 },
      { ...fee, surchargePerLogDeviation: 11 },
      { ...fee, maxHalfSpread: 0.2 },
      { ...fee, maxHalfSpread: 1 },
      { ...fee, liquidity: 'static' },
      { ...fee, extra: true },
      { ...fee, version: 'outside-directional-fee-v0' },
    ] as unknown as OutsideDirectionalFeePolicy[])
      expect(() => assertOutsideDirectionalFeePolicy(bad, trader)).toThrow(
        'invalid-outside-directional-fee',
      );
  });
});

/**
 * The same piecewise unit price the closed form integrates, sampled at `s`. The marginal quote is
 * the executable definition of the path price; the closed form must match its integral.
 */
function unitPrice(
  side: 'buy' | 'sell',
  spot: number,
  anchor: number,
  anchorBase: number,
  localTrader: OutsideTraderPolicy,
  policy: OutsideDirectionalFeePolicy,
): number {
  const q = outsideDirectionalMarginalQuote({
    trader: localTrader,
    fee: policy,
    spot,
    anchor,
    anchorBase,
  });
  return side === 'buy' ? q.ask : q.bid;
}

function breakpoints(
  side: 'buy' | 'sell',
  a: number,
  b: number,
  anchor: number,
  anchorBase: number,
  localTrader: OutsideTraderPolicy,
  policy: OutsideDirectionalFeePolicy,
): number[] {
  const h = localTrader.halfSpread;
  const kappa = policy.surchargePerLogDeviation;
  const hMax = policy.maxHalfSpread;
  const band = outsideFeeBand({ halfSpread: h, anchor, anchorBase });
  const values = new Set<number>([a, b]);
  const add = (value: number) => {
    if (Number.isFinite(value) && value > a && value < b) values.add(value);
  };
  add(anchor);
  add(side === 'buy' ? band.low / (1 + h) : band.high / (1 - h));
  add(side === 'buy' ? band.low : band.high);
  if (kappa > 0) add(anchor * Math.exp((side === 'buy' ? 1 : -1) * ((hMax - h) / kappa)));
  return [...values].sort((left, right) => left - right);
}

function numericAmount(
  side: 'buy' | 'sell',
  s0: number,
  s1: number,
  invariant: number,
  anchor: number,
  anchorBase: number,
  localTrader: OutsideTraderPolicy,
  policy: OutsideDirectionalFeePolicy,
  steps = 20_000,
): number {
  const [a, b] = side === 'buy' ? [s0, s1] : [s1, s0];
  const rootK = Math.sqrt(invariant);
  const points = breakpoints(side, a, b, anchor, anchorBase, localTrader, policy);
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const lo = points[i]!;
    const hi = points[i + 1]!;
    if (!(lo < hi)) continue;
    // The path price jumps at the anchor (a corrective trade ending exactly there pays no spread,
    // an aggravating one quotes the static spread). A single point has no measure; exclude the
    // segment ends so Simpson samples the open interval's form on both sides of the jump.
    const pad = (hi - lo) * 1e-12;
    const left = lo + pad;
    const right = hi - pad;
    const h = (right - left) / steps;
    const f = (s: number) =>
      unitPrice(side, s, anchor, anchorBase, localTrader, policy) * rootK * 0.5 * s ** -1.5;
    let sum = f(left) + f(right);
    for (let step = 1; step < steps; step++) sum += (step % 2 === 0 ? 2 : 4) * f(left + step * h);
    total += (sum * h) / 3;
  }
  return total;
}

/** A small deterministic generator: the repository forbids Math.random in domain code and tests. */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('outside-directional-fee-v1: closed form', () => {
  test('B-T2 the closed-form integral matches Simpson on the same path price', () => {
    const random = generator(20260512);
    for (let sample = 0; sample < 1000; sample++) {
      const h = 0.05 + random() * 0.25;
      const kappa = 0.1 + random() * 1.9;
      const hMax = h + random() * (0.9 - h);
      const policy: OutsideDirectionalFeePolicy = {
        ...fee,
        surchargePerLogDeviation: kappa,
        maxHalfSpread: hMax,
      };
      const localTrader: OutsideTraderPolicy = { ...trader, halfSpread: h };
      const bound = 0.5 * Math.log((1 + h) / (1 - h));
      const deviation = (random() * 2 - 1) * 0.9 * bound;
      const anchorBase = 5 + random() * 15;
      const anchor = anchorBase * Math.exp(deviation);
      const invariant = 10 ** (4 + random() * 3);
      const spot = (0.5 + random()) * anchor;
      const pool = poolAt(spot, invariant);
      const side = random() < 0.5 ? 'buy' : 'sell';
      const quantity = pool.commodityReserve * (0.01 + random() * 0.15);
      const plain = side === 'buy' ? buyFromPool(pool, quantity) : sellToPool(pool, quantity);
      const quote = decideOutsideDirectionalFee({
        trader: localTrader,
        fee: policy,
        side,
        poolBefore: pool,
        poolAfter: plain.poolAfter,
        anchor,
        anchorBase,
      });
      const savedTrader = trader.halfSpread;
      const numeric = numericAmount(
        side,
        quote.spotBefore,
        quote.spotAfter,
        pool.commodityReserve * pool.currencyReserve,
        anchor,
        anchorBase,
        localTrader,
        policy,
      );
      const relativeError = Math.abs(numeric - quote.dynamicAmount) / quote.dynamicAmount;
      expect(relativeError).toBeLessThan(1e-9);
      expect(trader.halfSpread).toBe(savedTrader);
    }
  }, 180_000);
});

describe('outside-directional-fee-v1: properties', () => {
  test('B-T3 fee never negative; corrective not worse than static; marginal band holds', () => {
    const cases: Array<{ spot: number; anchor: number; anchorBase: number }> = [
      { spot: 8, anchor: 10, anchorBase: 10 },
      { spot: 12, anchor: 10, anchorBase: 10 },
      { spot: 10, anchor: 10, anchorBase: 10 },
      { spot: 9, anchor: 12, anchorBase: 10 },
      { spot: 11, anchor: 8, anchorBase: 10 },
    ];
    for (const item of cases) {
      const pool = poolAt(item.spot);
      const band = outsideFeeBand({
        halfSpread: trader.halfSpread,
        anchor: item.anchor,
        anchorBase: item.anchorBase,
      });
      for (const side of ['buy', 'sell'] as const) {
        const q = trade(side, pool, 20, fee, item.anchor, item.anchorBase);
        expect(q.fee).toBeGreaterThanOrEqual(0);
        if (side === 'buy' && q.quote.spotAfter <= item.anchor)
          expect(q.total).toBeLessThanOrEqual(q.poolAmount * (1 + trader.halfSpread) + 1e-9);
        if (side === 'sell' && q.quote.spotAfter >= item.anchor)
          expect(q.total).toBeGreaterThanOrEqual(q.poolAmount * (1 - trader.halfSpread) - 1e-9);
        const marginal = outsideDirectionalMarginalQuote({
          trader,
          fee,
          spot: item.spot,
          anchor: item.anchor,
          anchorBase: item.anchorBase,
        });
        if (item.spot < item.anchor)
          expect(marginal.ask).toBeGreaterThanOrEqual(
            Math.min(item.spot * (1 + trader.halfSpread), band.low) - 1e-12,
          );
        if (item.spot > item.anchor)
          expect(marginal.bid).toBeLessThanOrEqual(
            Math.max(item.spot * (1 - trader.halfSpread), band.high) + 1e-12,
          );
      }
    }
    // Zero deviation: the marginal price is exactly the static spread.
    const atAnchor = outsideDirectionalMarginalQuote({
      trader,
      fee,
      spot: 10,
      anchor: 10,
      anchorBase: 10,
    });
    expect(atAnchor.ask).toBeCloseTo(10 * (1 + trader.halfSpread), 12);
    expect(atAnchor.bid).toBeCloseTo(10 * (1 - trader.halfSpread), 12);
  });

  test('B-T4 a fixed-state round trip never profits, including paths across the anchor', () => {
    for (const [spot, quantity] of [
      [8, 12],
      [10, 60],
      [12, 15],
    ] as const) {
      const pool = poolAt(spot);
      const bought = trade('buy', pool, quantity);
      const sold = trade('sell', bought.poolAfter, quantity);
      expect(sold.total - bought.total).toBeLessThanOrEqual(1e-6 * bought.poolAmount);
      const soldFirst = trade('sell', pool, quantity);
      const boughtBack = trade('buy', soldFirst.poolAfter, quantity);
      expect(soldFirst.total - boughtBack.total).toBeLessThanOrEqual(1e-6 * soldFirst.poolAmount);
    }
  });
});

function advanceDays(pool: AmmPool, days: number, reference: OutsideReference): AmmPool {
  let current = pool;
  for (let day = 1; day <= days; day++) {
    const outcome = decideOutsideMarketDay({
      policy: trader,
      seed: 'direction-test',
      foundedAt: 0,
      at: day * DAY,
      pools: { Apple: current },
      references: { Apple: reference },
      shock: undefined,
    });
    const move = outcome.moves.find((item) => item.poolKey === 'Apple');
    if (move) current = move.poolAfter;
  }
  return current;
}

describe('outside-directional-fee-v1: no new arbitrage', () => {
  test('B-T5 holding a corrective buy through daily reversion does not profit', () => {
    const reference: OutsideReference = {
      commodity: 'Apple',
      commodityReserve: 1000,
      currencyReserve: 10_000,
    };
    for (const startSpot of [7.5, 8.4, 9.2, 9.9]) {
      const pool: AmmPool = {
        commodity: 'Apple',
        commodityReserve: 1000,
        currencyReserve: 1000 * startSpot,
      };
      const bought = trade('buy', pool, 60);
      for (let days = 1; days <= 10; days++) {
        const afterDays = advanceDays(bought.poolAfter, days, reference);
        const sold = trade('sell', afterDays, 60);
        expect(sold.total - bought.total).toBeLessThanOrEqual(1e-6);
      }
    }
    // Far below the band the buy is priced exactly as before the fee existed.
    const far = trade('buy', poolAt(5), 10);
    expect(far.quote.dynamicAmount).toBeCloseTo(far.poolAmount * (1 + trader.halfSpread), 12);
    expect(far.quote.awayFee).toBeCloseTo(0, 12);
    expect(far.quote.fee).toBeGreaterThanOrEqual(far.poolAmount * trader.halfSpread - 1e-9);
    expect(far.quote.fee - far.poolAmount * trader.halfSpread).toBeLessThanOrEqual(1e-6);
  });

  test('B-T6 a buy before a shock ends and a sell after never beats the static path', () => {
    const reference: OutsideReference = {
      commodity: 'Apple',
      commodityReserve: 1000,
      currencyReserve: 10_000,
    };
    for (const direction of ['up', 'down'] as const) {
      const magnitude = 0.2;
      const factor = Math.exp(direction === 'up' ? magnitude : -magnitude);
      const shock: OutsideShock = {
        commodity: 'Apple',
        direction,
        magnitude,
        factor,
        since: 0,
        until: DAY,
      };
      const pool: AmmPool = { ...reference, commodity: 'Apple' };
      const anchor = 10 * factor;
      const bought = trade('buy', pool, 40, fee, anchor, 10);
      const outcome = decideOutsideMarketDay({
        policy: trader,
        seed: 'shock-test',
        foundedAt: 0,
        at: DAY,
        pools: { Apple: bought.poolAfter },
        references: { Apple: reference },
        shock,
      });
      const afterEnd =
        outcome.moves.find((item) => item.poolKey === 'Apple')?.poolAfter ?? bought.poolAfter;
      const sold = trade('sell', afterEnd, 40, fee, 10, 10);
      const dynamicProfit = sold.total - bought.total;
      const staticBuy = bought.poolAmount * (1 + trader.halfSpread);
      const staticSell = sold.poolAmount * (1 - trader.halfSpread);
      const staticProfit = staticSell - staticBuy;
      expect(dynamicProfit).toBeLessThanOrEqual(Math.max(0, staticProfit) + 1e-9);
    }
  });

  test('B-T7 crossing to the external sector adds no new arbitrage', () => {
    const external: ExternalTradePolicyV2 = {
      policyVersion: 'external-trade-v2',
      referenceAnchor: 'outside-reference',
      balanceDecayRatioPerCadence: 0.01,
      cadenceMs: 1,
      priceImpactRatio: 0.2,
      balanceScale: 50,
      source: 'direction test fixture',
    };
    const A = 10;
    const band = outsideFeeBand({ halfSpread: trader.halfSpread, anchor: A, anchorBase: A });
    // Buy inside the band, then export at the zero-balance outside quote: never a profit.
    const buyPool = poolAt(band.low / (1 + trader.halfSpread) + 0.01);
    const bought = trade('buy', buyPool, 30);
    const exportQuote = quoteExternalTrade({
      direction: 'export',
      policy: external,
      spotPrice: getSpotPrice(buyPool),
      quantity: 30,
      netExportBalance: 0,
      spreadRatio: trader.halfSpread,
      outsideReferencePrice: A,
    });
    expect(exportQuote.total).toBeLessThanOrEqual(bought.total + 1e-9);
    // Import, then sell into a corrective pool: never a profit either.
    const sellPool = poolAt(band.high / (1 - trader.halfSpread) - 0.01);
    const importQuote = quoteExternalTrade({
      direction: 'import',
      policy: external,
      spotPrice: getSpotPrice(sellPool),
      quantity: 30,
      netExportBalance: 0,
      spreadRatio: trader.halfSpread,
      outsideReferencePrice: A,
    });
    const sold = trade('sell', sellPool, 30);
    expect(sold.total).toBeLessThanOrEqual(importQuote.total + 1e-9);
  });
});
