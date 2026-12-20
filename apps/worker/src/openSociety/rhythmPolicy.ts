import {
  assertResidentRhythmPolicy,
  assertResidentVitalityPolicy,
  type ResidentRhythmPolicy,
  type ResidentVitalityPolicy,
} from '@aivilization/society';
import type { WorldCommandPolicies } from '@aivilization/world';
/** Explicit experiment adapter; canonical defaults and historical manifests keep their own rates. */
export function applyResidentRhythm(
  base: WorldCommandPolicies,
  rhythm?: ResidentRhythmPolicy,
): WorldCommandPolicies {
  if (!rhythm) return base;
  assertResidentRhythmPolicy(rhythm);
  return {
    ...base,
    laborPay: { version: 'labor-proportional-pay-v1', referenceSeconds: rhythm.wagePeriodSeconds },
    laborCost: {
      energyCostPerHour: rhythm.laborEnergyPerHour,
      satietyCostPerHour: rhythm.laborSatietyPerHour,
    },
    maxSatiety: rhythm.physiologyMaximum,
    residentialPhysiologyCaps: {
      caps: (base.residentialPhysiologyCaps?.caps ?? []).map((c) => ({
        ...c,
        maxEnergy: rhythm.physiologyMaximum,
        maxSatiety: rhythm.physiologyMaximum,
        maxHealth: rhythm.physiologyMaximum,
      })),
    },
    sleep: {
      energyRecoveryPerSecond: rhythm.sleepRecoveryPerSecond,
      maxEnergy: rhythm.physiologyMaximum,
      // The rhythm sets base rates only; per-tier recovery bonuses stay the town's.
      ...(base.sleep?.sleepRecoveryMultipliers === undefined
        ? {}
        : { sleepRecoveryMultipliers: base.sleep.sleepRecoveryMultipliers }),
    },
    seeDoctor: {
      healthRecoveryPerSecond: rhythm.healthRecoveryPerSecond,
      maxHealth: rhythm.physiologyMaximum,
      treatmentCost: { currencyCostPerSecond: rhythm.treatmentCurrencyPerSecond },
      // The rhythm sets rates only; where care is given and whom it pays stays the town's.
      ...(base.seeDoctor?.clinic === undefined ? {} : { clinic: base.seeDoctor.clinic }),
    },
    sleepDeprivation: {
      energyThreshold: 20,
      healthDecayPerSecond: rhythm.sleepDeprivationHealthPerSecond,
      minHealth: 10,
    },
    calendar: {
      policyVersion: rhythm.version,
      dayLengthMs: rhythm.dayLengthMs,
      phases: [
        { phase: 'night', startFraction: 0 },
        { phase: 'morning', startFraction: 0.25 },
        { phase: 'afternoon', startFraction: 0.5 },
        { phase: 'evening', startFraction: 0.75 },
      ],
      physiologicalDecay: {
        energyPerHour: rhythm.passiveEnergyPerHour,
        satietyPerHour: rhythm.passiveSatietyPerHour,
      },
    },
  };
}
/**
 * resident-vitality-v1 (`world.residentVitality`): hunger harms, exhaustion and illness lose their
 * floor, work needs the policy's minimum health, and the free-food safety net is off. Absent, the
 * policies are unchanged.
 */
export function applyResidentVitality(
  base: WorldCommandPolicies,
  vitality?: ResidentVitalityPolicy,
): WorldCommandPolicies {
  if (!vitality) return base;
  assertResidentVitalityPolicy(vitality);
  if (!base.sleepDeprivation || !base.stochasticIllness)
    throw Error('resident-vitality-requires-body-harm-policies');
  const { physiologicalSafetyNet, ...policies } = base;
  void physiologicalSafetyNet;
  return {
    ...policies,
    criticalThresholds: { ...base.criticalThresholds, health: vitality.workMinimumHealth },
    sleepDeprivation: {
      ...base.sleepDeprivation,
      minHealth: 0,
      hungerHealthDecayPerSecond: vitality.hungerHealthPerHour / 3600,
    },
    stochasticIllness: { ...base.stochasticIllness, minHealth: 0 },
  };
}
