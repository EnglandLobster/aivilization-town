import { describe, expect, test } from 'vitest';
import {
  RESIDENT_MOOD_POLICY_VERSION,
  RESIDENT_MOOD_V1_TERMS,
  dietTierFromSatietyPerUnit,
  effectiveDietTier,
  evaluateIllnessOnset,
  evaluateResidentMood,
  illnessHealthDecay,
  illnessRecoverAt,
  illnessRiskPercentForInterval,
  initialResidentMoodState,
  moodSignalCrossings,
  residentMoodEfficiency,
  type ResidentMoodInputs,
  type ResidentMoodPolicy,
} from './moodIllness';

const policy: ResidentMoodPolicy = {
  version: RESIDENT_MOOD_POLICY_VERSION,
  dimensions: ['mood', 'stress'],
  minEfficiency: 0.75,
  maxEfficiency: 1.1,
  illnessEfficiency: 0.6,
  overworkLaborMs: 10 * 3_600_000,
  overworkWindowMs: 24 * 3_600_000,
};

const inputs = (overrides: Partial<ResidentMoodInputs> = {}): ResidentMoodInputs => ({
  dietTier: 1,
  residentialTier: 1,
  housed: true,
  restedSeconds: 0,
  leisureActive: false,
  recentLaborMs: 0,
  ill: false,
  elapsedMs: 3_600_000,
  ...overrides,
});

const settled = (previous = initialResidentMoodState(policy), overrides = {}) =>
  evaluateResidentMood({ previous, inputs: inputs(overrides), policy });

describe('resident-mood-v1: two dimensions, not one happiness score', () => {
  test('diet, housing and rest move mood up and stress down; an unhoused resident is worse off', () => {
    const poor = settled(undefined, {
      dietTier: 0,
      residentialTier: 1,
      housed: false,
      restedSeconds: 0,
    });
    const rich = settled(undefined, {
      dietTier: 3,
      residentialTier: 4,
      housed: true,
      restedSeconds: 6 * 3600,
    });
    expect(rich.target.mood).toBeGreaterThan(poor.target.mood);
    expect(rich.target.stress).toBeLessThan(poor.target.stress);

    const betterDiet = settled(undefined, { dietTier: 3 });
    const rawDiet = settled(undefined, { dietTier: 0 });
    expect(betterDiet.target.mood).toBeGreaterThan(rawDiet.target.mood);
    expect(betterDiet.target.stress).toBeLessThan(rawDiet.target.stress);

    const rested = settled(undefined, { restedSeconds: 4 * 3600 });
    const unrested = settled(undefined, { restedSeconds: 0 });
    expect(rested.target.mood).toBeGreaterThan(unrested.target.mood);
    expect(rested.target.stress).toBeLessThan(unrested.target.stress);
  });

  test('overwork and illness depress mood and raise stress; convergence is bounded per hour', () => {
    const overworked = settled(undefined, { recentLaborMs: 14 * 3_600_000, ill: true });
    const neutral = settled();
    expect(overworked.target.mood).toBeLessThan(neutral.target.mood);
    expect(overworked.target.stress).toBeGreaterThan(neutral.target.stress);
    // At most one hour of convergence toward a far target.
    expect(
      Math.abs(overworked.next.mood - initialResidentMoodState(policy).mood),
    ).toBeLessThanOrEqual(RESIDENT_MOOD_V1_TERMS.convergencePerHour.mood + 1e-9);
    // Mood and stress remain separate values.
    expect(Object.keys(overworked.next).sort()).toEqual(['mood', 'stress']);
  });

  test('a settled agent reaches a fixed point and stops moving', () => {
    let value = initialResidentMoodState(policy);
    for (let index = 0; index < 48; index += 1) value = settled(value).next;
    const again = settled(value).next;
    expect(again).toEqual(value);
  });
});

describe('resident-mood-v1: efficiency', () => {
  test('neutral mood is 1.0; the window clamps; illness scales the clamped value by 0.6', () => {
    const neutral = residentMoodEfficiency({
      policy,
      mood: { mood: 50, stress: 50 },
      ill: false,
    });
    expect(neutral.multiplier).toBeCloseTo(1, 10);
    const best = residentMoodEfficiency({
      policy,
      mood: { mood: 100, stress: 0 },
      ill: false,
    });
    expect(best.multiplier).toBe(1.1);
    const worst = residentMoodEfficiency({
      policy,
      mood: { mood: 0, stress: 100 },
      ill: false,
    });
    expect(worst.multiplier).toBe(0.75);
    const ill = residentMoodEfficiency({
      policy,
      mood: { mood: 100, stress: 0 },
      ill: true,
    });
    expect(ill.multiplier).toBeCloseTo(1.1 * 0.6, 10);
    expect(ill.raw).toBe(best.raw);
  });
});

describe('resident-mood-v1: deterministic illness risk', () => {
  test('overwork and stress raise the per-hour risk; the roll is a pure comparison', () => {
    const base = illnessRiskPercentForInterval({
      policy,
      stress: 30,
      recentLaborMs: 0,
      elapsedMs: 3_600_000,
    });
    const stressed = illnessRiskPercentForInterval({
      policy,
      stress: 95,
      recentLaborMs: 0,
      elapsedMs: 3_600_000,
    });
    const overworked = illnessRiskPercentForInterval({
      policy,
      stress: 30,
      recentLaborMs: 20 * 3_600_000,
      elapsedMs: 3_600_000,
    });
    expect(stressed).toBeGreaterThan(base);
    expect(overworked).toBeGreaterThan(base);
    expect(
      illnessRiskPercentForInterval({
        policy,
        stress: 95,
        recentLaborMs: 20 * 3_600_000,
        elapsedMs: 3_600_000,
      }),
    ).toBeLessThanOrEqual(RESIDENT_MOOD_V1_TERMS.risk.maxPercentPerHour);
    // Half an hour carries half the hourly risk.
    expect(
      illnessRiskPercentForInterval({
        policy,
        stress: 30,
        recentLaborMs: 0,
        elapsedMs: 1_800_000,
      }),
    ).toBeCloseTo(base / 2, 10);

    expect(evaluateIllnessOnset({ probabilityPercent: 25, roll: 0.2 })).toBe(true);
    expect(evaluateIllnessOnset({ probabilityPercent: 25, roll: 0.3 })).toBe(false);
    expect(evaluateIllnessOnset({ probabilityPercent: 0, roll: 0 })).toBe(false);
    expect(evaluateIllnessOnset({ probabilityPercent: 100, roll: 0.999 })).toBe(true);
  });

  test('a recorded illness decays health at its own rate and recovers at a fixed instant', () => {
    expect(
      illnessHealthDecay({ healthDecayPerSecond: 0.6 / 3600, elapsedMs: 3_600_000 }),
    ).toBeCloseTo(0.6, 10);
    expect(illnessRecoverAt({ startedAt: 1_000, policy })).toBe(
      1_000 + RESIDENT_MOOD_V1_TERMS.illnessEffect.recoveryHours * 3_600_000,
    );
  });
});

describe('resident-mood-v1: diet facts and owner-only signals', () => {
  test('meal satiety maps to a diet tier and goes stale after the freshness window', () => {
    expect(dietTierFromSatietyPerUnit(0)).toBe(0);
    expect(dietTierFromSatietyPerUnit(25)).toBe(1);
    expect(dietTierFromSatietyPerUnit(50)).toBe(2);
    expect(dietTierFromSatietyPerUnit(75)).toBe(3);
    expect(dietTierFromSatietyPerUnit(500)).toBe(3);
    const meal = { at: 0, dietTier: 2 };
    expect(effectiveDietTier({ meal, at: 3_600_000, policy })).toBe(2);
    expect(
      effectiveDietTier({
        meal,
        at: RESIDENT_MOOD_V1_TERMS.mealFreshnessMs + 1,
        policy,
      }),
    ).toBe(0);
  });

  test('only downward mood and upward stress crossings count', () => {
    expect(
      moodSignalCrossings({ mood: 30, stress: 50 }, { mood: 20, stress: 80 }).map(
        (crossing) => crossing.dimension,
      ),
    ).toEqual(['mood', 'stress']);
    expect(moodSignalCrossings({ mood: 20, stress: 80 }, { mood: 19, stress: 81 })).toEqual([]);
  });
});
