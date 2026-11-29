import { expect, test } from 'vitest';
import { advanceElapsedPhysiology } from './elapsedPhysiology';
import {
  assertResidentVitalityPolicy,
  projectResidentVitality,
  RESIDENT_VITALITY_POLICY,
  residentBodyCapable,
  residentBodyDead,
  residentDeathCause,
} from './residentVitality';

const HOUR = 3_600_000;
const decay = { energyPerHour: 1, satietyPerHour: 2 };
const deprivation = {
  energyThreshold: 20,
  healthDecayPerSecond: 2 / 3600,
  minHealth: 0,
  hungerHealthDecayPerSecond: 2 / 3600,
};

test('hunger costs health only for the time satiety is 0, the same however time is split', () => {
  const start = { energy: 100, satiety: 10, health: 100 };
  // 5 h to empty satiety, then 3 h hungry.
  const once = advanceElapsedPhysiology({
    previous: start,
    elapsedMs: 8 * HOUR,
    decay,
    deprivation,
  });
  expect(once.next).toEqual({ energy: 92, satiety: 0, health: 94 });
  let split = start;
  for (let i = 0; i < 16; i++)
    split = advanceElapsedPhysiology({
      previous: split,
      elapsedMs: HOUR / 2,
      decay,
      deprivation,
    }).next;
  expect(split.health).toBeCloseTo(94, 12);
  // Without the hunger rate (the policy off) satiety 0 costs nothing.
  const { hungerHealthDecayPerSecond, ...floored } = { ...deprivation, minHealth: 10 };
  void hungerHealthDecayPerSecond;
  expect(
    advanceElapsedPhysiology({ previous: start, elapsedMs: 8 * HOUR, decay, deprivation: floored })
      .next.health,
  ).toBe(100);
  // Without a floor health reaches 0 and stays there.
  expect(
    advanceElapsedPhysiology({
      previous: { energy: 10, satiety: 0, health: 3 },
      elapsedMs: 2 * HOUR,
      decay,
      deprivation,
    }).next.health,
  ).toBe(0);
});

test('the work threshold, death and its cause', () => {
  assertResidentVitalityPolicy(RESIDENT_VITALITY_POLICY);
  expect(() =>
    assertResidentVitalityPolicy({ ...RESIDENT_VITALITY_POLICY, hungerHealthPerHour: 0 }),
  ).toThrow('invalid-resident-vitality-policy');
  expect(residentBodyCapable(20, RESIDENT_VITALITY_POLICY)).toBe(true);
  expect(residentBodyCapable(19.9, RESIDENT_VITALITY_POLICY)).toBe(false);
  // Without the policy only a body with no health is unable, as before.
  expect(residentBodyCapable(0.1)).toBe(true);
  expect(residentBodyCapable(0)).toBe(false);
  expect(residentBodyDead(0)).toBe(true);
  expect(residentBodyDead(1e-12)).toBe(true);
  expect(residentBodyDead(1e-6)).toBe(false);
  expect(residentDeathCause({ energy: 5, satiety: 0, health: 0 }, 20)).toBe('starvation');
  expect(residentDeathCause({ energy: 5, satiety: 3, health: 0 }, 20)).toBe('exhaustion');
  expect(residentDeathCause({ energy: 50, satiety: 3, health: 0 }, 20)).toBe('illness');
});

test('the projection states the current rates and when health reaches 0', () => {
  const rates = {
    satietyPerHour: -2,
    energyPerHour: -1,
    exhaustionEnergyThreshold: 20,
    exhaustionHealthPerHour: 2,
    hungerHealthPerHour: 2,
  };
  expect(projectResidentVitality({ energy: 100, satiety: 100, health: 100 }, 0, rates)).toEqual({
    healthLossPerHour: 0,
    satietyZeroAt: 50 * HOUR,
    exhaustionAt: 80 * HOUR,
  });
  expect(projectResidentVitality({ energy: 10, satiety: 0, health: 40 }, HOUR, rates)).toEqual({
    healthLossPerHour: 4,
    healthZeroAt: 11 * HOUR,
  });
  // Sleeping: energy rising, no exhaustion ahead.
  expect(
    projectResidentVitality({ energy: 50, satiety: 0, health: 10 }, 0, {
      ...rates,
      energyPerHour: 11,
    }),
  ).toEqual({ healthLossPerHour: 2, healthZeroAt: 5 * HOUR });
});
