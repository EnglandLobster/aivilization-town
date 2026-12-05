import { createWorldProjection } from '@aivilization/world';
import { quoteOutsideTrade, townOutsideAnchors } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import { outsideMarketView } from './outsideMarketView';

const policy = {
  version: 'outside-market-trader-v2' as const,
  halfSpread: 0.25,
  intervalMs: 86_400_000,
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
const fee = {
  version: 'outside-directional-fee-v1' as const,
  surchargePerLogDeviation: 0.5,
  maxHalfSpread: 0.5,
  liquidity: 'price-preserving' as const,
};

function world(withFee: boolean) {
  const base = createWorldProjection({
    agents: [],
    marketPools: [
      // Apple trades below its reference, Bread above it: one corrective side each way.
      { commodity: 'Apple', commodityReserve: 125, currencyReserve: 1_000 },
      { commodity: 'Bread', commodityReserve: 1_000, currencyReserve: 12_000 },
    ],
    moneySupply: 0,
    clock: { now: 0, tickDurationMs: 1_000 },
  });
  return {
    ...base,
    outsideTrader: {
      policy,
      seed: 'view-seed',
      foundedAt: 0,
      settledAt: 0,
      references: {
        Apple: { commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 },
        Bread: { commodity: 'Bread', commodityReserve: 1_000, currencyReserve: 12_000 },
      },
      townPrices: {},
      ...(withFee ? { fee } : {}),
    },
  };
}

type OneUnit = ReturnType<typeof quoteOutsideTrade>;
type AugmentedQuote = {
  commodity: string;
  bid: number;
  ask: number;
  referencePrice: number | null;
  anchor: number;
  band: { low: number; high: number };
  deviation: number;
  marginal: { bid: number; ask: number };
  oneUnit: { buy: OneUnit; sell: OneUnit };
};
type FullView = {
  outside: {
    directionalFee?: { version: string; note: string };
    quotes: AugmentedQuote[];
  };
};

describe('outsideMarketView without the directional fee', () => {
  test('keeps the exact pre-existing shape', () => {
    const view = outsideMarketView(world(false), undefined) as unknown as {
      outside: Record<string, unknown> & { quotes: readonly Record<string, unknown>[] };
    };
    expect(Object.keys(view.outside).sort()).toEqual([
      'dailyReversion',
      'event',
      'halfSpread',
      'lastEndedEvent',
      'nextDayAt',
      'note',
      'policyVersion',
      'quotes',
    ]);
    for (const quote of view.outside.quotes) {
      expect(Object.keys(quote).sort()).toEqual(['ask', 'bid', 'commodity', 'referencePrice']);
    }
    expect(JSON.stringify(view)).not.toContain('directionalFee');
    expect(JSON.stringify(view)).not.toContain('marginal');
    expect(JSON.stringify(view)).not.toContain('oneUnit');
  });
});

describe('outsideMarketView with the directional fee', () => {
  test('adds anchors, bands, the marginal quote and one-unit prices per pool in key order', () => {
    const w = world(true);
    const view = outsideMarketView(w, undefined) as unknown as FullView;
    expect(view.outside.directionalFee?.version).toBe('outside-directional-fee-v1');
    expect(view.outside.directionalFee?.note).toContain('up to 0.5');
    expect(view.outside.quotes.map((quote) => quote.commodity)).toEqual(['Apple', 'Bread']);

    const apple = view.outside.quotes[0]!;
    const anchors = townOutsideAnchors(w, 'Apple')!;
    expect(apple.anchor).toBeCloseTo(anchors.anchor, 12);
    expect(apple.band.low).toBeCloseTo(anchors.anchorBase * (1 - policy.halfSpread), 12);
    expect(apple.deviation).toBeCloseTo(Math.log(8 / 10), 12);
    // Buying is corrective here: the marginal ask is the spot, below the static ask.
    expect(apple.marginal.ask).toBeCloseTo(8, 12);
    expect(apple.marginal.ask).toBeLessThan(8 * (1 + policy.halfSpread));
    expect(apple.oneUnit.buy).toEqual(
      quoteOutsideTrade(w, { commodity: 'Apple', side: 'buy', quantity: 1 }),
    );
    expect(apple.oneUnit.sell).toEqual(
      quoteOutsideTrade(w, { commodity: 'Apple', side: 'sell', quantity: 1 }),
    );
    expect(apple.oneUnit.buy!.corrective).toBe(true);

    const bread = view.outside.quotes[1]!;
    expect(bread.deviation).toBeCloseTo(0, 12);
    expect(bread.oneUnit.sell!.corrective).toBe(false);
    // Bread is exactly at its reference: its one-unit prices include the static spread.
    expect(bread.oneUnit.buy!.fee).toBeGreaterThan(0);
    expect(bread.oneUnit.buy!.total).toBeGreaterThan(bread.oneUnit.buy!.poolAmount);
  });

  test('a section view of a good with no resident orders shows the same augmented quote', () => {
    const view = outsideMarketView(world(true), 'Apple') as unknown as {
      outside: { quotes: AugmentedQuote[] };
      townPrices: Record<string, unknown>;
    };
    const quote = view.outside.quotes[0]!;
    expect(quote.anchor).toBeCloseTo(10, 12);
    expect(quote.marginal.bid).toBeGreaterThan(0);
    expect(quote.oneUnit.sell).toBeDefined();
    expect(JSON.stringify(view.townPrices)).toContain('No completed order between residents');
  });
});
