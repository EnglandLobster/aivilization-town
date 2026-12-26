/**
 * Who bought at each shop and stall, and what kept others from it: a page a day for every seller,
 * folded from what was written when they came by (`PassersByServed`). The numbers are those the
 * buyers went by when they chose (`custom.ts`).
 */
import type { PassersByServedPayload } from './events';
import type { WorldProjection } from './projection';

/** What a buyer goes by between shops that have what they want. */
export type PullFactor = 'stock' | 'spot' | 'price';
/** What an offer drew when buyers chose: 1 is a shop like the others. */
export type OfferPull = {
  readonly offerId: string;
  /** People past the door, against the usual door of the town. */
  readonly spot: number;
  /** The price, against what others here ask for the same; 0: nobody pays that much. */
  readonly price: number;
  /** Pieces it would have sold more (or fewer), were that one thing as it is elsewhere. */
  readonly missed: Readonly<Partial<Record<PullFactor, number>>>;
};

export type GoodCustom = {
  readonly units: number;
  readonly cents: number;
  /** In pieces, by what it was. */
  readonly missed: Readonly<Partial<Record<PullFactor, number>>>;
  /** As it was when it last made a difference. */
  readonly spot: number;
  readonly price: number;
  readonly askedCents: number;
};
export type SellerCustom = Readonly<Record<string, GoodCustom>>;
type Pages = Readonly<Record<string, Readonly<Record<string, SellerCustom>>>>;
type WithCustom = WorldProjection & { readonly customBook?: Pages };

const DAY_MS = 86_400_000;
const DAYS_KEPT = 4;
const round = (value: number): number => Math.round(value * 100) / 100;

/** A seller as their account is named: a firm's own, or a resident's stall. */
export const sellerOf = (offer: {
  readonly sellerId: string;
  readonly sellerAccount?: { readonly id: string } | undefined;
}): string => offer.sellerAccount?.id ?? offer.sellerId;

export function withCustom(
  w: WorldProjection,
  { at, servings, pulls = [] }: PassersByServedPayload,
): WorldProjection {
  if (servings.length === 0 && pulls.length === 0) return w;
  const pages = (w as WithCustom).customBook ?? {};
  const day = String(Math.floor(at / DAY_MS));
  const page: Record<string, SellerCustom> = { ...pages[day] };
  const note = (offerId: string, change: (before: GoodCustom) => GoodCustom) => {
    const offer = w.residentCommerce?.offers[offerId];
    if (offer === undefined) return;
    const seller = sellerOf(offer);
    const goods = page[seller] ?? {};
    const before = goods[offer.commodity] ?? {
      units: 0,
      cents: 0,
      missed: {},
      spot: 1,
      price: 1,
      askedCents: offer.unitPrice,
    };
    page[seller] = { ...goods, [offer.commodity]: change(before) };
  };
  for (const { offerId, quantity, amount } of servings)
    note(offerId, (before) => ({
      ...before,
      units: before.units + quantity,
      cents: before.cents + amount,
    }));
  for (const { offerId, spot, price, missed } of pulls)
    note(offerId, (before) => {
      const all: Partial<Record<PullFactor, number>> = { ...before.missed };
      for (const [factor, units] of Object.entries(missed) as [PullFactor, number][])
        all[factor] = round((all[factor] ?? 0) + units);
      const askedCents = w.residentCommerce!.offers[offerId]!.unitPrice;
      return {
        ...before,
        missed: all,
        ...(missed.spot === undefined ? {} : { spot }),
        ...(missed.price === undefined ? {} : { price }),
        askedCents,
      };
    });
  const kept = Object.entries({ ...pages, [day]: page }).filter(
    ([key]) => Number(key) > Number(day) - DAYS_KEPT,
  );
  return { ...w, customBook: Object.fromEntries(kept) } as WithCustom;
}

/** What came of each good of a seller with whoever came by, from `fromDay` up to but not `toDay`. */
export function customBetween(
  w: WorldProjection,
  seller: string,
  fromDay: number,
  toDay: number,
): SellerCustom {
  const sum: Record<string, GoodCustom> = {};
  for (const [day, page] of Object.entries((w as WithCustom).customBook ?? {}).sort(
    ([a], [b]) => Number(a) - Number(b),
  )) {
    if (Number(day) < fromDay || Number(day) >= toDay) continue;
    for (const [good, one] of Object.entries(page[seller] ?? {})) {
      const before = sum[good];
      const missed: Partial<Record<PullFactor, number>> = { ...before?.missed };
      for (const [factor, units] of Object.entries(one.missed) as [PullFactor, number][])
        missed[factor] = round((missed[factor] ?? 0) + units);
      sum[good] = {
        ...one,
        spot: one.missed.spot === undefined ? (before?.spot ?? one.spot) : one.spot,
        price: one.missed.price === undefined ? (before?.price ?? one.price) : one.price,
        units: (before?.units ?? 0) + one.units,
        cents: (before?.cents ?? 0) + one.cents,
        missed,
      };
    }
  }
  return sum;
}
