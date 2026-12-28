/**
 * Somebody died: the body, their estate, what else ends with them (`gone.ts`) and the children in
 * their care, in one set of effects. The same for whoever dies here and for whoever this town hears
 * of from another, so nothing they had anywhere is left without an owner. The estate is settled in
 * the town they lived in. Where they were only out for a while, that town pays what they owed there
 * and sends the rest of their money home; where they were only known, what they had there goes to
 * the heirs their own town names.
 */
import { firmReservesOnExit } from './enterprise/firmDues';
import type { ResidentDeathCause } from '@aivilization/society';
import {
  applyWorldEvent,
  heirsOfTitles,
  isAtHomeHere,
  prepareResidentDeath,
  prepareResidentEstateSettlement,
  visitorsHomeOf,
  type HouseholdEstateSuccession,
  type TownDefinition,
  type WorldEvent,
} from '@aivilization/world';
import { mergeStepEffects } from './agreements/settlement';
import { effectsOfGoing, successionOf } from './gone';
import { guardianOfWard, guardianshipEvent } from './household/wardCare';
import { legalCapacityOf } from './lifeCourse/legalCapacity';
import { applyOpenSocietyEffects } from './state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from './types';
import { worldExperiences } from './worldTools';

/** What another town says of somebody who died there. */
export type DiedElsewhere = {
  readonly cause: ResidentDeathCause;
  /** The towns that have not heard yet, for this one to tell. */
  readonly tells: readonly string[];
  /** They lived in another town, which names their heirs. */
  readonly livedElsewhere?: { readonly town: string; readonly heirIds: readonly string[] };
};

/** The heirs their own town named, as an order of succession. */
export const succeededBy = (heirIds: readonly string[]): HouseholdEstateSuccession => ({
  order: ['partner'],
  partnerIds: heirIds,
  kinIds: [],
});

export function effectsOfDeaths(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition | undefined;
  readonly requestId: string;
  /** The town's exhaustion threshold (sleep deprivation), for the cause. */
  readonly exhaustionEnergyThreshold: number;
  /** All who died at this instant. */
  readonly dead: readonly string[];
  readonly elsewhere?: DiedElsewhere;
}): {
  readonly effects: OpenSocietyEffects;
  readonly deaths: readonly { readonly residentId: string; readonly cause: ResidentDeathCause }[];
} {
  const { state, manifest, definition, requestId, elsewhere } = input;
  let running = state;
  let effects: OpenSocietyEffects = {};
  const add = (step: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, step);
    running = applyOpenSocietyEffects(running, step);
  };
  const estateEvents: WorldEvent[] = [];
  const deaths: { residentId: string; cause: ResidentDeathCause }[] = [];
  // One after the other: what one of them owed another is in the other's estate.
  for (const residentId of input.dead) {
    const own = `${requestId}:${residentId}`;
    const visitorOf = elsewhere === undefined ? visitorsHomeOf(state.world, residentId) : undefined;
    const homeTown = visitorOf ?? elsewhere?.livedElsewhere?.town;
    const firmReserves = firmReservesOnExit(running, residentId);
    const { cause, events: died } = prepareResidentDeath({
      firmReserves,
      projection: running.world,
      agentId: residentId,
      exhaustionEnergyThreshold: input.exhaustionEnergyThreshold,
      ...(elsewhere === undefined ? {} : { diedElsewhereOf: elsewhere.cause }),
      ...(homeTown === undefined ? {} : { homeTown }),
      simulationId: manifest.simulationId,
      requestId: own,
      nextSequence: running.worldSequence + 1,
    });
    const world = died.reduce(applyWorldEvent, running.world);
    // All simultaneous deaths are one eligibility snapshot.
    const succession =
      elsewhere?.livedElsewhere === undefined
        ? successionOf(state, residentId, input.dead)
        : { householdSuccession: succeededBy(elsewhere.livedElsewhere.heirIds) };
    const heirIds = heirsOfTitles({ projection: world, ...succession }).toIds;
    const mayRunFirm = (id: string) =>
      Object.hasOwn(world.agents, id) &&
      legalCapacityOf(state, id) === 'full' &&
      isAtHomeHere(world, id);
    const estate = prepareResidentEstateSettlement({
      firmReserves,
      projection: world,
      residentId,
      simulationId: manifest.simulationId,
      requestId: own,
      nextSequence: running.worldSequence + died.length + 1,
      ...succession,
      settledAtHome: visitorOf !== undefined,
      firmHeirIds: heirIds.filter(mayRunFirm),
      mayRunFirm,
    });
    estateEvents.push(...estate);
    add(
      effectsOfGoing({
        state: running,
        manifest,
        requestId: own,
        going: [
          {
            residentId,
            cause,
            heirIds,
            ...(elsewhere === undefined ? {} : { tells: elsewhere.tells }),
          },
        ],
        worldEvents: [...died, ...estate],
      }),
    );
    deaths.push({ residentId, cause });
  }
  const dead = new Set(input.dead);
  // A guardian who dies hands their wards over in the same instant, as a registered fact: to the
  // family's next adult in the family's order, else to the town.
  const guardianships = state.lifeCourse?.guardianships.records ?? {};
  for (const wardId of Object.keys(guardianships).sort()) {
    const { guardianId } = guardianships[wardId]!;
    if (dead.has(wardId) || state.world.agents[wardId] === undefined || !dead.has(guardianId))
      continue;
    const next = guardianOfWard(state, definition, wardId, dead);
    if (next === undefined || next.recorded) continue;
    add({
      worldEvents: [
        guardianshipEvent({
          state,
          manifest,
          id: `${requestId}:guardianship:${wardId}`,
          sequence: running.worldSequence + 1,
          wardId,
          guardianId: next.guardianId,
          succeeds: guardianId,
        }),
      ],
    });
  }
  add({
    experiences: worldExperiences(state, estateEvents).filter(({ ownerId }) => !dead.has(ownerId)),
  });
  return { effects, deaths };
}
