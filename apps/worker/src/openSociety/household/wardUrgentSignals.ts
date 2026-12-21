import { guardianOf } from '@aivilization/society';
import { isAgentOnOutwork, TOWN_PARTY } from '@aivilization/world';
import type { InterruptSource } from '../interrupts/interruptTypes';
import { townDayIndex } from '../interrupts/checkpoints';
import type { OpenSocietyState } from '../types';
import { CRITICAL_WARD_SATIETY, wardsWithoutMind } from './wardCare';
import { activeKinIdsOf } from './householdRegistry';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { residentIdentity } from '../residentIdentity';

const WARD_CRITICAL_HEALTH = 50;
const WARD_DYING_HEALTH = 25;
/** A child whose health falls to this without hunger is ill or worn out: only a decision helps. */
const WARD_SICK_HEALTH = 70;

/**
 * Resolve living guardian(s) to wake for a ward in distress without requiring the full town
 * definition: prefer the statutory guardianship record, falling back to living full-capacity adult
 * household kin when no record has been established yet.
 */
function guardiansToAlert(state: OpenSocietyState, wardId: string): string[] {
  const livingAdult = (id: string) =>
    id !== wardId &&
    state.world.agents[id] !== undefined &&
    state.residents[id] !== undefined &&
    state.residents[id].deceased === undefined &&
    legalCapacityOf(state, id) === 'full';

  const ledger = state.lifeCourse;
  const recorded = ledger === undefined ? undefined : guardianOf(ledger.guardianships, wardId);
  if (recorded === TOWN_PARTY) return [];
  const kin =
    state.households === undefined
      ? []
      : [...activeKinIdsOf(state.households, wardId)].filter(livingAdult).sort();
  if (recorded !== undefined && livingAdult(recorded)) {
    if (!isAgentOnOutwork(state.world, recorded)) return [recorded];
    // Prefer an at-home adult kin over waking an out-of-town guardian who cannot act on site.
    const atHomeKin = kin.filter((id) => id !== recorded && !isAgentOnOutwork(state.world, id));
    return atHomeKin.length > 0 ? [atHomeKin[0]!] : [recorded];
  }
  const atHomeKin = kin.filter((id) => !isAgentOnOutwork(state.world, id));
  if (atHomeKin.length > 0) return [atHomeKin[0]!];
  return kin.length > 0 ? [kin[0]!] : [];
}

function whyUnfedText(state: OpenSocietyState, guardianId: string, wardId: string): string {
  const guardian = state.world.agents[guardianId];
  const ward = state.world.agents[wardId];
  if (guardian === undefined || ward === undefined) return '喂不上';
  if (isAgentOnOutwork(state.world, guardianId)) return '你正在外地打工，不在身边喂不上';
  if (
    guardian.locationId === null ||
    ward.locationId === null ||
    guardian.locationId !== ward.locationId ||
    state.world.transitByAgent?.[guardianId] !== undefined
  ) {
    return '你不在孩子身边，日常照料喂不上';
  }
  return '手里和家里既没吃的也没钱买，需要你拿主意（借钱、求助或把孩子托人照看）';
}

/**
 * `childhood-v1` urgent ward-starvation wake source.
 *
 * Uses `type: 'household-care'` (already mapped to emergency category `ward-in-danger` in
 * `interrupt-filter-v1`) with `urgency: 'immediate'`, so a sleeping or waiting guardian is woken
 * immediately before a child starves to death. Escalates across stages (hungry -> starving ->
 * critical health -> dying) once per day per stage, naming the child, their location, satiety, and
 * why automatic feeding could not happen. Only emits in towns with `childhood` enabled.
 */
export const wardCareUrgentSource: InterruptSource = {
  type: 'household-care',
  urgency: 'immediate',
  detect: ({ state, after, at, clock, manifest }) => {
    const current = after ?? state;
    const care = current.childhood?.care;
    if (care === undefined) return [];
    const day = townDayIndex(at, clock.dayLengthMs) ?? 0;
    const out: {
      residentId: string;
      signal: {
        key: string;
        detectedAt: number;
        summary: string;
        sourceIds: readonly string[];
      };
    }[] = [];

    for (const wardId of wardsWithoutMind(current)) {
      const ward = current.world.agents[wardId];
      if (ward === undefined) continue;
      const sat = ward.physiology.satiety;
      const hp = ward.physiology.health;
      const hungry = sat < care.hungryBelowSatiety;
      if (!hungry && hp > WARD_SICK_HEALTH) continue;

      const stage =
        hp <= WARD_DYING_HEALTH
          ? 'ward-dying'
          : hp <= WARD_CRITICAL_HEALTH
            ? 'ward-critical'
            : sat <= CRITICAL_WARD_SATIETY
              ? 'ward-starving'
              : 'ward-hungry';

      const locId = ward.locationId ?? '未知地点';
      const locName =
        ward.locationId !== null
          ? (current.world.locations[ward.locationId]?.name ?? ward.locationId)
          : '未知地点';
      const placeText = locName === locId ? locId : `${locName}（${locId}）`;
      const satRound = Math.round(sat);
      const hpRound = Math.round(hp);
      const wardName =
        (manifest === undefined
          ? undefined
          : residentIdentity(current, manifest, wardId)?.displayName) ??
        current.arrivedResidents?.[wardId]?.displayName ??
        current.world.agents[wardId]?.registration?.displayName ??
        wardId;
      const wardLabel = wardName === wardId ? wardId : `${wardName}（${wardId}）`;

      if (!hungry) {
        // Fed, but ill or worn out: the body layer feeds and puts the child to bed; a doctor (the
        // child must be at the clinic) or a change of care is the guardian's decision.
        for (const guardianId of guardiansToAlert(current, wardId))
          out.push({
            residentId: guardianId,
            signal: {
              key: `ward-sick:${wardId}:day-${day}`,
              detectedAt: at,
              summary: `你照看的孩子 ${wardLabel} 在 ${placeText} 健康只剩 ${hpRound}（饱腹 ${satRound}，精力 ${Math.round(ward.physiology.energy)}）：不是饿的，是病了或累着了，需要你带到镇卫生院看病或另想办法。`,
              sourceIds: [wardId],
            },
          });
        continue;
      }
      for (const guardianId of guardiansToAlert(current, wardId)) {
        const why = whyUnfedText(current, guardianId, wardId);
        // Do not spam mild ward-hungry wakes to a guardian away on outwork who has no one at home.
        if (stage === 'ward-hungry' && isAgentOnOutwork(current.world, guardianId)) continue;
        const summary =
          stage === 'ward-hungry'
            ? `你照看的孩子 ${wardLabel} 在 ${placeText} 饱腹降到 ${satRound}，饿得直哭（${why}）。`
            : `危急：你照看的孩子 ${wardLabel} 在 ${placeText} 饱腹仅 ${satRound}、健康 ${hpRound}，再不喂食会饿死（${why}）。`;
        out.push({
          residentId: guardianId,
          signal: {
            key: `${stage}:${wardId}:day-${day}`,
            detectedAt: at,
            summary,
            sourceIds: [wardId],
          },
        });
      }
    }
    return out;
  },
};
