import { describe, expect, test } from 'vitest';
import {
  EXTERNAL_TRADE_V2_VERSION,
  evaluateExternalExportPrice,
  evaluateExternalExportPriceV2,
  evaluateExternalImportPrice,
  evaluateExternalImportPriceV2,
  externalTradeImpactMass,
  externalTradePathImpact,
  isExternalTradePolicyV2,
  quoteExternalTrade,
  resolveExternalTradeReferencePrice,
  validateExternalTradePolicyV2,
  type ExternalTradePolicy,
  type ExternalTradePolicyV2,
} from './externalTrade';

const v1: ExternalTradePolicy = {
  policyVersion: 'external-trade-v1',
  balanceDecayRatioPerCadence: 0.01,
  cadenceMs: 3_600_000,
  priceImpactRatio: 0.2,
  balanceScale: 50,
  source: 'external trade v2 unit test fixture',
};
const v2: ExternalTradePolicyV2 = {
  ...v1,
  policyVersion: EXTERNAL_TRADE_V2_VERSION,
  referenceAnchor: 'outside-reference',
};

/** Exports (or imports) the batches in a row, carrying the balance forward without decay. */
function settleInSequence(
  direction: 'export' | 'import',
  quantities: readonly number[],
  balance: number,
): { total: number; balance: number } {
  let total = 0;
  for (const quantity of quantities) {
    const evaluate =
      direction === 'export' ? evaluateExternalExportPriceV2 : evaluateExternalImportPriceV2;
    const quote = evaluate({ referencePrice: 10, quantity, netExportBalance: balance, policy: v2 });
    total += quote.total;
    balance = quote.balanceAfter;
  }
  return { total, balance };
}

describe('external-trade-v1 batch pricing (the hole v2 closes)', () => {
  test('one large export at a zero balance carries no impact; the same goods split do', () => {
    const whole = evaluateExternalExportPrice({
      spotPrice: 10,
      quantity: 10_000,
      netExportBalance: 0,
      policy: v1,
    });
    expect(whole.impactRatio).toBe(0);
    expect(whole.total).toBe(100_000);
    const first = evaluateExternalExportPrice({
      spotPrice: 10,
      quantity: 5_000,
      netExportBalance: 0,
      policy: v1,
    });
    const second = evaluateExternalExportPrice({
      spotPrice: 10,
      quantity: 5_000,
      netExportBalance: 5_000,
      policy: v1,
    });
    expect(first.total + second.total).toBeLessThan(whole.total);
  });

  test('the import side is the mirror: one batch beats the split', () => {
    const whole = evaluateExternalImportPrice({
      spotPrice: 10,
      quantity: 400,
      netExportBalance: 0,
      policy: v1,
    });
    const split =
      evaluateExternalImportPrice({ spotPrice: 10, quantity: 200, netExportBalance: 0, policy: v1 })
        .total +
      evaluateExternalImportPrice({
        spotPrice: 10,
        quantity: 200,
        netExportBalance: -200,
        policy: v1,
      }).total;
    expect(whole.total).toBeLessThan(split);
  });
});

describe('external-trade-v2 path-integral pricing', () => {
  test('the closed form matches a hand computation below and across saturation', () => {
    // [0, 2500] is exactly the unsaturated range (S² = 2500): ∫ √x / 50 = (2/150) × 125000.
    const below = externalTradePathImpact({
      direction: 'export',
      quantity: 2_500,
      netExportBalance: 0,
      policy: v2,
    });
    expect(below.impactIntegral).toBeCloseTo(5_000 / 3, 9);
    expect(below.averageImpactRatio).toBeCloseTo((0.2 * (5_000 / 3)) / 2_500, 12);
    // [1600, 3600]: unsaturated [1600, 2500] = (2/150)(125000 − 64000), saturated 1100.
    const across = externalTradePathImpact({
      direction: 'export',
      quantity: 2_000,
      netExportBalance: 1_600,
      policy: v2,
    });
    expect(across.impactIntegral).toBeCloseTo((2 / 150) * 61_000 + 1_100, 9);
    // Deep in saturation every unit pays the cap.
    expect(
      externalTradePathImpact({
        direction: 'export',
        quantity: 10,
        netExportBalance: 1_000_000,
        policy: v2,
      }).averageImpactRatio,
    ).toBeCloseTo(0.2, 12);
  });

  test('the impact mass is continuous at saturation and its differences are the path integral', () => {
    const s = v2.balanceScale;
    expect(externalTradeImpactMass(s * s, s)).toBeCloseTo((2 / 3) * s * s, 9);
    expect(externalTradeImpactMass(s * s + 1e-9, s)).toBeCloseTo((2 / 3) * s * s, 6);
    const path = externalTradePathImpact({
      direction: 'export',
      quantity: 3_000,
      netExportBalance: 700,
      policy: v2,
    });
    expect(path.impactIntegral).toBeCloseTo(
      externalTradeImpactMass(3_700, s) - externalTradeImpactMass(700, s),
      9,
    );
  });

  test('one export of Q settles exactly what Q1 + Q2 in a row settle (and any split)', () => {
    for (const start of [0, 37, 1_600, 2_499, 9_000, -300, -5_000]) {
      for (const [q1, q2] of [
        [1, 1],
        [10, 2_000],
        [2_500, 2_500],
        [0.25, 7_777.5],
        [4_000, 1],
      ] as const) {
        const one = settleInSequence('export', [q1 + q2], start);
        const two = settleInSequence('export', [q1, q2], start);
        expect(two.balance).toBe(one.balance);
        expect(two.total).toBeCloseTo(one.total, 9);
        expect(Math.abs(two.total - one.total)).toBeLessThanOrEqual(1e-12 * one.total);
      }
    }
    const many = settleInSequence('export', Array<number>(100).fill(50), 0);
    const once = settleInSequence('export', [5_000], 0);
    expect(many.total).toBeCloseTo(once.total, 8);
  });

  test('imports are path-priced and split-invariant too, and cost more the more is imported', () => {
    for (const start of [0, -1_600, 2_000, 100]) {
      const one = settleInSequence('import', [3_000], start);
      const two = settleInSequence('import', [1_234, 1_766], start);
      expect(two.balance).toBe(one.balance);
      expect(two.total).toBeCloseTo(one.total, 9);
    }
    const small = evaluateExternalImportPriceV2({
      referencePrice: 10,
      quantity: 100,
      netExportBalance: 0,
      policy: v2,
    });
    const large = evaluateExternalImportPriceV2({
      referencePrice: 10,
      quantity: 10_000,
      netExportBalance: 0,
      policy: v2,
    });
    expect(large.unitPrice).toBeGreaterThan(small.unitPrice);
    expect(large.unitPrice).toBeLessThanOrEqual(10 * 1.2);
    // An export into a net-import balance is unaffected until it crosses zero.
    const intoImports = evaluateExternalExportPriceV2({
      referencePrice: 10,
      quantity: 100,
      netExportBalance: -100,
      policy: v2,
    });
    expect(intoImports).toMatchObject({ unitPrice: 10, total: 1_000, impactRatio: 0 });
  });

  test('the base price comes from the anchor, not from a pumped local spot', () => {
    // A single buy lifted the local spot 40,000×; the outside reference did not move.
    const pumpedSpot = 10 * 40_000;
    const anchored = quoteExternalTrade({
      direction: 'export',
      policy: v2,
      spotPrice: pumpedSpot,
      outsideReferencePrice: 10,
      spreadRatio: 0.25,
      quantity: 1,
      netExportBalance: 0,
    });
    expect(anchored.referencePrice).toBe(7.5);
    expect(anchored.total).toBeLessThan(7.5);
    // With a band the spot can move the quote, but only within it.
    const banded = resolveExternalTradeReferencePrice({
      policy: { ...v2, anchorBandRatio: 0.2 },
      spotPrice: pumpedSpot,
      outsideReferencePrice: 10,
    });
    expect(banded).toEqual({ referencePrice: 12, anchorPrice: 10 });
    expect(
      resolveExternalTradeReferencePrice({
        policy: { ...v2, anchorBandRatio: 0.2 },
        spotPrice: 9,
        outsideReferencePrice: 10,
      }).referencePrice,
    ).toBe(9);
    expect(
      resolveExternalTradeReferencePrice({
        policy: { ...v2, referenceAnchor: 'twap' },
        spotPrice: pumpedSpot,
        twapPrice: 10.5,
      }).referencePrice,
    ).toBe(10.5);
    // A missing anchor fails closed instead of falling back to the spot.
    expect(() =>
      resolveExternalTradeReferencePrice({
        policy: { ...v2, referenceAnchor: 'twap' },
        spotPrice: pumpedSpot,
        outsideReferencePrice: 10,
      }),
    ).toThrow('reference price unavailable for anchor twap');
  });

  test('quoteExternalTrade under v1 is exactly the v1 rule the world settles today', () => {
    for (const direction of ['export', 'import'] as const) {
      const quote = quoteExternalTrade({
        direction,
        policy: v1,
        spotPrice: 12,
        quantity: 7,
        netExportBalance: direction === 'export' ? 400 : -400,
        spreadRatio: 0.25,
      });
      const base = direction === 'export' ? 12 * 0.75 : 12 * 1.25;
      const evaluate =
        direction === 'export' ? evaluateExternalExportPrice : evaluateExternalImportPrice;
      expect(quote).toEqual({
        ...evaluate({
          spotPrice: base,
          quantity: 7,
          netExportBalance: direction === 'export' ? 400 : -400,
          policy: v1,
        }),
        referencePrice: base,
      });
    }
  });

  test('the v2 policy validates and is recognized by version', () => {
    expect(isExternalTradePolicyV2(v1)).toBe(false);
    expect(isExternalTradePolicyV2(v2)).toBe(true);
    expect(() => validateExternalTradePolicyV2(v2)).not.toThrow();
    expect(() => validateExternalTradePolicyV2({ ...v2, anchorBandRatio: -0.1 })).toThrow(
      'anchorBandRatio',
    );
    expect(() =>
      validateExternalTradePolicyV2({
        ...v2,
        referenceAnchor: 'last-trade' as ExternalTradePolicyV2['referenceAnchor'],
      }),
    ).toThrow('referenceAnchor');
  });
});
