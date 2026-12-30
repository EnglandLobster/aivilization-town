/**
 * Body-layer daily eating for generation-2 residents with a simulated mind (`brain !== 'none'`).
 *
 * Product principle: routine daily sustenance is handled by the body according to the resident's
 * own tolerance (default satiety 40, or their active `eat` habit's higher threshold); the brain
 * only handles trade-off decisions (out of food and money, asking for help, etc.).
 *
 * Every meal uses ordinary world commands (`AgentEat`, and `AgentImportCommodity` when the
 * resident has cash but no edible stock), so money and goods are conserved by the world's own
 * rules. Never runs in v0/gen-1 towns (gated by the runtime on `childhood` / `gen2`).
 */
import {
  commoditySatietyRecovery,
  freightFor,
  isAgentOnOutwork,
  isResidentPresent,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand, eatWithinReach } from '../worldTools';
import { foodWithinReach } from '../household/homeTable';
import { outsideAskCents } from '../aiNative/sourcing';
import { buyFromLocalFoodCounter } from './localFoodPurchase';

export const DEFAULT_BODY_EAT_SATIETY = 40;
const MAX_BODY_EAT_SATIETY = 90;
const TARGET_SATIETY_MARGIN = 30;
const MAX_PORTIONS_PER_MEAL = 3;
const MIN_FRACTIONAL_RECOVERY = 5;

/** `ordered`: nobody in town sells food; some is on the way from outside, to be eaten when it comes. */
export type BodyMealOutcome = 'fed' | 'bought-local-and-fed' | 'ordered' | 'no-food';

/** The satiety threshold below which this resident's body eats automatically. */
export function bodyEatThresholdOf(state: OpenSocietyState, residentId: string): number {
  let threshold = DEFAULT_BODY_EAT_SATIETY;
  for (const routine of state.residents[residentId]?.routines ?? []) {
    if (routine.status !== 'active' || routine.spec.kind !== 'eat') continue;
    threshold = Math.max(threshold, routine.spec.whenSatietyBelow);
  }
  return Math.min(MAX_BODY_EAT_SATIETY, threshold);
}

/** Preferred food commodities named in the resident's active `eat` habits, in order. */
function preferredEatFoods(state: OpenSocietyState, residentId: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const routine of state.residents[residentId]?.routines ?? []) {
    if (routine.status !== 'active' || routine.spec.kind !== 'eat') continue;
    for (const food of routine.spec.foods) {
      if (seen.has(food.commodity)) continue;
      seen.add(food.commodity);
      out.push(food.commodity);
    }
  }
  return out;
}

/** What a portion may cost by their eating habit, where it says so. */
function mostPerPortion(state: OpenSocietyState, residentId: string): number | undefined {
  const caps = (state.residents[residentId]?.routines ?? []).flatMap(({ status, spec }) =>
    status === 'active' && spec.kind === 'eat' && spec.maxUnitPrice !== undefined
      ? [spec.maxUnitPrice]
      : [],
  );
  return caps.length === 0 ? undefined : Math.min(...caps);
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
  return commit(run, dispatchOpenWorldCommand({ ...input, state: run.state }));
}

function commit(run: Running, events: readonly WorldEvent[]): boolean {
  if (events.some((event) => event.type === 'ActionRejected')) return false;
  const next = { worldEvents: events };
  run.state = applyOpenSocietyEffects(run.state, next);
  run.effects = {
    ...run.effects,
    worldEvents: [...(run.effects.worldEvents ?? []), ...events],
  };
  return true;
}

function isAgentBlocked(state: OpenSocietyState, actorId: string): boolean {
  const now = state.world.clock.now;
  if (state.world.transitByAgent?.[actorId] !== undefined) return true;
  if (isAgentOnOutwork(state.world, actorId)) return true;
  if (!isResidentPresent(state.world, actorId)) return true;
  // Whoever is at work has a bite on the job: the shift goes on.
  const activity = state.world.activityTimeByAgent[actorId];
  return activity !== undefined && activity.availableAt > now && activity.activity !== 'labor';
}

/**
 * Attempt one body-layer daily meal for a hungry resident with a simulated mind. Before a sleep
 * (`beforeSleepMs`) hungry means hungry by the time they wake: nobody can eat asleep, so they eat
 * first rather than lie down to be woken by hunger.
 * Returns `undefined` when the resident does not need to eat or cannot act right now (busy/away).
 */
export function bodyEatForResident(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly residentId: string;
  readonly requestId: string;
  /** The length of the sleep about to begin. */
  readonly beforeSleepMs?: number;
}):
  | {
      readonly outcome: BodyMealOutcome;
      readonly effects: OpenSocietyEffects;
      /** The state after these effects; callers settling several residents reuse it in order. */
      readonly state: OpenSocietyState;
      readonly commodity?: string;
      readonly portions?: number;
      readonly offerId?: string;
      readonly sellerId?: string;
      readonly sellerEnterpriseId?: string;
    }
  | undefined {
  const { state, residentId } = input;
  const resident = state.residents[residentId];
  const agent = state.world.agents[residentId];
  if (resident === undefined || resident.gone !== undefined || agent === undefined) {
    return undefined;
  }
  // Wards without a mind are fed by their guardian (`wardCare.ts`).
  if (state.lifeCourse?.residents[residentId]?.brain === 'none') return undefined;
  if (isAgentBlocked(state, residentId)) return undefined;

  const threshold = bodyEatThresholdOf(state, residentId);
  const lostAsleep =
    ((input.beforeSleepMs ?? 0) / 3_600_000) *
    (input.policies.calendar?.physiologicalDecay.satietyPerHour ?? 0);
  if (agent.physiology.satiety - lostAsleep >= threshold) return undefined;
  const targetSatiety = Math.min(100, threshold + TARGET_SATIETY_MARGIN);
  if (agent.physiology.satiety >= targetSatiety) return undefined;

  const recoveryTable = input.policies.satietyRecoveryByCommodity;
  const recoveryOf = (commodity: string): number =>
    commoditySatietyRecovery(state.world, recoveryTable, commodity, input.policies.useSpace) ?? 0;

  const preferred = preferredEatFoods(state, residentId);
  // What they have laid out for sale is for customers, not for the body to help itself to.
  const forSale = new Set(
    Object.values(state.world.residentCommerce?.offers ?? {})
      .filter((offer) => offer.active && offer.sellerId === residentId)
      .filter(({ sellerAccount }) => sellerAccount?.kind !== 'enterprise')
      .map(({ commodity }) => commodity),
  );
  // What they have themselves before what the family has at home; then the most filling.
  const byPreference = ({ commodity }: { readonly commodity: string }) => {
    const place = preferred.indexOf(commodity);
    return place === -1 ? preferred.length : place;
  };
  const [food] = foodWithinReach(input, residentId)
    .filter(({ commodity }) => !forSale.has(commodity))
    .filter(
      ({ quantity, recovery }) => quantity >= 1 || quantity * recovery >= MIN_FRACTIONAL_RECOVERY,
    )
    .sort((a, b) => byPreference(a) - byPreference(b) || a.holderIds.length - b.holderIds.length);

  const run: Running = { state, effects: {} };
  const neededFor = (commodity: string) => {
    const rec = recoveryOf(commodity);
    if (!(rec > 0)) return 1;
    return Math.min(
      MAX_PORTIONS_PER_MEAL,
      Math.max(1, Math.ceil((targetSatiety - agent.physiology.satiety) / rec)),
    );
  };

  let outcome: BodyMealOutcome = 'fed';
  let chosen = food?.commodity;
  let boughtOfferId: string | undefined;
  let boughtSellerId: string | undefined;
  let boughtSellerEnterpriseId: string | undefined;

  if (chosen === undefined) {
    // No edible food on hand: buy from a stocked local town counter first (cheapest per satiety,
    // then nearest). Food is ordered from outside only when nobody in town has any.
    const most = mostPerPortion(run.state, residentId);
    const local = buyFromLocalFoodCounter({
      state: run.state,
      manifest: input.manifest,
      policies: input.policies,
      buyerId: residentId,
      requestId: `${input.requestId}:local`,
      preferredFoods: preferred,
      ...(most === undefined ? {} : { maxUnitPrice: most }),
      desiredQuantity: (offer) => Math.min(MAX_PORTIONS_PER_MEAL, neededFor(offer.commodity) + 1),
    });
    if (local.status === 'bought') {
      run.state = applyOpenSocietyEffects(run.state, { worldEvents: local.events });
      run.effects = {
        ...run.effects,
        worldEvents: [...(run.effects.worldEvents ?? []), ...local.events],
      };
      chosen = local.commodity;
      outcome = 'bought-local-and-fed';
      boughtOfferId = local.offerId;
      boughtSellerId = local.sellerId;
      boughtSellerEnterpriseId = local.sellerEnterpriseId;
    } else if (local.status === 'no-local-food') {
      const coming = freightFor(run.state.world, { kind: 'agent', id: residentId });
      if (coming.some(({ goods }) => recoveryOf(goods) > 0))
        return { outcome: 'ordered', effects: run.effects, state: run.state };
      // No local seller in town has any edible stock: fall back to the outside market.
      const purchasable = Object.keys(recoveryTable)
        .filter((food) => (recoveryTable[food] ?? 0) > 0)
        .filter(
          (food) =>
            most === undefined ||
            (outsideAskCents({ ...input, actorId: residentId, state: run.state }, food) ?? 0) <=
              most,
        )
        .sort((a, b) => {
          const pa = preferred.indexOf(a);
          const pb = preferred.indexOf(b);
          if (pa !== -1 || pb !== -1) {
            if (pa === -1) return 1;
            if (pb === -1) return -1;
            return pa - pb;
          }
          return recoveryTable[b]! - recoveryTable[a]! || a.localeCompare(b, 'zh');
        });

      for (const candidate of purchasable) {
        const want = Math.min(MAX_PORTIONS_PER_MEAL, neededFor(candidate) + 1);
        const quantities = want > 1 ? [want, 1] : [1];
        let bought = false;
        for (const quantity of quantities) {
          bought = dispatch(run, {
            manifest: input.manifest,
            policies: input.policies,
            actorId: residentId,
            requestId: `${input.requestId}:buy:${candidate}:${quantity}`,
            commandType: 'AgentImportCommodity',
            payload: { commodityName: candidate, quantity },
          });
          if (bought) break;
        }
        if (bought) return { outcome: 'ordered', effects: run.effects, state: run.state };
      }
    }
  }

  if (chosen === undefined) return { outcome: 'no-food', effects: {}, state: run.state };

  const available = food?.quantity ?? run.state.world.agents[residentId]?.inventory[chosen] ?? 0;
  const portions = available >= 1 ? Math.min(neededFor(chosen), Math.floor(available)) : available;
  if (!(portions > 0)) return { outcome: 'no-food', effects: run.effects, state: run.state };

  const meal = eatWithinReach({
    state: run.state,
    manifest: input.manifest,
    policies: input.policies,
    actorId: residentId,
    requestId: `${input.requestId}:eat`,
    payload: { commodityName: chosen, quantity: portions },
  });
  const ate = commit(run, meal);
  return ate
    ? {
        outcome,
        effects: run.effects,
        state: run.state,
        commodity: chosen,
        portions,
        ...(boughtOfferId === undefined ? {} : { offerId: boughtOfferId }),
        ...(boughtSellerId === undefined ? {} : { sellerId: boughtSellerId }),
        ...(boughtSellerEnterpriseId === undefined
          ? {}
          : { sellerEnterpriseId: boughtSellerEnterpriseId }),
      }
    : { outcome: 'no-food', effects: run.effects, state: run.state };
}
