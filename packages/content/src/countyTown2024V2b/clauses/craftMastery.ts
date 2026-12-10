import type { W2bTerms } from '@aivilization/world';

/**
 * `craft-mastery-v1` for `county-town-2024-v2b`: forty maintained hours keep a reading, an idle
 * month retains 85% of the amount above the tier floor, and surplus practice gains 5% a month.
 */
export const CRAFT_MASTERY_CLAUSE: NonNullable<W2bTerms['craftMastery']> = {
  version: 'craft-mastery-v1',
  maintenanceHoursPerMonth: 40,
  monthlyRetentionBps: 8_500,
  monthlyGainBps: 500,
  floorByTier: { general: 0.4, skilled: 0.55, professional: 0.7 },
};
