import { isAgentOnOutwork } from '@aivilization/world';
import type { InterruptSource } from '../interrupts/interruptTypes';
import { residentIdentity } from '../residentIdentity';

/**
 * Stage 2 care signal (`household-registry-v1`), exported for Wave 2 to append to the interrupt
 * source V2 array. It is only a source: the existing hook owns deduplication, pacing, persistence
 * and delivery.
 *
 * Wave 6 (Item 148) first-principles calibration:
 * - Only real physical distress or illness with impaired health wakes relatives (mere sleepiness
 *   `energy <= 15` or a mild illness at `health > 75` never triggers midnight household alarms).
 * - Caregivers currently away on outwork cannot provide on-site care, so they are skipped.
 * - Summaries name the exact family member (name + ID) and concrete condition so residents never
 *   wake up guessing who is unwell.
 *
 * Evidence level: `脚本`.
 */

/** A family member is signalled when a real care condition below holds. */
export const HOUSEHOLD_CARE_HEALTH_THRESHOLD = 50;
export const HOUSEHOLD_CARE_ILLNESS_HEALTH_THRESHOLD = 75;
export const HOUSEHOLD_CARE_ENERGY_THRESHOLD = 5;
export const HOUSEHOLD_CARE_ENERGY_HEALTH_THRESHOLD = 60;
export const HOUSEHOLD_CARE_SATIETY_THRESHOLD = 15;

type Physical = { readonly energy: number; readonly satiety: number; readonly health: number };

/** Concrete reasons a registered household member genuinely needs family care; empty = no alert. */
export function householdCareReasons(body: Physical | undefined, hasIllness: boolean): string[] {
  if (body === undefined) return hasIllness ? ['正在生病'] : [];
  const reasons: string[] = [];
  if (hasIllness && body.health <= HOUSEHOLD_CARE_ILLNESS_HEALTH_THRESHOLD) {
    reasons.push(`正在生病（健康 ${Math.round(body.health)}）`);
  } else if (body.health <= HOUSEHOLD_CARE_HEALTH_THRESHOLD) {
    reasons.push(`健康偏低（${Math.round(body.health)}）`);
  }
  if (body.satiety <= HOUSEHOLD_CARE_SATIETY_THRESHOLD) {
    reasons.push(`饱腹偏低（${Math.round(body.satiety)}）`);
  }
  if (
    body.energy <= HOUSEHOLD_CARE_ENERGY_THRESHOLD &&
    body.health <= HOUSEHOLD_CARE_ENERGY_HEALTH_THRESHOLD
  ) {
    reasons.push(`严重透支（精力 ${Math.round(body.energy)}，健康 ${Math.round(body.health)}）`);
  }
  return reasons;
}

/** A private, opaque episode token: no illness ID, condition or timestamp is exposed in the key. */
function careEpisodeToken(householdId: string, patientId: string, sequence: number) {
  const input = `${householdId}|${patientId}|${sequence}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export const householdCareInterruptSource: InterruptSource = {
  type: 'household-care',
  urgency: 'next-checkpoint',
  detect: ({ state, after, at, manifest }) => {
    if (!state.household) return [];
    const current = after ?? state;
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
    const add = (
      caregiverId: string,
      patientId: string,
      householdId: string,
      reasons: readonly string[],
    ) => {
      // The opaque sequence is advanced by the reducer on the healthy→distress/illness transition
      // and cleared on full recovery. It never contains the trigger, a timestamp or an illness ID.
      const previous = households.careEpisodes?.[patientId];
      const sequence = previous?.active ? previous.sequence : (previous?.sequence ?? 0) + 1;
      const key = `care:${householdId}:${patientId}:${careEpisodeToken(householdId, patientId, sequence)}`;
      const dedupe = `${caregiverId}|${key}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      const patientName =
        (manifest === undefined
          ? undefined
          : residentIdentity(current, manifest, patientId)?.displayName) ??
        current.arrivedResidents?.[patientId]?.displayName ??
        world.agents[patientId]?.registration?.displayName ??
        patientId;
      const patientLabel = patientName === patientId ? patientId : `${patientName}（${patientId}）`;
      signals.push({
        residentId: caregiverId,
        signal: {
          key,
          detectedAt: at,
          summary: `家人照料：${patientLabel}${reasons.join('、')}`,
          sourceIds: [householdId, patientId],
        },
      });
    };
    const identity = (id: string) => world.agents[id];
    for (const household of [
      ...Object.values(households.partnerships),
      ...Object.values(households.kin),
    ]) {
      if ('status' in household && household.status !== 'active') continue;
      for (const patientId of household.memberIds) {
        const illness = world.moodByAgent?.[patientId]?.illness;
        const reasons = householdCareReasons(
          identity(patientId)?.physiology,
          illness !== undefined,
        );
        if (reasons.length === 0) continue;
        for (const caregiverId of household.memberIds) {
          if (caregiverId === patientId || identity(caregiverId) === undefined) continue;
          // Migrant workers away on outwork cannot provide on-site care.
          if (isAgentOnOutwork(world, caregiverId)) continue;
          add(caregiverId, patientId, household.id, reasons);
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
