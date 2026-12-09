/**
 * Deterministic age mortality under `life-course-v2` (Track P).
 *
 * The law is a hazard rate; the draw is derived by this worker adapter from `sim-core` with stable
 * seed material (`seed + resident + simulated day`), then handed to the pure domain function. The
 * sweep only reports who is *due*; the actual death stays the existing `resident-vitality-v1`
 * path (the body's health reaches zero and `prepareResidentDeath`/estate settlement run). This is
 * why a replay of the same seed reports the same names and the same day.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import {
  mortalityDrawKills,
  mortalityHazardPerDay,
  residentAgeDays,
  type AgingPolicy,
  type LifeCourseState,
} from '@aivilization/society';
import type { WorldProjection } from '@aivilization/world';

export type MortalitySweepEntry = {
  readonly residentId: string;
  readonly ageDays: number;
  readonly hazardPerDay: number;
  readonly roll: number;
  readonly due: boolean;
};

/**
 * One day's sweep. `dayIndex` is the integer simulated day, so a replayed day re-derives the same
 * draw; a resident who entered later has a different seed material and therefore an independent
 * draw.
 */
export function mortalitySweep(input: {
  readonly state: LifeCourseState;
  readonly world: WorldProjection;
  readonly now: number;
  readonly seedMaterial: string;
}): readonly MortalitySweepEntry[] {
  const dayIndex = Math.floor(input.now / input.state.aging.dayLengthMs);
  const policy: AgingPolicy = input.state.aging;
  return Object.keys(input.state.residents)
    .filter((residentId) => input.world.agents[residentId] !== undefined)
    .sort()
    .map((residentId) => {
      const ageDays = residentAgeDays(input.state, residentId, input.now);
      const hazardPerDay = mortalityHazardPerDay(ageDays, policy);
      const roll = createSeededRandom(
        ['life-course-mortality', input.seedMaterial, residentId, String(dayIndex)].join(':'),
      ).nextFloat();
      return {
        residentId,
        ageDays,
        hazardPerDay,
        roll,
        due: mortalityDrawKills(roll, hazardPerDay),
      };
    });
}
