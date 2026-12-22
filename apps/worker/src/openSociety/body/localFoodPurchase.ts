/**
 * Shared local-shop counter purchasing for body-layer sustenance (`bodySurvival.ts` and
 * `wardCare.ts`).
 *
 * Buys food from stocked local town counters at each seller's posted price through the same
 * `orders.buy-now` (`residentCommerceEvent`) counter purchase that residents use, so the shop
 * receives the money, its shelf stock decreases, and money/inventory remain conserved. Picks the
 * cheapest (per satiety) and nearest stocked local seller; callers only fall back to outside-market
 * import when no local seller in town has any edible food in stock.
 *
 * An owner whose own shop has priced food takes it there first (`offers.take-own`), as they would
 * themselves: they are not its customer, so its counter is not among the sellers they buy from.
 */
import type { CommerceCommand, Offer } from '@aivilization/commerce';
import { enterpriseInsider, isEnterpriseOperational } from '@aivilization/enterprise';
import {
  commoditySatietyRecovery,
  residentCommerceEvent,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { ownShopGoods, ownShopsOf } from '../enterprise/ownShop';
import { digest } from '../journal';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

const STAPLE_MIN_SATIETY = 10;

export type LocalFoodOffer = {
  readonly offer: Offer & { readonly shelf: number; readonly placeId: string };
  readonly recovery: number;
  readonly costPerSatiety: number;
  readonly travelSeconds: number;
};

/** Shortest walking travel duration (seconds) from `fromLocationId` to every reachable location. */
function travelSecondsMap(
  world: WorldProjection,
  fromLocationId: string | null | undefined,
): ReadonlyMap<string, number> {
  const dist = new Map<string, number>();
  if (fromLocationId == null || !Object.hasOwn(world.locations, fromLocationId)) return dist;
  dist.set(fromLocationId, 0);
  const unvisited = new Set<string>([fromLocationId]);
  while (unvisited.size > 0) {
    let bestId: string | undefined;
    let bestCost = Infinity;
    for (const id of unvisited) {
      const cost = dist.get(id) ?? Infinity;
      if (cost < bestCost) {
        bestCost = cost;
        bestId = id;
      }
    }
    if (bestId === undefined) break;
    unvisited.delete(bestId);
    const loc = world.locations[bestId];
    for (const edge of loc?.connections ?? []) {
      const nextId = String(edge.targetLocationId);
      const nextCost = bestCost + Math.max(0, edge.travelDurationSeconds);
      if (nextCost < (dist.get(nextId) ?? Infinity)) {
        dist.set(nextId, nextCost);
        unvisited.add(nextId);
      }
    }
  }
  return dist;
}

/**
 * List stocked local food counters eligible for `buyerId`, ranked by staple/meal tier
 * (`recovery >= 10` before drinks/snacks), resident preferred foods (if any), cheapest cost per
 * satiety, nearest walking distance, and offer ID.
 */
export function stockedLocalFoodCounters(input: {
  readonly state: OpenSocietyState;
  readonly policies: WorldCommandPolicies;
  readonly buyerId: string;
  readonly preferredFoods?: readonly string[];
}): { readonly hasAnyLocalFood: boolean; readonly candidates: readonly LocalFoodOffer[] } {
  const { state, policies, buyerId } = input;
  const commerce = state.world.residentCommerce;
  if (commerce === undefined || !commerce.counter) {
    return { hasAnyLocalFood: false, candidates: [] };
  }
  const memberCollectives = (residentId: string) =>
    Object.values(state.collectives?.charters ?? {})
      .filter((charter) => charter.members.includes(residentId))
      .map((charter) => charter.id);
  const buyerCollectives = memberCollectives(buyerId);
  const buyerLoc = state.world.agents[buyerId]?.locationId;
  const distances = travelSecondsMap(state.world, buyerLoc);
  const preferred = input.preferredFoods ?? [];
  const recoveryTable = policies.satietyRecoveryByCommodity;

  const candidates: LocalFoodOffer[] = [];
  for (const offer of Object.values(commerce.offers)) {
    if (!offer.active || offer.counter !== true) continue;
    const shelf = offer.shelf ?? 0;
    if (shelf < 1) continue;
    if (offer.placeId === undefined || !Object.hasOwn(state.world.locations, offer.placeId))
      continue;
    if (offer.sellerId === buyerId) continue;
    if (offer.sellerAccount?.kind === 'enterprise') {
      const enterprise = state.world.enterprises[offer.sellerAccount.id];
      if (
        enterprise === undefined ||
        !isEnterpriseOperational(enterprise) ||
        enterpriseInsider(enterprise, buyerId, buyerCollectives)
      )
        continue;
    }
    const recovery =
      commoditySatietyRecovery(state.world, recoveryTable, offer.commodity, policies.useSpace) ?? 0;
    if (!(recovery > 0) || !(offer.unitPrice > 0)) continue;
    candidates.push({
      offer: offer as Offer & { readonly shelf: number; readonly placeId: string },
      recovery,
      costPerSatiety: offer.unitPrice / recovery,
      travelSeconds: distances.get(offer.placeId) ?? Number.MAX_SAFE_INTEGER,
    });
  }

  candidates.sort((a, b) => {
    const aStaple = a.recovery >= STAPLE_MIN_SATIETY ? 0 : 1;
    const bStaple = b.recovery >= STAPLE_MIN_SATIETY ? 0 : 1;
    if (aStaple !== bStaple) return aStaple - bStaple;

    if (preferred.length > 0) {
      const pa = preferred.indexOf(a.offer.commodity);
      const pb = preferred.indexOf(b.offer.commodity);
      if (pa !== -1 || pb !== -1) {
        if (pa === -1) return 1;
        if (pb === -1) return -1;
        if (pa !== pb) return pa - pb;
      }
    }

    if (Math.abs(a.costPerSatiety - b.costPerSatiety) > 1e-9) {
      return a.costPerSatiety - b.costPerSatiety;
    }
    if (a.travelSeconds !== b.travelSeconds) return a.travelSeconds - b.travelSeconds;
    return a.offer.id.localeCompare(b.offer.id, 'en');
  });

  return { hasAnyLocalFood: candidates.length > 0, candidates };
}

export type LocalFoodPurchaseResult =
  | {
      readonly status: 'bought';
      readonly commodity: string;
      readonly quantity: number;
      readonly unitPrice: number;
      /** Absent for goods taken from the buyer's own shop: no offer, no order. */
      readonly offerId?: string;
      readonly sellerId: string;
      readonly sellerEnterpriseId?: string;
      readonly events: readonly WorldEvent[];
    }
  | { readonly status: 'no-local-food' }
  | { readonly status: 'cannot-afford-local' };

/** Food in the resident's own shops that has a price, most filling for its price first. */
function ownShopFood(state: OpenSocietyState, policies: WorldCommandPolicies, buyerId: string) {
  return ownShopsOf(state, buyerId)
    .flatMap((firm) => {
      const shelves = Object.values(state.world.residentCommerce?.offers ?? {})
        .filter((offer) => offer.active && offer.sellerAccount?.id === firm.enterpriseId)
        .map((offer) => offer.commodity);
      return [...new Set([...Object.keys(firm.inventory), ...shelves])].flatMap((commodity) => {
        const recovery =
          commoditySatietyRecovery(
            state.world,
            policies.satietyRecoveryByCommodity,
            commodity,
            policies.useSpace,
          ) ?? 0;
        const goods = ownShopGoods(state, buyerId, commodity).find(
          (one) => one.firmId === firm.enterpriseId,
        );
        return recovery > 0 && goods?.unitPrice !== undefined
          ? [{ ...goods, unitPrice: goods.unitPrice, commodity, recovery }]
          : [];
      });
    })
    .sort(
      (a, b) =>
        Number(b.recovery >= STAPLE_MIN_SATIETY) - Number(a.recovery >= STAPLE_MIN_SATIETY) ||
        a.unitPrice / a.recovery - b.unitPrice / b.recovery ||
        `${a.firmId}:${a.commodity}`.localeCompare(`${b.firmId}:${b.commodity}`, 'en'),
    );
}

/**
 * Attempt to buy food from a stocked local town counter via `orders.buy-now`.
 * Returns `no-local-food` only when no eligible local counter in town has edible stock on its
 * shelf; returns `cannot-afford-local` when local food exists but the buyer cannot afford any.
 */
export function buyFromLocalFoodCounter(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly buyerId: string;
  readonly requestId: string;
  readonly preferredFoods?: readonly string[];
  readonly desiredQuantity: (food: { readonly commodity: string }, recovery: number) => number;
  /** Optional treasury top-up for town-care wards before buying from a local counter. */
  readonly prepareFunds?: (
    totalCents: number,
    offer: Offer,
    quantity: number,
  ) => { readonly state: OpenSocietyState; readonly events: readonly WorldEvent[] } | undefined;
}): LocalFoodPurchaseResult {
  const memberCollectives = (residentId: string) =>
    Object.values(input.state.collectives?.charters ?? {})
      .filter((charter) => charter.members.includes(residentId))
      .map((charter) => charter.id);
  const trade = (state: OpenSocietyState, id: string, command: CommerceCommand) =>
    residentCommerceEvent({
      projection: state.world,
      actorId: input.buyerId,
      command,
      requestId: `commerce-${digest([input.buyerId, input.requestId, id]).slice(0, 28)}`,
      simulationId: input.manifest.simulationId,
      nextSequence: state.worldSequence + 1,
      satietyRecoveryByCommodity: input.policies.satietyRecoveryByCommodity,
      ...(input.policies.useSpace === undefined ? {} : { useSpace: input.policies.useSpace }),
      memberCollectives,
      inTownCounterErrand: true,
    });

  // Town care buys with the treasury's money, never from the keeper's own shop.
  for (const food of input.prepareFunds === undefined
    ? ownShopFood(input.state, input.policies, input.buyerId)
    : []) {
    const wanted = Math.max(1, Math.floor(input.desiredQuantity(food, food.recovery)));
    for (const quantity of new Set([Math.min(food.held, wanted), 1])) {
      const taken = trade(input.state, `own:${food.firmId}:${food.commodity}:${quantity}`, {
        type: 'offers.take-own',
        enterpriseId: food.firmId,
        commodity: food.commodity,
        quantity,
      });
      if (taken.accepted)
        return {
          status: 'bought',
          commodity: food.commodity,
          quantity,
          unitPrice: food.unitPrice,
          sellerId: input.buyerId,
          sellerEnterpriseId: food.firmId,
          events: taken.events,
        };
    }
  }

  const { hasAnyLocalFood, candidates } = stockedLocalFoodCounters({
    state: input.state,
    policies: input.policies,
    buyerId: input.buyerId,
    ...(input.preferredFoods === undefined ? {} : { preferredFoods: input.preferredFoods }),
  });
  if (!hasAnyLocalFood) return { status: 'no-local-food' };

  for (const candidate of candidates) {
    const { offer, recovery } = candidate;
    const capQty = Math.min(
      offer.shelf,
      offer.maxQuantity,
      Math.max(1, Math.floor(input.desiredQuantity(offer, recovery))),
    );
    const quantities = capQty > 1 ? [capQty, 1] : [1];
    for (const quantity of quantities) {
      const totalCents = Math.round(offer.unitPrice * quantity);
      let workingState = input.state;
      let prefixEvents: readonly WorldEvent[] = [];
      if (input.prepareFunds !== undefined) {
        const prepared = input.prepareFunds(totalCents, offer, quantity);
        if (prepared === undefined) continue;
        workingState = prepared.state;
        prefixEvents = prepared.events;
      } else {
        const balance = workingState.world.agents[input.buyerId]?.balance ?? 0;
        if (balance < totalCents) continue;
      }
      const orderId = `bmeal-${digest([input.buyerId, input.requestId, offer.id, String(quantity)]).slice(0, 24)}`;
      const decision = trade(workingState, `${offer.id}:${quantity}`, {
        type: 'orders.buy-now',
        id: orderId,
        offerId: offer.id,
        offerRevision: offer.revision,
        quantity,
      });
      if (!decision.accepted) continue;
      return {
        status: 'bought',
        commodity: offer.commodity,
        quantity,
        unitPrice: offer.unitPrice,
        offerId: offer.id,
        sellerId: offer.sellerId,
        ...(offer.sellerAccount?.kind === 'enterprise'
          ? { sellerEnterpriseId: offer.sellerAccount.id }
          : {}),
        events: [...prefixEvents, ...decision.events],
      };
    }
  }

  return { status: 'cannot-afford-local' };
}
