/**
 * What ground goes for along the streets of the town (`packages/premises/src/landPrice.ts` has the
 * rules). Every piece of street has its price for a home, a shop and a workshop, reckoned anew every
 * few days (`handlers/landPrices.ts`) and written down as it came out.
 *
 * Who goes by it: the town, for its land and its shops, at the share of the going price the mayor
 * set; whoever built the ordinary houses, for their homes; and whoever builds the next one. What a
 * resident asks for what is theirs is theirs to say: they only see what things go for beside it.
 */
import {
  priceReasons,
  usualParts,
  LAND_USES,
  type LandPriceTerms,
  type LandUse,
  type PriceFactor,
  type SpotFacts,
} from '@aivilization/premises';
import type { House } from '@aivilization/settlement';
import { pieceAt } from '@aivilization/traffic';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { settlementOf } from './settlement';
import { builtPlaces } from './townFacilities';
import { readTownRule } from './townRules';
import { houseFront, trafficOf, writeTraffic } from './traffic';

export type {
  LandPriceTerms,
  LandUse,
  PriceFactor,
  Reached,
  ShopfrontTerms,
} from '@aivilization/premises';

/** One piece of street: its middle, how things are there, and the price for each use. */
export type LandSpot = SpotFacts & {
  readonly x: number;
  readonly y: number;
  /** In the country, outside the streets. */
  readonly rural?: true;
  readonly price: Readonly<Record<LandUse, number>>;
};
export type LandPricesState = {
  readonly terms: LandPriceTerms;
  readonly at: number;
  readonly spots: Readonly<Record<string, LandSpot>>;
};
export type LandPricedPayload = Pick<LandPricesState, 'at' | 'spots'>;

type WithPrices = WorldProjection & { readonly landPrices?: LandPricesState };
export const landPricesOf = (w: WorldProjection): LandPricesState | undefined =>
  (w as WithPrices).landPrices;
export const writeLandPrices = (w: WorldProjection, landPrices: LandPricesState): WorldProjection =>
  ({ ...w, landPrices }) as WithPrices;

function applyLandPriced(w: WorldProjection, event: WorldEvent): WorldProjection | undefined {
  if (event.type !== 'LandPriced') return undefined;
  const state = landPricesOf(w);
  const traffic = trafficOf(w);
  if (state === undefined || traffic === undefined) throw new Error('land-prices-not-founded');
  const { at, spots } = event.payload;
  if (at <= state.at) throw new Error('land-prices-order');
  // Who passes is counted from here on for the next time.
  return writeTraffic(writeLandPrices(w, { ...state, at, spots }), {
    ...traffic,
    passed: { since: at, by: {} },
  });
}
registerWorldEventApplier(applyLandPriced);

type Point = { readonly x: number; readonly y: number };

/** The spot a point of the ground is on; a street that has no price yet goes by the nearest that has. */
export function spotAt(w: WorldProjection, p: Point, street?: string): LandSpot | undefined {
  const { spots } = landPricesOf(w) ?? {};
  const traffic = trafficOf(w);
  if (spots === undefined || traffic === undefined) return undefined;
  const known = spots[pieceAt(traffic.streets, p, street).segmentId];
  return known ?? nearestSpot(spots, p);
}
export function nearestSpot(
  spots: LandPricesState['spots'],
  { x, y }: Point,
): LandSpot | undefined {
  let best: LandSpot | undefined;
  let least = Infinity;
  for (const one of Object.values(spots)) {
    const off = Math.hypot(one.x - x, one.y - y);
    if (off < least) [best, least] = [one, off];
  }
  return best;
}
export const spotOfHouse = (w: WorldProjection, house: Pick<House, 'ground' | 'street'>) =>
  spotAt(w, houseFront(house), house.street);
export function spotOfParcel(w: WorldProjection, parcelId: string): LandSpot | undefined {
  const lot = trafficOf(w)?.streets.lots[parcelId];
  return lot === undefined ? undefined : spotAt(w, lot);
}
/** The spot of a place on the map: of the ground it stands on, or of its door. */
export function spotOfPlace(w: WorldProjection, placeId: string): LandSpot | undefined {
  const settled = settlementOf(w);
  const flat = settled?.town.houses[settled.flats[placeId] ?? ''];
  if (flat !== undefined) return spotOfHouse(w, flat);
  const { lots = {}, doors = {}, nodes = [] } = trafficOf(w)?.streets ?? {};
  const parcelId =
    builtPlaces(w).find(({ locationId }) => locationId === placeId)?.parcelId ??
    Object.keys(lots).find((id) => lots[id]!.place === placeId);
  if (parcelId !== undefined) return spotOfParcel(w, parcelId);
  const door = nodes[doors[placeId]?.node ?? -1];
  return door === undefined ? undefined : spotAt(w, door);
}

/** The use a parcel is priced for: ground for either goes for what it brings most as. */
export const landUseOf = (use: string): LandUse =>
  use === 'residential' || use === 'residence'
    ? 'home'
    : use === 'industrial' || use === 'work'
      ? 'work'
      : 'shop';

type Usual = {
  readonly price: number;
  readonly parts: Readonly<Partial<Record<PriceFactor, number>>>;
};
const usuals = new WeakMap<LandPricesState['spots'], Readonly<Record<LandUse, Usual>>>();
/** What the middle one of the town's spots goes for, and what makes it so. */
export function usualSpot({ spots, terms }: LandPricesState, use: LandUse): Usual {
  let known = usuals.get(spots);
  if (known === undefined) {
    const inTown = Object.values(spots).filter(({ rural }) => rural !== true);
    known = Object.fromEntries(
      LAND_USES.map((one): [LandUse, Usual] => {
        const prices = inTown.map(({ price }) => price[one]).sort((a, b) => a - b);
        return [
          one,
          {
            price: prices[Math.floor(prices.length / 2)] ?? 1,
            parts: usualParts(terms, one, inTown),
          },
        ];
      }),
    ) as Record<LandUse, Usual>;
    usuals.set(spots, known);
  }
  return known[use];
}

/** How a spot compares with the usual one of the town, and why, the weightiest first. */
export type SpotCompared = {
  readonly use: LandUse;
  /** 1.3: three tenths dearer than the usual spot. */
  readonly times: number;
  readonly reasons: ReturnType<typeof priceReasons>;
};
export function comparedSpot(
  w: WorldProjection,
  spot: LandSpot,
  use: LandUse,
): SpotCompared | undefined {
  const prices = landPricesOf(w);
  if (prices === undefined) return undefined;
  const usual = usualSpot(prices, use);
  return {
    use,
    times: spot.price[use] / usual.price,
    reasons: priceReasons(prices.terms, use, spot, usual.parts),
  };
}

const tenYuan = (cents: number) => Math.max(1_000, Math.round(cents / 1_000) * 1_000);

/** What so much ground goes for in a spot, to have. */
export const landCents = (
  { terms }: LandPricesState,
  spot: LandSpot,
  use: LandUse,
  areaSqm: number,
): number => tenYuan(areaSqm * terms.uses[use].saleCentsPerSqm * spot.price[use]);

/** What so many square metres of a shop or workshop go for there, by the month. */
export const roomRentCents = (
  { terms }: LandPricesState,
  spot: LandSpot,
  use: LandUse,
  areaSqm: number,
): number => tenYuan(areaSqm * terms.uses[use].rentCentsPerSqm * spot.price[use]);

/** What a home goes for there by the month: the house itself, and the spot it stands on. */
export function homeRentCents(
  { terms: { homeSpotShare } }: LandPricesState,
  spot: LandSpot,
  /** The usual rent, of a plain home in the usual spot. */
  usualCents: number,
  grade: House['grade'] = 1,
): number {
  const house = 1 + 0.12 * (grade - 1);
  return tenYuan(usualCents * house * (1 - homeSpotShare + homeSpotShare * spot.price.home));
}

/** Of the going price, the share the town asks for what is its own, in percent. */
export const TOWN_ASKS = 'land.pricePercent';
export const townAsks = (w: WorldProjection): number =>
  Number(readTownRule(w, TOWN_ASKS) ?? 100) / 100;

/** What the town asks a month for one of its shops now. */
export function shopRentCents(
  w: WorldProjection,
  shop: { readonly parcelId: string; readonly areaSqm: number; readonly use: 'shop' | 'work' },
): number {
  const prices = landPricesOf(w);
  const spot = spotOfParcel(w, shop.parcelId);
  if (prices === undefined || spot === undefined)
    throw new Error(`shop-off-the-map:${shop.parcelId}`);
  return tenYuan(roomRentCents(prices, spot, shop.use, shop.areaSqm) * townAsks(w));
}
