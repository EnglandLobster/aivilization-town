import { describe, expect, test } from 'vitest';
import type { OutsideInsuranceTerms } from './outsideInsurance';
import {
  assertDirectQuote,
  assertStopLossAudit,
  decideClaim,
  expectedLayerLoss,
  quoteDirectCover,
  quoteStopLoss,
  stopLossPayout,
  type InsurancePolicy,
  type InsuranceSeverityShare,
} from './pricing';

const DAY = 86_400_000;

const terms: OutsideInsuranceTerms = {
  version: 'outside-insurance-v1',
  directLoadingBps: 2_000,
  stopLossLoadingBps: 2_500,
  fixedFee: 50,
  maxExposureItems: 20,
  defaultDeductible: 100,
  coverageLimitRatioBps: 10_000,
  auditRules: ['IN1', 'IN2', 'IN3'],
};

const severity: readonly InsuranceSeverityShare[] = [
  { band: 'minor', weightPpm: 500_000, damageSharePpm: 50_000 },
  { band: 'moderate', weightPpm: 300_000, damageSharePpm: 200_000 },
  { band: 'severe', weightPpm: 150_000, damageSharePpm: 500_000 },
  { band: 'catastrophic', weightPpm: 50_000, damageSharePpm: 1_000_000 },
];

const directInput = {
  terms,
  quoteId: 'q-direct',
  subjectId: 'b-1',
  coverageId: 'fire',
  termStart: 0,
  termEnd: 30 * DAY,
  replacementValue: 10_000,
  worstStateRatePpm: 100,
  severity,
};

describe('direct cover pricing', () => {
  test('IN1: the premium is the loaded worst-state expectation plus the fee', () => {
    const quote = quoteDirectCover(directInput);
    // 10,000 × 100 ppm × 21 % × 30 days = 6.3 → 6; (6 × 1.2) + 50 = 57.2 → 58.
    expect(quote.expectedLossWorstState).toBe(6);
    expect(quote.premium).toBe(58);
    expect(quote.coverageLimit).toBeLessThanOrEqual(quote.replacementValue);
    expect(() => assertDirectQuote(quote, terms)).not.toThrow();
  });

  test('IN1 negative: a premium under the floor is refused', () => {
    const quote = quoteDirectCover(directInput);
    expect(() => assertDirectQuote({ ...quote, premium: 10 }, terms)).toThrow('IN1');
  });

  test('IN2: cover above replacement value or a deductible above cover is refused', () => {
    const quote = quoteDirectCover(directInput);
    expect(() => assertDirectQuote({ ...quote, coverageLimit: 20_000 }, terms)).toThrow('IN2');
    expect(() => assertDirectQuote({ ...quote, deductible: 20_000 }, terms)).toThrow('IN2');
    expect(() => quoteDirectCover({ ...directInput, coverageLimit: 20_000 })).toThrow(
      'coverage-above-ratio',
    );
  });
});

describe('stop-loss exact convolution', () => {
  const exposure = [
    { subjectId: 'b-1', coverageLimit: 3_000, replacementValue: 10_000 },
    { subjectId: 'b-2', coverageLimit: 3_000, replacementValue: 10_000 },
  ];
  const input = {
    terms,
    quoteId: 'q-layer',
    cedentId: 'e-mutual',
    attachment: 500,
    limit: 5_000,
    exposure,
    termDays: 30,
    worstStateRatePpmBySubject: { 'b-1': 100, 'b-2': 100 },
    severity,
  };

  /** The same distribution enumerated independently of the module under test. */
  function independentExpectation(): number {
    const outcomes = [
      { loss: 0, weightPpm: 997_000 },
      { loss: 500, weightPpm: 1_500 },
      { loss: 2_000, weightPpm: 900 },
      { loss: 3_000, weightPpm: 450 },
      { loss: 3_000, weightPpm: 150 },
    ];
    let total = 0;
    for (const left of outcomes)
      for (const right of outcomes)
        total +=
          ((left.weightPpm * right.weightPpm) / 1_000_000 / 1_000_000) *
          stopLossPayout(left.loss + right.loss, 500, 5_000);
    return total;
  }

  test('matches an independently enumerated distribution exactly', () => {
    const { expectedLayerLoss: expected } = expectedLayerLoss(input);
    expect(expected).toBeCloseTo(independentExpectation(), 9);
  });

  test('matches a deterministic Monte Carlo script within sampling error', () => {
    let state = 123456789;
    const next = () => {
      state = (1664525 * state + 1013904223) % 4294967296;
      return state / 4294967296;
    };
    const sample = (): number => {
      // Each subject: a hit with p = 3,000 ppm, then a severity band.
      let loss = 0;
      for (const item of exposure) {
        if (next() >= 3_000 / 1_000_000) continue;
        const draw = next();
        if (draw < 0.5) loss += 500;
        else if (draw < 0.8) loss += 2_000;
        else loss += Math.min(item.coverageLimit, 10_000);
      }
      return loss;
    };
    const runs = 200_000;
    let paid = 0;
    for (let index = 0; index < runs; index += 1) paid += stopLossPayout(sample(), 500, 5_000);
    const monteCarlo = paid / runs;
    const { expectedLayerLoss: expected } = expectedLayerLoss(input);
    expect(Math.abs(monteCarlo - expected)).toBeLessThan(Math.max(1, expected * 0.03));
  });

  test('IN3: the layer premium is loaded above the exact expectation', () => {
    const quote = quoteStopLoss(input);
    expect(quote.premium).toBeGreaterThan(quote.expectedLayerLoss);
    expect(() => assertStopLossAudit(quote, terms)).not.toThrow();
    expect(() => assertStopLossAudit({ ...quote, premium: 1 }, terms)).toThrow('IN3');
  });

  test('a layer that cannot be reached prices at zero expected loss and only the fee', () => {
    const quote = quoteStopLoss({
      ...input,
      exposure: [{ subjectId: 'b-1', coverageLimit: 300, replacementValue: 10_000 }],
      attachment: 5_000,
    });
    expect(quote.expectedLayerLoss).toBe(0);
    expect(quote.premium).toBe(terms.fixedFee);
  });
});

describe('claims', () => {
  const policy: InsurancePolicy = {
    policyId: 'policy:q-direct',
    kind: 'direct',
    quoteId: 'q-direct',
    subjectId: 'b-1',
    termStart: 0,
    termEnd: 30 * DAY,
    coverageLimit: 8_000,
    deductible: 100,
    replacementValue: 10_000,
    premium: 58,
  };
  const lossFacts = {
    'loss-1': { lossId: 'loss-1', subjectId: 'b-1', at: DAY, replacementValue: 5_000 },
    'loss-other': { lossId: 'loss-other', subjectId: 'b-2', at: DAY, replacementValue: 5_000 },
    'loss-late': { lossId: 'loss-late', subjectId: 'b-1', at: 31 * DAY, replacementValue: 5_000 },
  };
  const request = {
    version: 'outside-insurance-v1' as const,
    claimId: 'c-1',
    quoteId: 'q-direct',
    claimantId: 'r-owner',
    lossFactIds: ['loss-1'],
    claimedAmount: 6_000,
  };

  test('pays the loss above the deductible, capped by cover and replacement value', () => {
    const decision = decideClaim({ policy, request, lossFacts, at: DAY });
    expect(decision).toEqual({ status: 'paid', amount: 4_900, lossValue: 5_000 });
  });

  test('refuses a claim with no fact, an unknown fact, a wrong subject or an out-of-term loss', () => {
    expect(
      decideClaim({ policy, request: { ...request, lossFactIds: [] }, lossFacts, at: DAY }),
    ).toEqual({ status: 'rejected', reason: 'loss-fact-required' });
    expect(
      decideClaim({
        policy,
        request: { ...request, lossFactIds: ['missing'] },
        lossFacts,
        at: DAY,
      }),
    ).toEqual({ status: 'rejected', reason: 'loss-fact-unknown' });
    expect(
      decideClaim({
        policy,
        request: { ...request, lossFactIds: ['loss-other'] },
        lossFacts,
        at: DAY,
      }),
    ).toEqual({ status: 'rejected', reason: 'subject-mismatch' });
    expect(
      decideClaim({
        policy,
        request: { ...request, lossFactIds: ['loss-late'] },
        lossFacts,
        at: 31 * DAY,
      }),
    ).toEqual({ status: 'rejected', reason: 'outside-term' });
  });

  test('refuses a duplicate claim id', () => {
    expect(
      decideClaim({
        policy,
        request,
        lossFacts,
        at: DAY,
        priorClaims: [{ claimId: 'c-1', amount: 1 }],
      }),
    ).toEqual({ status: 'rejected', reason: 'duplicate-claim' });
  });

  test('a stop-loss layer pays only the part above the attachment', () => {
    const layer: InsurancePolicy = {
      ...policy,
      kind: 'stop-loss',
      policyId: 'policy:q-layer',
      quoteId: 'q-layer',
      subjectId: 'e-mutual',
      attachment: 500,
      limit: 5_000,
      coverageLimit: 5_000,
      deductible: 0,
      replacementValue: 20_000,
    };
    const fact = {
      'loss-a': { lossId: 'loss-a', subjectId: 'e-mutual', at: DAY, replacementValue: 1_200 },
    };
    const layerRequest = {
      ...request,
      quoteId: 'q-layer',
      claimantId: 'e-mutual',
      lossFactIds: ['loss-a'],
      claimedAmount: 1_200,
    };
    expect(decideClaim({ policy: layer, request: layerRequest, lossFacts: fact, at: DAY })).toEqual(
      { status: 'paid', amount: 700, lossValue: 1_200 },
    );
    expect(
      decideClaim({
        policy: layer,
        request: layerRequest,
        lossFacts: fact,
        at: DAY,
        priorAggregateLoss: 400,
      }),
    ).toEqual({ status: 'rejected', reason: 'below-attachment' });
  });
});
