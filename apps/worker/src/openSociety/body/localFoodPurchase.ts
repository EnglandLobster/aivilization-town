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
 * What an owner's own shop has priced is on the same list: it is chosen by the same taste and the same
 * price cap, before a like portion of somebody else's, and taken instead of bought (`offers.take-own`),
 * since they are not its customer.
 */
import type { CommerceCommand, Offer } from '@aivilization/commerce';
import { enterpriseInsider, isEnterpriseOperational } from '@aivilization/enterprise';
import {
  commoditySatietyRecovery,
  goodsOnSaleHere,
  residentCommerceEvent,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
  secondsOnFoot,
} from '@aivilization/world';
import { ownShopGoods, ownShopsOf, type OwnShopGoods } from '../enterprise/ownShop';
import { digest } from '../journal';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

const STAPLE_MIN_SATIETY = 10;

/** Food somebody can get in town now: at a counter, or out of their own shop. */
export type LocalFood = {
  readonly commodity: string;
  readonly unitPrice: number;
  readonly recovery: number;
  /** How many there are. */
  readonly held: number;
  readonly placeId: string;
  readonly from: { readonly offer: Offer } | { readonly own: OwnShopGoods };
};

type FoodSearch = {
  readonly state: OpenSocietyState;
  readonly policies: WorldCommandPolicies;
  readonly buyerId: string;
  readonly preferredFoods?: readonly string[];
  /** What a portion may cost at most, by their own word. */
  readonly maxUnitPrice?: number;
};

const satietyOf = ({ state, policies }: FoodSearch, commodity: string): number =>
  commoditySatietyRecovery(
    state.world,
    policies.satietyRecoveryByCommodity,
    commodity,
    policies.useSpace,
  ) ?? 0;

/** Stocked food counters of shops that are not the buyer's own. */
function onCounters(search: FoodSearch): readonly LocalFood[] {
  const { world } = search.state;
  const { buyerId } = search;
  return Object.values(world.residentCommerce?.offers ?? {}).flatMap((offer) => {
    const { commodity, unitPrice, placeId, sellerAccount } = offer;
    const held = offer.counter === true ? goodsOnSaleHere(world, offer) : 0;
    if (held < 1 || placeId === undefined || !Object.hasOwn(world.locations, placeId)) return [];
    if (offer.sellerId === buyerId || !(unitPrice > 0)) return [];
    if (sellerAccount?.kind === 'enterprise') {
      const firm = world.enterprises[sellerAccount.id];
      if (
        firm === undefined ||
        !isEnterpriseOperational(firm) ||
        enterpriseInsider(firm, buyerId, [])
      )
        return [];
    }
    const recovery = satietyOf(search, commodity);
    return recovery > 0 ? [{ commodity, unitPrice, recovery, held, placeId, from: { offer } }] : [];
  });
}

/** Food in the buyer's own shops that has a price. */
function inOwnShops(search: FoodSearch): readonly LocalFood[] {
  const { state, buyerId } = search;
  return ownShopsOf(state, buyerId).flatMap((firm) => {
    const shelves = Object.values(state.world.residentCommerce?.offers ?? {})
      .filter((offer) => offer.active && offer.sellerAccount?.id === firm.enterpriseId)
      .map((offer) => offer.commodity);
    return [...new Set([...Object.keys(firm.inventory), ...shelves])].flatMap((commodity) => {
      const recovery = satietyOf(search, commodity);
      const own = ownShopGoods(state, buyerId, commodity).find(
        (one) => one.firmId === firm.enterpriseId,
      );
      return recovery > 0 && own?.unitPrice !== undefined
        ? [
            {
              commodity,
              unitPrice: own.unitPrice,
              recovery,
              held: own.held,
              placeId: own.placeId,
              from: { own },
            },
          ]
        : [];
    });
  });
}

/**
 * The food in town within the buyer's price, the first to take first: a meal before a drink or a
 * snack (`recovery >= 10`), what they like, their own shop's, the cheapest for what it fills, the
 * nearest.
 */
export function localFood(
  search: FoodSearch,
  { ownShops }: { readonly ownShops: boolean },
): { readonly any: boolean; readonly within: readonly LocalFood[] } {
  const { state, buyerId, preferredFoods = [], maxUnitPrice = Infinity } = search;
  const all = [...(ownShops ? inOwnShops(search) : []), ...onCounters(search)];
  const secondsTo = secondsOnFoot(state.world, state.world.agents[buyerId]?.locationId);
  const rank = (one: LocalFood) => {
    const liked = preferredFoods.indexOf(one.commodity);
    return [
      one.recovery >= STAPLE_MIN_SATIETY ? 0 : 1,
      liked === -1 ? preferredFoods.length : liked,
      'own' in one.from ? 0 : 1,
      one.unitPrice / one.recovery,
      secondsTo(one.placeId) ?? Number.MAX_SAFE_INTEGER,
    ];
  };
  const idOf = ({ from, commodity }: LocalFood) =>
    'own' in from ? `${from.own.firmId}:${commodity}` : from.offer.id;
  const within = all
    .filter(({ unitPrice }) => unitPrice <= maxUnitPrice)
    .map((one) => ({ one, rank: rank(one) }))
    .sort((a, b) => {
      const at = a.rank.findIndex((value, index) => Math.abs(value - b.rank[index]!) > 1e-9);
      return at === -1 ? idOf(a.one).localeCompare(idOf(b.one), 'en') : a.rank[at]! - b.rank[at]!;
    })
    .map(({ one }) => one);
  return { any: all.length > 0, within };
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

/**
 * Get food in town, from a counter (`orders.buy-now`) or out of their own shop. `no-local-food` only
 * when nobody in town has any; `cannot-afford-local` when there is some, but none within the buyer's
 * cap and purse.
 */
export function buyFromLocalFoodCounter(
  input: FoodSearch & {
    readonly manifest: OpenSocietyManifest;
    readonly requestId: string;
    readonly desiredQuantity: (food: { readonly commodity: string }, recovery: number) => number;
    /** Optional treasury top-up for town-care wards before buying from a local counter. */
    readonly prepareFunds?: (
      totalCents: number,
      offer: Offer,
      quantity: number,
    ) => { readonly state: OpenSocietyState; readonly events: readonly WorldEvent[] } | undefined;
  },
): LocalFoodPurchaseResult {
  const { buyerId, prepareFunds } = input;
  const trade = (state: OpenSocietyState, id: string, command: CommerceCommand) =>
    residentCommerceEvent({
      projection: state.world,
      actorId: buyerId,
      command,
      requestId: `commerce-${digest([buyerId, input.requestId, id]).slice(0, 28)}`,
      simulationId: input.manifest.simulationId,
      nextSequence: state.worldSequence + 1,
      satietyRecoveryByCommodity: input.policies.satietyRecoveryByCommodity,
      ...(input.policies.useSpace === undefined ? {} : { useSpace: input.policies.useSpace }),
      inTownCounterErrand: true,
    });

  // Town care buys with the treasury's money, never from the keeper's own shop.
  const { any, within } = localFood(input, { ownShops: prepareFunds === undefined });
  if (!any) return { status: 'no-local-food' };

  for (const { commodity, unitPrice, recovery, held, from } of within) {
    const wanted = Math.max(1, Math.floor(input.desiredQuantity({ commodity }, recovery)));
    for (const quantity of new Set([Math.min(held, wanted), 1])) {
      const got = { status: 'bought' as const, commodity, quantity, unitPrice };
      if ('own' in from) {
        const { firmId } = from.own;
        const taken = trade(input.state, `own:${firmId}:${commodity}:${quantity}`, {
          type: 'offers.take-own',
          enterpriseId: firmId,
          commodity,
          quantity,
        });
        if (taken.accepted)
          return { ...got, sellerId: buyerId, sellerEnterpriseId: firmId, events: taken.events };
        continue;
      }
      const { offer } = from;
      const prepared =
        prepareFunds === undefined
          ? { state: input.state, events: [] }
          : prepareFunds(Math.round(unitPrice * quantity), offer, quantity);
      if (prepared === undefined) continue;
      const bought = trade(prepared.state, `${offer.id}:${quantity}`, {
        type: 'orders.buy-now',
        id: `bmeal-${digest([buyerId, input.requestId, offer.id, String(quantity)]).slice(0, 24)}`,
        offerId: offer.id,
        offerRevision: offer.revision,
        quantity,
      });
      if (!bought.accepted) continue;
      return {
        ...got,
        offerId: offer.id,
        sellerId: offer.sellerId,
        ...(offer.sellerAccount?.kind === 'enterprise'
          ? { sellerEnterpriseId: offer.sellerAccount.id }
          : {}),
        events: [...prepared.events, ...bought.events],
      };
    }
  }
  return { status: 'cannot-afford-local' };
}
