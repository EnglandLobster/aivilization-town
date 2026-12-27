/** A resident's family and the people they see, each with what they are to them and how old. */
import {
  ageText,
  apparentAgeText,
  kinshipWord,
  residentAgeDays,
  type KnownPerson,
  type Lineage,
} from '@aivilization/society';
import { civTownText, livesInTown } from '@aivilization/world';
import type { OpenSocietyState } from '../types';
import { activePartnersOf, kinIdsOf } from './householdRegistry';
import type { HouseholdLineage } from './householdTypes';

const DAY_MS = 86_400_000;

/** What the register keeps of people known from another town. */
export const lineageOfKnown = (
  people: readonly KnownPerson[],
): Readonly<Record<string, HouseholdLineage>> =>
  Object.fromEntries(
    people.flatMap(({ id, gender, parentIds = [], bornAt }) =>
      gender === undefined
        ? []
        : [[id, { gender, parentIds, ...(bornAt === undefined ? {} : { bornAt }) }]],
    ),
  );

export function lineageOf(state: OpenSocietyState): Lineage {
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

function ageDaysNow(state: OpenSocietyState, id: string): number | undefined {
  const { now } = state.world.clock;
  if (state.lifeCourse?.residents[id] !== undefined)
    return residentAgeDays(state.lifeCourse, id, now);
  const bornAt = state.households?.lineage?.[id]?.bornAt;
  return bornAt === undefined ? undefined : Math.floor((now - bornAt) / DAY_MS);
}

/** Parents, children, brothers and sisters: by birth, whatever is registered. */
export function bloodRelativesOf(state: OpenSocietyState, id: string): readonly string[] {
  const { parentsOf } = lineageOf(state);
  const parents = parentsOf(id);
  const others = [
    ...new Set([...Object.keys(state.residents), ...Object.keys(state.households?.lineage ?? {})]),
  ].filter(
    (other) =>
      other !== id && parentsOf(other).some((parent) => parent === id || parents.includes(parent)),
  );
  return [...parents, ...others];
}

/** The family, each once: `妹妹，6 岁`. */
export function familyOf(
  state: OpenSocietyState,
  actorId: string,
): readonly { readonly id: string; readonly relation: string }[] {
  if (state.households === undefined) return [];
  const lineage = lineageOf(state);
  return [
    ...new Set([
      ...activePartnersOf(state.households, actorId),
      ...kinIdsOf(state.households, actorId),
      ...bloodRelativesOf(state, actorId),
    ]),
  ].map((id) => {
    const age = ageDaysNow(state, id);
    const word = kinshipWord(lineage, actorId, id) ?? '亲属';
    const town = livesInTown(state.world, id);
    return {
      id,
      relation: [
        word,
        ...(age === undefined ? [] : [ageText(age)]),
        ...(town === undefined ? [] : [`住在${civTownText(state.world, town)}`]),
      ].join('，'),
    };
  });
}

/** Whoever of the family lives where they live: one kitchen. */
export function kitchenOf(state: OpenSocietyState, actorId: string): readonly string[] {
  const homeOf = (id: string) => state.world.agents[id]?.residenceLocationId ?? undefined;
  const home = homeOf(actorId);
  return home === undefined
    ? []
    : familyOf(state, actorId).flatMap(({ id }) => (homeOf(id) === home ? [id] : []));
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
