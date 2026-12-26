/**
 * How whoever comes by picks a shop: ordinary households, people on the road, visitors, a market
 * day's crowd. Among the shops that have what they want, one is picked the oftener the more people
 * pass its door and the less it asks beside the others; an empty counter is not picked at all. The
 * same few numbers say what a seller missed by each of them (`customBook.ts` keeps them).
 *
 * A resident who buys goes where they like: nothing here is about them.
 */
import type { Offer } from '@aivilization/commerce';
import { priceParts, type LandPriceTerms, type SpotFacts } from '@aivilization/premises';
import { sellerOf, type OfferPull, type PullFactor } from './customBook';
import { goodsLeftOnSale } from './goodsOnSale';
import { landPricesOf, spotOfHouse, spotOfPlace, usualSpot, type LandSpot } from './landPrices';
import type { WorldProjection } from './projection';
import { settlementOf } from './settlement';

/** Twice as dear as the others: a quarter as many come. Beyond these bounds it makes no more odds. */
const PRICE_WEIGHT = 2;
const LEAST = 0.25;
const MOST = 4;

/** People past a door against the usual one: the very part of its ground's price that is due to them. */
const passersPull = (terms: LandPriceTerms, spot: SpotFacts, usual: number): number =>
  Math.exp((priceParts(terms, 'shop', spot).passers ?? 0) - usual);

/** What the street before a door brings a shop there; 1 where the town has no streets. */
export function spotPull(w: WorldProjection, spot: LandSpot | undefined): number {
  const prices = landPricesOf(w);
  return prices === undefined || spot === undefined
    ? 1
    : passersPull(prices.terms, spot, usualSpot(prices, 'shop').parts.passers ?? 0);
}

/** What all the open shops of ordinary people draw between them. */
export const ordinaryShopsPull = (w: WorldProjection): number =>
  Object.values(settlementOf(w)?.town.houses ?? {}).reduce(
    (sum, house) =>
      house.use === 'shop' && house.state === 'open'
        ? sum + spotPull(w, spotOfHouse(w, house))
        : sum,
    0,
  );

/** What the shops of residents that have something on sale draw between them. */
export function residentShopsPull(w: WorldProjection): number {
  const shops = new Map<string, number>();
  for (const { active, kind, placeId, sellerAccount } of Object.values(
    w.residentCommerce?.offers ?? {},
  ))
    if (active && kind === 'goods' && placeId !== undefined && sellerAccount !== undefined)
      if (!shops.has(sellerAccount.id))
        shops.set(sellerAccount.id, spotPull(w, spotOfPlace(w, placeId)));
  return [...shops.values()].reduce((sum, one) => sum + one, 0);
}

/** They leave at least half of what a counter has to whoever lives here. */
export const leavingHalf = (onSale: number): number => (onSale >= 2 ? 0.5 : 1);

/** What a price draws beside the others' for the same good; nobody to compare it with: 1. */
export function pricePull(cents: number, others: readonly number[]): number {
  if (others.length === 0) return 1;
  const usual = others.reduce((sum, one) => sum + one, 0) / others.length;
  return Math.min(MOST, Math.max(LEAST, (usual / cents) ** PRICE_WEIGHT));
}

/** Laid out where somebody who comes by can take it home, whether or not any is left. */
const isLaidOut = (offer: Offer): boolean =>
  offer.active &&
  offer.kind === 'goods' &&
  offer.placeId !== undefined &&
  offer.unitPrice > 0 &&
  (offer.counter === true ||
    (offer.servedOnSite !== true && (offer.deliveryMode ?? 'in-person') === 'in-person'));

type Counter = {
  readonly offer: Offer;
  readonly spot: number;
  readonly price: number;
  /** So many pieces of it may be taken between them all. */
  readonly quota: number;
  bought: number;
  readonly missed: Partial<Record<PullFactor, number>>;
};

/** Something a shopper has set out for: money for it, and which goods are that. */
export type Errand = {
  readonly cents: number;
  /** So many pieces at most; absent: as many as the money buys. */
  readonly units?: number;
  readonly wants: (commodity: string) => boolean;
};
export type ShopRound = {
  /** Pieces, by the offer. */
  readonly bought: ReadonlyMap<string, number>;
  readonly pulls: readonly OfferPull[];
};

/**
 * Buyers go round the counters and stalls of the town: each buys what they set out for, a piece at a
 * time, while the money for it lasts. They pay `most` for a good at most.
 */
export function goShopping(input: {
  readonly world: WorldProjection;
  readonly errands: Iterable<Errand>;
  readonly most: (commodity: string) => number;
  /** Of what an offer has, how much they may take away between them. */
  readonly share?: (offer: Offer, onSale: number) => number;
  /** They are in these places and nowhere else. */
  readonly places?: readonly string[];
  /** They look for it all over town: how many people pass a door is no matter. */
  readonly everywhere?: true;
  /** For each of them so many more went to other shops than those here (`ordinaryShopsPull`). */
  readonly elsewhere?: number;
  readonly random: { nextFloat(): number };
}): ShopRound {
  const { world, random, most, places, everywhere, elsewhere = 0, share = () => 1 } = input;
  const { left, takeOne } = goodsLeftOnSale(world);
  const laidOut = Object.values(world.residentCommerce?.offers ?? {})
    .filter(
      (offer) => isLaidOut(offer) && (places === undefined || places.includes(offer.placeId!)),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const askedFor = new Map<string, { readonly offer: Offer; readonly cents: number }[]>();
  for (const offer of laidOut)
    if (offer.unitPrice <= most(offer.commodity) && left(offer) >= 1) {
      const same = askedFor.get(offer.commodity) ?? [];
      askedFor.set(offer.commodity, [...same, { offer, cents: offer.unitPrice }]);
    }
  const spots = new Map<string, number>();
  const spotOf = (placeId: string): number => {
    if (places !== undefined || everywhere === true) return 1;
    const known = spots.get(placeId) ?? spotPull(world, spotOfPlace(world, placeId));
    spots.set(placeId, known);
    return known;
  };
  const counters = laidOut.map((offer): Counter => {
    const onSale = left(offer);
    const others = (askedFor.get(offer.commodity) ?? [])
      .filter((one) => sellerOf(one.offer) !== sellerOf(offer))
      .map(({ cents }) => cents);
    return {
      offer,
      spot: spotOf(offer.placeId!),
      price: offer.unitPrice > most(offer.commodity) ? 0 : pricePull(offer.unitPrice, others),
      quota: onSale * share(offer, onSale),
      bought: 0,
      missed: {},
    };
  });
  for (const { cents, wants, units = Infinity } of input.errands) {
    let purse = cents;
    const theirs = counters.filter(({ offer }) => wants(offer.commodity));
    for (let n = 0; n < units; n += 1) {
      const within = theirs.filter(({ offer }) => offer.unitPrice <= purse);
      const has = (one: Counter) => left(one.offer) >= 1 && one.bought + 1 <= one.quota;
      const open = within.filter((one) => one.price > 0 && has(one));
      const all = open.reduce((sum, one) => sum + one.spot * one.price, 0);
      for (const one of within) noteMissed(one, has(one), all, elsewhere);
      if (open.length === 0) break;
      let at = random.nextFloat() * all;
      const chosen = open.find((one) => (at -= one.spot * one.price) < 0) ?? open.at(-1)!;
      takeOne(chosen.offer);
      purse -= chosen.offer.unitPrice;
      chosen.bought += 1;
    }
  }
  return {
    bought: new Map(
      counters.flatMap(({ offer, bought }) => (bought === 0 ? [] : [[offer.id, bought]])),
    ),
    pulls: counters.flatMap(({ offer, spot, price, missed }) => {
      const worth = Object.entries(missed)
        .map(([factor, units]) => [factor, Math.round(units * 100) / 100] as const)
        .filter(([, units]) => Math.abs(units) >= 0.05);
      return worth.length === 0
        ? []
        : [
            {
              offerId: offer.id,
              spot: Math.round(spot * 100) / 100,
              price: Math.round(price * 100) / 100,
              missed: Object.fromEntries(worth),
            },
          ];
    }),
  };
}
/**
 * One buyer picks among shops that draw `all` between them. For each thing about a shop: how much
 * likelier they would have come here, had that one thing been as it is elsewhere.
 */
function noteMissed(one: Counter, has: boolean, all: number, elsewhere: number): void {
  const { spot, price, missed } = one;
  const own = has ? spot * price : 0;
  const others = all - own + elsewhere * (all > 0 ? all : 1);
  // Of all who set out, those who went to other shops counted in.
  const chance = (pull: number) => (pull <= 0 ? 0 : (pull / (others + pull)) * (1 + elsewhere));
  const add = (factor: PullFactor, pull: number) => {
    const more = chance(pull) - chance(own);
    if (more !== 0) missed[factor] = (missed[factor] ?? 0) + more;
  };
  if (!has) {
    // An empty counter misses whoever would have come; what else is wrong with it matters no more.
    add('stock', spot * price);
    return;
  }
  if (price !== 1) add('price', spot);
  if (spot !== 1 && price > 0) add('spot', price);
}
