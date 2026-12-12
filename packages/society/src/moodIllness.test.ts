/**
 * resident-mood-v3 (the architecture's "mood v2"): the person's social situation moves mood and
 * stress by one rule for everyone, a loss weighs twice a gain of the same size, the stress it adds
 * raises the illness risk, and v1 ignores the social inputs entirely (v1 towns are unchanged).
 */
import { describe, expect, test } from 'vitest';
import {
  evaluateResidentMood,
  illnessRiskPercentForInterval,
  RESIDENT_MOOD_POLICY_VERSION,
  RESIDENT_MOOD_V3_POLICY_VERSION,
  type ResidentMoodInputs,
  type ResidentMoodPolicy,
} from './moodIllness';

const policy = (version: string): ResidentMoodPolicy => ({
  version,
  dimensions: ['mood', 'stress'],
  minEfficiency: 0.75,
  maxEfficiency: 1.1,
  illnessEfficiency: 0.6,
  overworkLaborMs: 10 * 3_600_000,
  overworkWindowMs: 24 * 3_600_000,
});
const inputs: ResidentMoodInputs = {
  dietTier: 1,
  residentialTier: 1,
  housed: true,
  restedSeconds: 0,
  leisureActive: false,
  recentLaborMs: 0,
  ill: false,
  elapsedMs: 3_600_000,
};
const calm = {
  debtDueRatio: 0,
  overdue: false,
  householdShortfall: false,
  company: 40,
  recentSetback: false,
} as const;
const target = (version: string, social?: ResidentMoodInputs['social']) =>
  evaluateResidentMood({
    previous: { mood: 50, stress: 50 },
    inputs: social === undefined ? inputs : { ...inputs, social },
    policy: policy(version),
  }).target;

describe('resident-mood-v3', () => {
  test('v1 ignores the social situation; v3 without one equals v1', () => {
    const pressed = { ...calm, debtDueRatio: 1, overdue: true, householdShortfall: true };
    expect(target(RESIDENT_MOOD_POLICY_VERSION, pressed)).toEqual(
      target(RESIDENT_MOOD_POLICY_VERSION),
    );
    expect(target(RESIDENT_MOOD_V3_POLICY_VERSION)).toEqual(target(RESIDENT_MOOD_POLICY_VERSION));
  });

  test('debt, household shortfall, isolation and setbacks lower mood and raise stress', () => {
    const base = target(RESIDENT_MOOD_V3_POLICY_VERSION, calm);
    for (const pressed of [
      { ...calm, debtDueRatio: 0.8 },
      { ...calm, overdue: true },
      { ...calm, householdShortfall: true },
      { ...calm, company: 5 },
      { ...calm, recentSetback: true },
    ]) {
      const next = target(RESIDENT_MOOD_V3_POLICY_VERSION, pressed);
      expect(next.mood).toBeLessThan(base.mood);
      expect(next.stress).toBeGreaterThan(base.stress);
    }
  });

  test('a loss against one’s own reference weighs twice a gain of the same size', () => {
    const base = target(RESIDENT_MOOD_V3_POLICY_VERSION, calm);
    const loss = target(RESIDENT_MOOD_V3_POLICY_VERSION, { ...calm, incomeVsReference: -0.5 });
    const gain = target(RESIDENT_MOOD_V3_POLICY_VERSION, { ...calm, incomeVsReference: 0.5 });
    expect(base.mood - loss.mood).toBeCloseTo(2 * (gain.mood - base.mood), 9);
  });

  test('the stress the situation adds raises the illness risk (the body, not only efficiency)', () => {
    const v3 = policy(RESIDENT_MOOD_V3_POLICY_VERSION);
    const risk = (stress: number) =>
      illnessRiskPercentForInterval({ policy: v3, stress, recentLaborMs: 0, elapsedMs: 3_600_000 });
    const calmStress = target(RESIDENT_MOOD_V3_POLICY_VERSION, calm).stress;
    const pressedStress = target(RESIDENT_MOOD_V3_POLICY_VERSION, {
      ...calm,
      debtDueRatio: 1,
      overdue: true,
      householdShortfall: true,
    }).stress;
    expect(risk(pressedStress)).toBeGreaterThan(risk(calmStress));
  });
});
