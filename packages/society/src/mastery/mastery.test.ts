import { describe, expect, test } from 'vitest';
import type { CraftMasteryTerms, MasteryReading } from '../mastery';
import {
  advanceMasteryTier,
  decayMasteryOneMonth,
  emptyMasteryLedger,
  masteryForLaw,
  masteryKey,
  masteryReadingIsBounded,
  ownMasteryReading,
  practiseMasteryOneMonth,
  settleMasteryMonth,
} from './index';

const terms: CraftMasteryTerms = {
  version: 'craft-mastery-v1',
  maintenanceHoursPerMonth: 40,
  monthlyRetentionBps: 8_500,
  monthlyGainBps: 500,
  floorByTier: { general: 0.4, skilled: 0.55, professional: 0.7 },
};

const reading = (overrides: Partial<MasteryReading> = {}): MasteryReading => ({
  version: 'craft-mastery-v1',
  residentId: 'r-a',
  occupation: '厨师',
  tier: 'general',
  mastery: 0.8,
  floor: 0.4,
  ...overrides,
});

describe('craft mastery monthly law', () => {
  test('a month without practice falls toward the floor but never below it', () => {
    let current = reading();
    for (let month = 0; month < 60; month += 1) {
      current = decayMasteryOneMonth(current, terms);
      expect(current.mastery).toBeGreaterThanOrEqual(current.floor);
      expect(masteryReadingIsBounded(current)).toBe(true);
    }
    expect(current.mastery).toBeCloseTo(0.4, 3);
  });

  test('enough practice keeps and then raises the reading to 1', () => {
    const kept = practiseMasteryOneMonth(reading({ mastery: 0.9 }), terms, 40);
    expect(kept.mastery).toBeCloseTo(0.95, 6);
    const raised = practiseMasteryOneMonth(reading({ mastery: 0.99 }), terms, 80);
    expect(raised.mastery).toBe(1);
  });

  test('a tier advance keeps the reading and clamps it to the new floor, never lowers the tier', () => {
    const advanced = advanceMasteryTier(reading({ mastery: 0.45 }), terms, 'professional', 10);
    expect(advanced.tier).toBe('professional');
    expect(advanced.floor).toBe(0.7);
    expect(advanced.mastery).toBe(0.7);
    expect(advanced.mastery).toBeGreaterThanOrEqual(advanced.floor);
  });

  test('settling a month resets the practice ledger and refreshes the projected decline day', () => {
    const ledger = {
      readings: { [masteryKey('r-a', '厨师')]: reading() },
      practiceHours: { [masteryKey('r-a', '厨师')]: 0 },
    };
    const next = settleMasteryMonth({ ledger, terms, at: 0, nextPeriodAt: 100 });
    const settled = next.readings[masteryKey('r-a', '厨师')]!;
    expect(settled.mastery).toBeCloseTo(0.74, 6);
    expect(settled.projectedNextDeclineAt).toBe(100);
    expect(next.practiceHours).toEqual({});
  });

  test('a resident reads its own value and the day a month without practice would first lower it', () => {
    const ledger = {
      ...emptyMasteryLedger(),
      readings: { [masteryKey('r-a', '厨师')]: reading() },
    };
    const own = ownMasteryReading(ledger, 'r-a', '厨师', 1_000, 30);
    expect(own?.mastery).toBe(0.8);
    expect(own?.projectedNextDeclineAt).toBe(1_000 + 30 * 24 * 60 * 60 * 1_000);
    expect(masteryForLaw(ledger, 'r-a', '厨师')).toBe(0.8);
    expect(masteryForLaw(ledger, 'r-z', '厨师')).toBe(1);
  });
});
