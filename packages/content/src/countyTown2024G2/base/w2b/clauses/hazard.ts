/**
 * `hazard-physics-v1` clause for `county-town-2024-v2b` (Track R1).
 *
 * Real frequencies anchor the county's fire risk: a dry-goods shop with a stove and no fire
 * protection sits at a few micro-units per day, and the yearly rate stays in the 0.1–0.3 % band the
 * county monitoring reports. The work-injury law is anchored on a workshop floor: a tired worker on
 * aging equipment is the worst reachable state, a rested master with good tools the best. The
 * rates are capped, never scaled by a script's length; a short run uses a declared shock.
 */
import type { W2bTerms } from '@aivilization/world';
import { deepFreeze } from '../../../../deepFreeze';

export const COUNTY_V2B_HAZARD = deepFreeze({
  version: 'hazard-physics-v1',
  fire: {
    version: 'hazard-physics-v1',
    kind: 'fire',
    baseRatePpm: 6,
    minRatePpm: 1,
    maxRatePpm: 120,
    conditionWeightPpm: 30,
    exposureWeightPpm: 20,
    protectionWeightPpm: 15,
    severity: [
      { band: 'minor', weightPpm: 600_000 },
      { band: 'moderate', weightPpm: 300_000 },
      { band: 'severe', weightPpm: 90_000 },
      { band: 'catastrophic', weightPpm: 10_000 },
    ],
  },
  workInjury: {
    version: 'hazard-physics-v1',
    kind: 'work-injury',
    baseRatePpm: 40,
    minRatePpm: 5,
    maxRatePpm: 500,
    conditionWeightPpm: 200,
    exposureWeightPpm: 300,
    protectionWeightPpm: 150,
    severity: [
      { band: 'minor', weightPpm: 800_000 },
      { band: 'moderate', weightPpm: 160_000 },
      { band: 'severe', weightPpm: 38_000 },
      { band: 'catastrophic', weightPpm: 2_000 },
    ],
  },
  externalShocks: [],
} satisfies NonNullable<W2bTerms['hazard']>);
export const HAZARD_PHYSICS_CLAUSE = { feature: 'hazard-physics-v1' } as const;
