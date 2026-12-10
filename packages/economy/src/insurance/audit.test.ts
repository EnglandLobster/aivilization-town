import { describe, expect, test } from 'vitest';
import {
  assertInsuranceGate,
  auditDirectCover,
  auditOutsideInsurance,
  auditStopLossCover,
} from './audit';
import { quoteDirectCover, quoteStopLoss } from './pricing';
import type { OutsideInsuranceTerms } from './outsideInsurance';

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
const severity = [
  { band: 'minor', weightPpm: 500_000, damageSharePpm: 50_000 },
  { band: 'moderate', weightPpm: 300_000, damageSharePpm: 200_000 },
  { band: 'severe', weightPpm: 150_000, damageSharePpm: 500_000 },
  { band: 'catastrophic', weightPpm: 50_000, damageSharePpm: 1_000_000 },
];
const direct = quoteDirectCover({
  terms,
  quoteId: 'q-direct',
  subjectId: 'b-1',
  coverageId: 'fire',
  termStart: 0,
  termEnd: 30 * 86_400_000,
  replacementValue: 10_000,
  worstStateRatePpm: 200,
  severity,
});
const state = { reachableRatePpm: [50, 100, 200], termDays: 30, severity };

describe('IN1–IN3 audit', () => {
  test('a correctly priced direct quote passes IN1 and IN2', () => {
    const findings = auditDirectCover(direct, terms, state);
    expect(findings.every((finding) => finding.passed)).toBe(true);
    expect(findings.map((finding) => finding.rule)).toEqual(['IN1', 'IN2']);
  });

  test('an underpriced premium fails IN1', () => {
    const findings = auditDirectCover({ ...direct, premium: direct.premium - 1 }, terms, state);
    expect(findings.find((finding) => finding.rule === 'IN1')).toMatchObject({ passed: false });
  });

  test('cover above the replacement value fails IN2', () => {
    const findings = auditDirectCover({ ...direct, coverageLimit: 11_000 }, terms, state);
    expect(findings.find((finding) => finding.rule === 'IN2')).toMatchObject({ passed: false });
  });

  test('the layer passes IN3 and an underpriced layer fails it', () => {
    const layer = quoteStopLoss({
      terms,
      quoteId: 'q-layer',
      cedentId: 'e-mutual',
      attachment: 500,
      limit: 5_000,
      exposure: [{ subjectId: 'b-1', coverageLimit: 3_000, replacementValue: 10_000 }],
      termDays: 30,
      worstStateRatePpmBySubject: { 'b-1': 200 },
      severity,
    });
    expect(auditStopLossCover(layer, terms).every((finding) => finding.passed)).toBe(true);
    expect(
      auditStopLossCover({ ...layer, premium: 1 }, terms).find((finding) => finding.rule === 'IN3'),
    ).toMatchObject({ passed: false });
    const gate = auditOutsideInsurance({
      direct: { quote: direct, terms, state },
      stopLoss: { quote: layer, terms },
    });
    expect(gate.passed).toBe(true);
    expect(() =>
      assertInsuranceGate({
        direct: { quote: direct, terms, state },
        stopLoss: { quote: layer, terms },
      }),
    ).not.toThrow();
    expect(() =>
      assertInsuranceGate({ direct: { quote: { ...direct, premium: 1 }, terms, state } }),
    ).toThrow('insurance-gate-failed:IN1');
  });
});
