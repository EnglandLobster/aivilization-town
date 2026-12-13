/**
 * `guardian-household-routine-v1` (definition clause `gen2.childhood.care`): how a child without a
 * simulated mind is fed. Live run 4 woke infants to feed themselves; once they were no longer woken
 * nobody fed them at all (all nine ended day one at 52 satiety, never having eaten).
 *
 * As a child is raised: when the child is getting hungry, the guardian feeds them in person, from
 * the household's food (the guardian's own stock, else what the child holds), else buys food with
 * the guardian's own money at the outside market. Every step is an ordinary world command (handing
 * food over, eating, buying), so money and goods are conserved by the world's own rules. A guardian
 * who is away, or has neither food nor money, leaves the child hungry: the family is told (the
 * household-care signal), the people there see a crying child, the guardian's ledger says so.
 *
 * The guardian is the statutory record when there is one; otherwise the child's founding household
 * names them (its partners first, then its other adults), else the household register's adult kin.
 * The record is written at the first care it is needed for.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import { countyG2OpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { guardianOf } from '@aivilization/society';
import {
  isAgentOnOutwork,
  type TownDefinition,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand } from '../worldTools';
import { activeKinIdsOf } from './householdRegistry';

export type WardCareOutcome =
  | 'fed'
  | 'bought-and-fed'
  | 'guardian-away'
  | 'no-guardian'
  | 'no-food';

/** Children without a mind in this town, by id: the ones whose household feeds them. */
export function wardsWithoutMind(state: OpenSocietyState): string[] {
  const ledger = state.lifeCourse;
  if (ledger === undefined || state.childhood === undefined) return [];
  return Object.keys(ledger.residents)
    .filter(
      (id) =>
        ledger.residents[id]!.brain === 'none' &&
        state.world.agents[id] !== undefined &&
        state.residents[id] !== undefined &&
        state.residents[id].deceased === undefined,
    )
    .sort();
}

/** A child without a mind whose hunger shows (crying), to the people there and their family. */
export function visiblyHungry(state: OpenSocietyState, id: string): boolean {
  const care = state.childhood?.care;
  if (care === undefined || state.lifeCourse?.residents[id]?.brain !== 'none') return false;
  const satiety = state.world.agents[id]?.physiology.satiety;
  return satiety !== undefined && satiety < care.hungryBelowSatiety;
}

type OpeningHousehold = {
  readonly memberIds: readonly string[];
  readonly partnerIds?: readonly string[];
};
const HOUSEHOLDS = new WeakMap<TownDefinition, readonly OpeningHousehold[]>();
/** The founding households a county definition was opened with (generated once per definition). */
function openingHouseholds(definition: TownDefinition | undefined): readonly OpeningHousehold[] {
  if (definition === undefined) return [];
  let households = HOUSEHOLDS.get(definition);
  if (households === undefined) {
    households = countyG2OpeningOfDefinition(definition)?.households ?? [];
    HOUSEHOLDS.set(definition, households);
  }
  return households;
}

const living = (state: OpenSocietyState, id: string) =>
  state.world.agents[id] !== undefined &&
  state.residents[id] !== undefined &&
  state.residents[id].deceased === undefined;

/** The child's guardian, and whether the statutory record already names them. */
export function guardianOfWard(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
  wardId: string,
): { readonly guardianId: string; readonly recorded: boolean } | undefined {
  const ledger = state.lifeCourse;
  if (ledger === undefined) return undefined;
  const recorded = guardianOf(ledger.guardianships, wardId);
  if (recorded !== undefined && living(state, recorded) && !isAgentOnOutwork(state.world, recorded))
    return { guardianId: recorded, recorded: true };
  const adult = (id: string) =>
    id !== wardId &&
    living(state, id) &&
    legalCapacityOf(state, id) === 'full' &&
    !isAgentOnOutwork(state.world, id);
  const household = openingHouseholds(definition).find((h) => h.memberIds.includes(wardId));
  const fromHousehold =
    household === undefined
      ? undefined
      : [...(household.partnerIds ?? []), ...[...household.memberIds].sort()].find(adult);
  const fromKin =
    state.households === undefined
      ? undefined
      : activeKinIdsOf(state.households, wardId).filter(adult).sort()[0];
  const guardianId = fromHousehold ?? fromKin;
  if (guardianId !== undefined) return { guardianId, recorded: false };
  if (recorded !== undefined && living(state, recorded))
    return { guardianId: recorded, recorded: true };
  return undefined;
}

type Running = { state: OpenSocietyState; effects: OpenSocietyEffects };

function dispatch(
  run: Running,
  input: {
    readonly manifest: OpenSocietyManifest;
    readonly policies: WorldCommandPolicies;
    readonly actorId: string;
    readonly requestId: string;
    readonly commandType: Parameters<typeof dispatchOpenWorldCommand>[0]['commandType'];
    readonly payload: unknown;
  },
): boolean {
  const events = dispatchOpenWorldCommand({ ...input, state: run.state });
  if (events.some((event) => event.type === 'ActionRejected')) return false;
  const next = { worldEvents: events };
  run.state = applyOpenSocietyEffects(run.state, next);
  run.effects = {
    ...run.effects,
    worldEvents: [...(run.effects.worldEvents ?? []), ...events],
  };
  return true;
}

/**
 * One care at this instant for a child getting hungry: what the guardian did, as world events.
 * Undefined when the child is not getting hungry (nothing to do).
 */
export function careForWard(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly definition: TownDefinition | undefined;
  readonly wardId: string;
  readonly requestId: string;
}):
  | {
      readonly outcome: WardCareOutcome;
      readonly effects: OpenSocietyEffects;
      readonly guardianId?: string;
      readonly commodity?: string;
      readonly portions?: number;
    }
  | undefined {
  const { state, wardId } = input;
  const care = state.childhood?.care;
  const ward = state.world.agents[wardId];
  if (care === undefined || ward === undefined) return undefined;
  if (ward.physiology.satiety >= care.feedBelowSatiety) return undefined;
  const found = guardianOfWard(state, input.definition, wardId);
  if (found === undefined) return { outcome: 'no-guardian', effects: {} };
  const { guardianId } = found;
  const run: Running = { state, effects: {} };
  if (!found.recorded) {
    const event: WorldEvent = createEventEnvelope({
      id: `${input.requestId}:guardianship`,
      simulationId: input.manifest.simulationId,
      type: 'GuardianshipEstablished' as const,
      occurredAt: state.world.clock.now,
      sequence: state.worldSequence + 1,
      payload: {
        residentId: wardId,
        at: state.world.clock.now,
        change: 'guardianship-established' as const,
        guardianId,
        wardId,
      },
    });
    run.state = applyOpenSocietyEffects(run.state, { worldEvents: [event] });
    run.effects = { worldEvents: [event] };
  }
  const guardian = state.world.agents[guardianId]!;
  // In person: a guardian away from the child (on the road or away on outwork) cannot feed them.
  const together =
    guardian.locationId !== null &&
    guardian.locationId === ward.locationId &&
    state.world.transitByAgent?.[guardianId] === undefined &&
    state.world.transitByAgent?.[wardId] === undefined &&
    !isAgentOnOutwork(state.world, guardianId) &&
    !isAgentOnOutwork(state.world, wardId);
  if (!together) return { outcome: 'guardian-away', effects: run.effects, guardianId };
  const recovery = input.policies.satietyRecoveryByCommodity;
  // The most filling food first; ties by name, so the same household feeds the same way.
  const foods = Object.keys(recovery)
    .filter((food) => (recovery[food] ?? 0) > 0)
    .sort((a, b) => recovery[b]! - recovery[a]! || a.localeCompare(b, 'zh'));
  const held = (id: string, food: string) =>
    Math.floor(run.state.world.agents[id]?.inventory[food] ?? 0);
  const needed = (food: string) =>
    Math.min(
      care.maxPortions,
      Math.max(
        1,
        Math.ceil((care.feedBelowSatiety + 20 - ward.physiology.satiety) / recovery[food]!),
      ),
    );
  let outcome: WardCareOutcome = 'fed';
  let food = foods.find((f) => held(guardianId, f) > 0 || held(wardId, f) > 0);
  if (food === undefined) {
    // No food at home: the guardian buys some with their own money (the outside market).
    for (const candidate of foods) {
      const bought = dispatch(run, {
        manifest: input.manifest,
        policies: input.policies,
        actorId: guardianId,
        requestId: `${input.requestId}:buy:${candidate}`,
        commandType: 'AgentImportCommodity',
        payload: { commodityName: candidate, quantity: care.buyPortions },
      });
      if (bought) {
        food = candidate;
        outcome = 'bought-and-fed';
        break;
      }
    }
  }
  if (food === undefined) return { outcome: 'no-food', effects: run.effects, guardianId };
  const portions = Math.min(needed(food), held(guardianId, food) + held(wardId, food));
  // The guardian's food is handed to the child in person; what the child holds is theirs already.
  const handed = Math.max(0, portions - held(wardId, food));
  if (handed > 0)
    dispatch(run, {
      manifest: input.manifest,
      policies: input.policies,
      actorId: guardianId,
      requestId: `${input.requestId}:hand`,
      commandType: 'AgentGiveResource',
      payload: { targetAgentId: wardId, commodityName: food, quantity: handed, note: 'ward care' },
    });
  const ate = dispatch(run, {
    manifest: input.manifest,
    policies: input.policies,
    actorId: wardId,
    requestId: `${input.requestId}:eat`,
    commandType: 'AgentEat',
    payload: { commodityName: food, quantity: Math.min(portions, held(wardId, food)) },
  });
  return ate
    ? { outcome, effects: run.effects, guardianId, commodity: food, portions }
    : { outcome: 'no-food', effects: run.effects, guardianId };
}
