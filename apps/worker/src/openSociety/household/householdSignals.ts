import type { InterruptSource } from '../interrupts/interruptTypes';

/**
 * Stage 2 care signal (`household-registry-v1`), exported for Wave 2 to append to the interrupt
 * source V2 array. It is only a source: the existing hook owns deduplication, pacing, persistence
 * and delivery. The signal says one fact only — a registered family member is ill or in physical
 * distress and may need care — never a diagnosis, a value or private content.
 *
 * Wave 1 does not edit `interrupts/sources.ts`.
 *
 * Evidence level: `脚本`.
 */

/** A family member is signalled when any of these physical facts falls to the threshold. */
export const HOUSEHOLD_CARE_HEALTH_THRESHOLD = 50;
export const HOUSEHOLD_CARE_ENERGY_THRESHOLD = 15;
export const HOUSEHOLD_CARE_SATIETY_THRESHOLD = 15;

type Physical = { readonly energy: number; readonly satiety: number; readonly health: number };

function needsCare(body: Physical | undefined): boolean {
  return (
    body !== undefined &&
    (body.health <= HOUSEHOLD_CARE_HEALTH_THRESHOLD ||
      body.energy <= HOUSEHOLD_CARE_ENERGY_THRESHOLD ||
      body.satiety <= HOUSEHOLD_CARE_SATIETY_THRESHOLD)
  );
}

export const householdCareInterruptSource: InterruptSource = {
  type: 'household-care',
  urgency: 'next-checkpoint',
  detect: ({ state, after, at }) => {
    if (!state.household) return [];
    const households = after?.households ?? state.households;
    if (!households) return [];
    const world = after?.world ?? state.world;
    const signals: {
      residentId: string;
      signal: {
        key: string;
        detectedAt: number;
        summary: string;
        sourceIds: readonly string[];
      };
    }[] = [];
    const seen = new Set<string>();
    const add = (caregiverId: string, patientId: string, householdId: string) => {
      const key = `care:${householdId}:${patientId}`;
      const dedupe = `${caregiverId}|${key}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      signals.push({
        residentId: caregiverId,
        signal: {
          key,
          detectedAt: at,
          // Only the fact: no condition name, health value or private record.
          summary: 'A registered family member is ill or in physical distress and may need care.',
          sourceIds: [householdId, patientId],
        },
      });
    };
    const identity = (id: string) => world.agents[id];
    for (const household of [
      ...Object.values(households.partnerships),
      ...Object.values(households.kin),
    ]) {
      if (household.status !== 'active') continue;
      for (const patientId of household.memberIds) {
        // resident-mood-v1: an active illness is a body fact of the registered member; the signal
        // still says only that a family member may need care, never a diagnosis, a value or a
        // private record. Without mood the physical thresholds alone apply.
        const ill = world.moodByAgent?.[patientId]?.illness !== undefined;
        if (!ill && !needsCare(identity(patientId)?.physiology)) continue;
        for (const caregiverId of household.memberIds) {
          if (caregiverId === patientId || identity(caregiverId) === undefined) continue;
          add(caregiverId, patientId, household.id);
        }
      }
    }
    // A relationship list is already de-duplicated by its own store; the loop only repeats a
    // patient with several caregivers, and each caregiver must hear the one fact once.
    return signals.filter((_, index, all) => {
      const key = `${all[index]!.residentId}|${all[index]!.signal.key}`;
      return all.findIndex((x) => `${x.residentId}|${x.signal.key}` === key) === index;
    });
  },
};
