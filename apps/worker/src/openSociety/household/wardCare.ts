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
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { guardianOf } from '@aivilization/society';
import {
  agreementSettlementEvent,
  freightFor,
  isAgentOnOutwork,
  isResidentPresent,
  TOWN_PARTY,
  type TownDefinition,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand } from '../worldTools';
import { buyFromLocalFoodCounter } from '../body/localFoodPurchase';
import { kinIdsOf } from './householdRegistry';

export type WardCareOutcome =
  | 'fed'
  | 'bought-and-fed'
  /** Nobody in town sells food: some is on the way from outside. */
  | 'ordered'
  | 'guardian-away'
  | 'no-guardian'
  | 'no-food';

/** Below this satiety, any co-located adult household member steps in if the primary guardian is away. */
export const CRITICAL_WARD_SATIETY = 15;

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
        state.residents[id].gone === undefined,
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
  readonly householdId?: string;
  readonly memberIds: readonly string[];
  readonly partnerIds?: readonly string[];
};
const HOUSEHOLDS = new WeakMap<TownDefinition, readonly OpeningHousehold[]>();
/** The founding households a county definition was opened with (generated once per definition). */
function openingHouseholds(definition: TownDefinition | undefined): readonly OpeningHousehold[] {
  if (definition === undefined) return [];
  let households = HOUSEHOLDS.get(definition);
  if (households === undefined) {
    households = countyOpeningOfDefinition(definition)?.households ?? [];
    HOUSEHOLDS.set(definition, households);
  }
  return households;
}

/**
 * The household a ward belongs to: the founding household that lists them, or, for a child born in
 * town, the household their birth was registered under (a newborn is family like an opening
 * infant: the same order of adults, the same succession when a guardian dies).
 */
function wardHousehold(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
  wardId: string,
): OpeningHousehold | undefined {
  const households = openingHouseholds(definition);
  const listed = households.find((h) => h.memberIds.includes(wardId));
  if (listed !== undefined) return listed;
  const registered = Object.values(state.lifeCourse?.births ?? {}).find(
    (b) => b.residentId === wardId,
  );
  if (registered === undefined) return undefined;
  const founding = households.find((h) => h.householdId === registered.householdId);
  return {
    memberIds: [...new Set([...(founding?.memberIds ?? []), ...registered.partnerIds])],
    partnerIds: registered.partnerIds,
  };
}

const living = (state: OpenSocietyState, id: string) =>
  state.world.agents[id] !== undefined &&
  state.residents[id] !== undefined &&
  state.residents[id].gone === undefined;

/**
 * The child's guardian, and whether the statutory record already names them. A recorded guardian
 * who has died (or dies in this instant: `gone`) is succeeded by the family's next adult, in the
 * family's order; a child with no family is the town's (`public`).
 */
export function guardianOfWard(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
  wardId: string,
  gone: ReadonlySet<string> = new Set(),
):
  | { readonly guardianId: string; readonly recorded: boolean; readonly succeeds?: string }
  | undefined {
  const ledger = state.lifeCourse;
  if (ledger === undefined) return undefined;
  const recorded = guardianOf(ledger.guardianships, wardId);
  if (recorded === TOWN_PARTY) return { guardianId: recorded, recorded: true };
  const adult = (id: string) =>
    id !== wardId && !gone.has(id) && living(state, id) && legalCapacityOf(state, id) === 'full';
  const here = (id: string) =>
    !isAgentOnOutwork(state.world, id) && isResidentPresent(state.world, id);
  const household = wardHousehold(state, definition, wardId);
  const familyOrder = [
    ...(household === undefined
      ? []
      : [...(household.partnerIds ?? []), ...[...household.memberIds].sort()]),
    ...(state.households === undefined ? [] : [...kinIdsOf(state.households, wardId)].sort()),
  ];
  // The family's first adult in its order: one at home first, else one who is out.
  const family = familyOrder.filter(adult);
  const next = family.find(here) ?? family[0];
  if (recorded !== undefined && living(state, recorded) && !gone.has(recorded))
    // Out of town for a while the guardianship stays theirs; the family's next adult at home feeds the
    // child meanwhile, writing no new record.
    return here(recorded)
      ? { guardianId: recorded, recorded: true }
      : {
          guardianId: family.find((id) => id !== recorded && here(id)) ?? recorded,
          recorded: true,
        };
  return {
    guardianId: next ?? TOWN_PARTY,
    recorded: false,
    ...(recorded === undefined ? {} : { succeeds: recorded }),
  };
}

/** The guardianship fact that names (or hands the ward over to) `found`'s guardian. */
export function guardianshipEvent(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly id: string;
  readonly sequence: number;
  readonly wardId: string;
  readonly guardianId: string;
  readonly succeeds?: string;
}): WorldEvent {
  const at = input.state.world.clock.now;
  return createEventEnvelope({
    id: input.id,
    simulationId: input.manifest.simulationId,
    type: 'GuardianshipEstablished' as const,
    occurredAt: at,
    sequence: input.sequence,
    payload: {
      residentId: input.wardId,
      at,
      change: 'guardianship-established' as const,
      guardianId: input.guardianId,
      wardId: input.wardId,
      ...(input.succeeds === undefined ? {} : { succeeds: input.succeeds }),
    },
  });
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
      readonly offerId?: string;
      readonly sellerId?: string;
      readonly sellerEnterpriseId?: string;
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
    const event = guardianshipEvent({
      state,
      manifest: input.manifest,
      id: `${input.requestId}:guardianship`,
      sequence: state.worldSequence + 1,
      wardId,
      guardianId,
      ...(found.succeeds === undefined ? {} : { succeeds: found.succeeds }),
    });
    run.state = applyOpenSocietyEffects(run.state, { worldEvents: [event] });
    run.effects = { worldEvents: [event] };
  }
  // The town has no body and no larder: a child in its care eats their own food, else food bought
  // in their name with their own money, which the treasury tops up when it is too little.
  const town = guardianId === TOWN_PARTY;
  const now = run.state.world.clock.now;
  const isCoLocatedAndFree = (adultId: string) => {
    const adult = run.state.world.agents[adultId];
    const activity = run.state.world.activityTimeByAgent[adultId];
    return (
      adult !== undefined &&
      adult.locationId !== null &&
      adult.locationId === ward.locationId &&
      run.state.world.transitByAgent?.[adultId] === undefined &&
      run.state.world.transitByAgent?.[wardId] === undefined &&
      !isAgentOnOutwork(run.state.world, adultId) &&
      !isAgentOnOutwork(run.state.world, wardId) &&
      (activity === undefined || activity.availableAt <= now)
    );
  };
  let keeper = town ? wardId : guardianId;
  // In person: a guardian away from the child (on the road or away on outwork) cannot feed them.
  let together = town || isCoLocatedAndFree(guardianId);
  // If the child is in critical hunger (`<= CRITICAL_WARD_SATIETY`) and the primary guardian is
  // away or busy, another free adult family member standing with the child steps in to feed them.
  if (!together && !town && ward.physiology.satiety <= CRITICAL_WARD_SATIETY) {
    const household = wardHousehold(run.state, input.definition, wardId);
    const kinIds = [
      ...(household === undefined
        ? []
        : [...(household.partnerIds ?? []), ...[...household.memberIds].sort()]),
      ...(run.state.households === undefined
        ? []
        : [...kinIdsOf(run.state.households, wardId)].sort()),
    ];
    const fallback = kinIds.find(
      (id) =>
        id !== wardId &&
        id !== guardianId &&
        living(run.state, id) &&
        legalCapacityOf(run.state, id) === 'full' &&
        isCoLocatedAndFree(id),
    );
    if (fallback !== undefined) {
      keeper = fallback;
      together = true;
    }
  }
  if (!together) return { outcome: 'guardian-away', effects: run.effects, guardianId };
  const recovery = input.policies.satietyRecoveryByCommodity;
  // The most filling food first; ties by name, so the same household feeds the same way.
  const foods = Object.keys(recovery)
    .filter((food) => (recovery[food] ?? 0) > 0)
    .sort((a, b) => recovery[b]! - recovery[a]! || a.localeCompare(b, 'zh'));
  const heldRaw = (id: string, food: string) => run.state.world.agents[id]?.inventory[food] ?? 0;
  const held = (id: string, food: string) => {
    const raw = heldRaw(id, food);
    return raw >= 1 ? Math.floor(raw) : raw > 0 && raw * (recovery[food] ?? 0) >= 5 ? raw : 0;
  };
  const needed = (food: string) =>
    Math.min(
      care.maxPortions,
      Math.max(
        1,
        Math.ceil((care.feedBelowSatiety + 20 - ward.physiology.satiety) / recovery[food]!),
      ),
    );
  let outcome: WardCareOutcome = 'fed';
  const stock = (f: string) => (town ? held(wardId, f) : held(keeper, f) + held(wardId, f));
  let food = foods.find((f) => stock(f) > 0);
  let boughtOfferId: string | undefined;
  let boughtSellerId: string | undefined;
  let boughtSellerEnterpriseId: string | undefined;
  if (food === undefined) {
    // No food at home: buy from a stocked local town counter first (cheapest per satiety, then
    // nearest). Food is ordered from outside only when nobody in town has any.
    const local = buyFromLocalFoodCounter({
      state: run.state,
      manifest: input.manifest,
      policies: input.policies,
      buyerId: keeper,
      requestId: `${input.requestId}:local`,
      desiredQuantity: () => care.buyPortions,
      ...(town
        ? {
            prepareFunds: (totalCents, offer, quantity) =>
              topUpTreasuryForAmount({
                state: run.state,
                manifest: input.manifest,
                wardId,
                requestId: `${input.requestId}:town:${offer.id}:${quantity}`,
                totalCents,
              }),
          }
        : {}),
    });
    if (local.status === 'bought') {
      run.state = applyOpenSocietyEffects(run.state, { worldEvents: local.events });
      run.effects = {
        ...run.effects,
        worldEvents: [...(run.effects.worldEvents ?? []), ...local.events],
      };
      food = local.commodity;
      outcome = 'bought-and-fed';
      boughtOfferId = local.offerId;
      boughtSellerId = local.sellerId;
      boughtSellerEnterpriseId = local.sellerEnterpriseId;
    } else if (local.status === 'no-local-food') {
      const ordered = {
        outcome: 'ordered',
        guardianId: town ? guardianId : keeper,
      } as const;
      const coming = freightFor(run.state.world, { kind: 'agent', id: keeper });
      if (coming.some(({ goods }) => foods.includes(goods)))
        return { ...ordered, effects: run.effects };
      // No local seller has any edible stock: fall back to the outside market. If cash is too
      // tight for the full batch (`buyPortions`), fall back to what is needed for this meal or 1.
      for (const candidate of foods) {
        const batchSizes = town
          ? [care.buyPortions]
          : [...new Set([care.buyPortions, needed(candidate), 1].filter((q) => q >= 1))];
        let bought = false;
        for (const quantity of batchSizes) {
          if (town && !topUpFromTreasury(run, input, candidate, quantity)) continue;
          bought = dispatch(run, {
            manifest: input.manifest,
            policies: input.policies,
            actorId: keeper,
            requestId:
              quantity === care.buyPortions
                ? `${input.requestId}:buy:${candidate}`
                : `${input.requestId}:buy:${candidate}:${quantity}`,
            commandType: 'AgentImportCommodity',
            payload: { commodityName: candidate, quantity },
          });
          if (bought) break;
        }
        if (bought) return { ...ordered, effects: run.effects };
      }
    }
  }
  const carerId = town ? guardianId : keeper;
  if (food === undefined) return { outcome: 'no-food', effects: run.effects, guardianId: carerId };
  const portions = Math.min(needed(food), stock(food));
  // The keeper's food is handed to the child in person; what the child holds is theirs already.
  const handed = Math.max(0, portions - held(wardId, food));
  if (handed > 0 && !town)
    dispatch(run, {
      manifest: input.manifest,
      policies: input.policies,
      actorId: keeper,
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
    ? {
        outcome,
        effects: run.effects,
        guardianId: carerId,
        commodity: food,
        portions,
        ...(boughtOfferId === undefined ? {} : { offerId: boughtOfferId }),
        ...(boughtSellerId === undefined ? {} : { sellerId: boughtSellerId }),
        ...(boughtSellerEnterpriseId === undefined
          ? {}
          : { sellerEnterpriseId: boughtSellerEnterpriseId }),
      }
    : { outcome: 'no-food', effects: run.effects, guardianId: carerId };
}

/**
 * Pure treasury top-up for a known local counter total (used for town-care wards before buying
 * from a stocked local counter): pays exact shortfall via one `ward-care` settlement.
 */
function topUpTreasuryForAmount(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly wardId: string;
  readonly requestId: string;
  readonly totalCents: number;
}): { readonly state: OpenSocietyState; readonly events: readonly WorldEvent[] } | undefined {
  const ward = input.state.world.agents[input.wardId];
  if (ward === undefined) return undefined;
  const short = Math.ceil(input.totalCents) - ward.balance;
  if (short <= 0) return { state: input.state, events: [] };
  const paid = agreementSettlementEvent({
    projection: input.state.world,
    ref: `ward-care:${input.wardId}`,
    reason: 'ward-care',
    transfers: [{ from: TOWN_PARTY, to: input.wardId, amount: short }],
    requestId: input.requestId,
    simulationId: input.manifest.simulationId,
    nextSequence: input.state.worldSequence + 1,
  });
  if (!paid.accepted) return undefined;
  return {
    state: applyOpenSocietyEffects(input.state, { worldEvents: [paid.event] }),
    events: [paid.event],
  };
}

/**
 * The treasury pays what the child in the town's care is short of for `quantity` of `food` at the
 * outside market's price now (one `ward-care` settlement); false when the food cannot be bought
 * or the treasury cannot pay.
 */
function topUpFromTreasury(
  run: Running,
  input: {
    readonly manifest: OpenSocietyManifest;
    readonly policies: WorldCommandPolicies;
    readonly wardId: string;
    readonly requestId: string;
  },
  food: string,
  quantity: number,
): boolean {
  const ward = run.state.world.agents[input.wardId]!;
  // The price now, as the outside market quotes it to a buyer who can pay (a reading).
  const probe = dispatchOpenWorldCommand({
    manifest: input.manifest,
    policies: input.policies,
    state: {
      ...run.state,
      world: {
        ...run.state.world,
        agents: {
          ...run.state.world.agents,
          [input.wardId]: { ...ward, balance: ward.balance + PROBE_BALANCE },
        },
      },
    },
    actorId: input.wardId,
    requestId: `${input.requestId}:quote:${food}`,
    commandType: 'AgentImportCommodity',
    payload: { commodityName: food, quantity },
  });
  const trade = probe.find((event) => event.type === 'PortTradeSettled');
  if (trade === undefined) return false;
  const total = trade.payload.total;
  const short = Math.ceil(total) - ward.balance;
  if (short <= 0) return true;
  const paid = agreementSettlementEvent({
    projection: run.state.world,
    ref: `ward-care:${input.wardId}`,
    reason: 'ward-care',
    transfers: [{ from: TOWN_PARTY, to: input.wardId, amount: short }],
    requestId: `${input.requestId}:town:${food}`,
    simulationId: input.manifest.simulationId,
    nextSequence: run.state.worldSequence + 1,
  });
  if (!paid.accepted) return false;
  run.state = applyOpenSocietyEffects(run.state, { worldEvents: [paid.event] });
  run.effects = {
    ...run.effects,
    worldEvents: [...(run.effects.worldEvents ?? []), paid.event],
  };
  return true;
}

/** Enough for any quote, so the probe reads the price rather than the child's purse. */
const PROBE_BALANCE = 1_000_000_000;
