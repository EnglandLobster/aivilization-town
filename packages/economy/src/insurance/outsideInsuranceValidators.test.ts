/** Structural refusals of the outside-insurance terms, stop-loss quotes and claim requests. */
import { describe, expect, test } from 'vitest';
import {
  assertInsuranceClaimRequest,
  assertOutsideInsuranceTerms,
  assertStopLossQuote,
  type InsuranceClaimRequest,
  type OutsideInsuranceTerms,
  type StopLossQuote,
} from './outsideInsurance';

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
const quote: StopLossQuote = {
  version: 'outside-insurance-v1',
  quoteId: 'q',
  cedentId: 'c',
  layer: { attachment: 10, limit: 100 },
  exposure: [{ subjectId: 's', coverageLimit: 50, replacementValue: 80 }],
  expectedLayerLoss: 1,
  premium: 2,
  loadingBps: 100,
  fixedFee: 1,
};
const claim: InsuranceClaimRequest = {
  version: 'outside-insurance-v1',
  claimId: 'c',
  quoteId: 'q',
  claimantId: 'a',
  lossFactIds: ['l'],
  claimedAmount: 1,
};

describe('outside-insurance validators', () => {
  test('valid shapes pass', () => {
    expect(() => assertOutsideInsuranceTerms(terms)).not.toThrow();
    expect(() => assertStopLossQuote(quote)).not.toThrow();
    expect(() => assertInsuranceClaimRequest(claim)).not.toThrow();
  });

  test('every malformed term is refused with its reason', () => {
    const cases: readonly [Partial<Record<keyof OutsideInsuranceTerms, unknown>>, string][] = [
      [{ version: 'x' }, 'version'],
      [{ directLoadingBps: -1 }, 'direct-loading'],
      [{ stopLossLoadingBps: 10_001 }, 'stop-loss-loading'],
      [{ fixedFee: -1 }, 'fee'],
      [{ maxExposureItems: 0 }, 'exposure-cap'],
      [{ defaultDeductible: Number.NaN }, 'deductible'],
      [{ coverageLimitRatioBps: 1.5 }, 'coverage-ratio'],
      [{ auditRules: [] }, 'audit-rules'],
      [{ auditRules: ['IN9'] }, 'audit-rule:IN9'],
    ];
    for (const [change, reason] of cases)
      expect(() => assertOutsideInsuranceTerms({ ...terms, ...change } as never)).toThrow(reason);
    expect(() => assertOutsideInsuranceTerms(null as never)).toThrow('shape');
  });

  test('every malformed stop-loss quote is refused with its reason', () => {
    const item = quote.exposure[0]!;
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ version: 'x' }, 'version'],
      [{ quoteId: '' }, 'identity'],
      [{ layer: { attachment: -1, limit: 1 } }, 'layer'],
      [{ layer: { attachment: 1, limit: 0 } }, 'layer-limit'],
      [{ exposure: [] }, 'exposure'],
      [{ exposure: [{ ...item, subjectId: '' }] }, 'subject'],
      [{ exposure: [item, item] }, 'duplicate:s'],
      [{ exposure: [{ ...item, coverageLimit: -1 }] }, 'item:s'],
      [{ exposure: [{ ...item, coverageLimit: 90 }] }, 'over-replacement:s'],
      [{ premium: -1 }, 'price'],
      [{ loadingBps: 20_000 }, 'loading'],
      [{ fixedFee: -2 }, 'fee'],
    ];
    for (const [change, reason] of cases)
      expect(() => assertStopLossQuote({ ...quote, ...change })).toThrow(reason);
    expect(() => assertStopLossQuote(7 as never)).toThrow('shape');
  });

  test('every malformed claim is refused with its reason', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ version: 'x' }, 'version'],
      [{ claimantId: '' }, 'identity'],
      [{ lossFactIds: [] }, 'loss-facts'],
      [{ lossFactIds: [' x'] }, 'loss-fact-id'],
      [{ claimedAmount: -1 }, 'amount'],
    ];
    for (const [change, reason] of cases)
      expect(() => assertInsuranceClaimRequest({ ...claim, ...change })).toThrow(reason);
    expect(() => assertInsuranceClaimRequest('x' as never)).toThrow('shape');
  });
});
