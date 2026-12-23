/** A resident's family and the people they see, each with what they are to them and how old. */
import {
  ageText,
  apparentAgeText,
  kinshipWord,
  residentAgeDays,
  type Lineage,
} from '@aivilization/society';
import type { OpenSocietyState } from '../types';
import { activeKinIdsOf, activePartnersOf } from './householdRegistry';

function lineageOf(state: OpenSocietyState): Lineage {
  const recorded = state.households?.lineage ?? {};
  const births = new Map(
    Object.values(state.lifeCourse?.births ?? {}).map((birth) => [
      birth.residentId,
      birth.partnerIds,
    ]),
  );
  return {
    parentsOf: (id) => births.get(id) ?? recorded[id]?.parentIds ?? [],
    partnersOf: (id) =>
      state.households === undefined ? [] : activePartnersOf(state.households, id),
    genderOf: (id) => recorded[id]?.gender,
    ageDaysOf: (id) => ageDaysNow(state, id),
  };
}

const ageDaysNow = (state: OpenSocietyState, id: string): number | undefined =>
  state.lifeCourse?.residents[id] === undefined
    ? undefined
    : residentAgeDays(state.lifeCourse, id, state.world.clock.now);

/** Registered family, each once: `妹妹，6 岁`. */
export function familyOf(
  state: OpenSocietyState,
  actorId: string,
): readonly { readonly id: string; readonly relation: string }[] {
  if (state.households === undefined) return [];
  const lineage = lineageOf(state);
  return [
    ...new Set([
      ...activePartnersOf(state.households, actorId),
      ...activeKinIdsOf(state.households, actorId),
    ]),
  ].map((id) => {
    const age = ageDaysNow(state, id);
    const word = kinshipWord(lineage, actorId, id) ?? '亲属';
    return { id, relation: age === undefined ? word : `${word}，${ageText(age)}` };
  });
}

/** What the viewer sees of each of `ids`: family by relation and age, others by about how old. */
export function seenAs(
  state: OpenSocietyState,
  viewerId: string,
): (id: string) => string | undefined {
  const family = new Map(familyOf(state, viewerId).map((one) => [one.id, one.relation]));
  return (id) => {
    const relation = family.get(id);
    if (relation !== undefined) return relation;
    const age = ageDaysNow(state, id);
    return age === undefined ? undefined : apparentAgeText(age);
  };
}
