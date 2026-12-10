import { describe, expect, test } from 'vitest';
import {
  applyInjuryToHealth,
  assertInjuryTerms,
  DEFAULT_INJURY_TERMS,
  injuryConsequence,
} from './injury';

describe('injury consequence', () => {
  test('is bounded and monotone in severity', () => {
    const minor = injuryConsequence('minor');
    const moderate = injuryConsequence('moderate');
    const severe = injuryConsequence('severe');
    const catastrophic = injuryConsequence('catastrophic');
    expect(minor.healthLost).toBeLessThan(moderate.healthLost);
    expect(moderate.healthLost).toBeLessThan(severe.healthLost);
    expect(severe.healthLost).toBeLessThanOrEqual(catastrophic.healthLost);
    for (const reading of [minor, moderate, severe, catastrophic]) {
      expect(reading.healthLost).toBeGreaterThanOrEqual(0);
      expect(reading.healthLost).toBeLessThanOrEqual(1);
      expect(reading.incapacityDays).toBeGreaterThanOrEqual(0);
    }
  });

  test('never heals and never goes below zero', () => {
    const consequence = injuryConsequence('moderate');
    expect(applyInjuryToHealth(100, consequence)).toBeCloseTo(80, 6);
    expect(applyInjuryToHealth(0.1, consequence)).toBe(0);
  });

  test('accepts a definition override and rejects a broken table', () => {
    const terms = {
      ...DEFAULT_INJURY_TERMS,
      rules: { ...DEFAULT_INJURY_TERMS.rules, minor: { healthLost: 0.01, incapacityDays: 0 } },
    };
    expect(() => assertInjuryTerms(terms)).not.toThrow();
    expect(injuryConsequence('minor', terms).healthLost).toBe(0.01);
    expect(() =>
      assertInjuryTerms({
        ...DEFAULT_INJURY_TERMS,
        rules: {
          ...DEFAULT_INJURY_TERMS.rules,
          minor: { healthLost: 2, incapacityDays: 0 },
        },
      }),
    ).toThrow('health');
  });
});
