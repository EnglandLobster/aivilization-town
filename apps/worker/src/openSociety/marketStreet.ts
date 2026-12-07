import type { MarketReview, Offer } from '@aivilization/commerce';
import { reviewNumber, reviewsOfSubject } from '@aivilization/information';
import { numberArg, stringArg, ToolRefusal } from './arguments';
import { commerceRegistryPage, placeReadEffects, residentCommerceLines } from './publicRegistries';
import {
  bandCountsOf,
  marketBandCounts,
  marketReviewPage,
  reviewEntries,
  wholeTownReviewPage,
} from './reviews/reviewAdapters';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

/**
 * market-street-v1 reads: the offer catalog, a seller's storefront and the reviews. Everything is
 * listed by time, newest first; nothing is scored, averaged, ranked or recommended. The only
 * computed figure is how many reviews sit at each star level, as their reviewers gave them.
 */
export const MARKET_READ_LIMITS = {
  /** Literal excerpt of an offer's terms in a list; `town offers read --id` has the whole text. */
  descriptionExcerptChars: 300,
  storefrontOffers: 10,
  storefrontLines: 5,
  storefrontReviews: 5,
  reviewsPage: 10,
} as const;

const NOTE =
  'Newest first. A review is the buyer’s own words about an order the commerce register records as completed (its line is cited); a reply is the seller’s. Stars are the reviewer’s own; the counts say how many reviews gave each level and nothing is averaged, scored or ranked. What to make of it is yours.';

function offerEntry(o: Offer) {
  const excerpt = o.description.slice(0, MARKET_READ_LIMITS.descriptionExcerptChars);
  return {
    id: o.id,
    sellerId: o.sellerId,
    kind: o.kind,
    commodity: o.commodity,
    descriptionExcerpt: excerpt,
    descriptionTruncated: excerpt.length < o.description.length,
    unitPrice: o.unitPrice,
    maxQuantity: o.maxQuantity,
    revision: o.revision,
    at: o.at,
    ...(o.deliveryMode === undefined ? {} : { deliveryMode: o.deliveryMode }),
    ...(o.placeId === undefined ? {} : { placeId: o.placeId }),
    ...(o.servedOnSite ? { servedOnSite: true } : {}),
  };
}
/** Plain filters of `offers.list`; a query is a case-insensitive substring of good or terms. */
export function offerFilter(args: Readonly<Record<string, unknown>>) {
  const kind = stringArg(args, 'kind'),
    commodity = stringArg(args, 'commodity'),
    placeId = stringArg(args, 'placeId'),
    query = stringArg(args, 'query').toLowerCase();
  return (o: Offer) =>
    (!kind || o.kind === kind) &&
    (!commodity || o.commodity === commodity) &&
    (!placeId || o.placeId === placeId) &&
    (!query ||
      o.commodity.toLowerCase().includes(query) ||
      o.description.toLowerCase().includes(query));
}
function newestFirst<T>(ids: readonly T[], args: Readonly<Record<string, unknown>>, max: number) {
  const offset = numberArg(args, 'offset');
  const limit = Math.min(numberArg(args, 'limit', Math.min(10, max)), max);
  const items: T[] = [];
  for (let i = ids.length - 1 - offset; i >= 0 && items.length < limit; i--) items.push(ids[i]!);
  return {
    items,
    total: ids.length,
    nextOffset: offset + limit < ids.length ? offset + limit : null,
  };
}

/**
 * `town offers list` under market-street-v1: active offers, newest first, filtered by seller, kind,
 * good, place or a plain substring. O(the seller's active offers) with --seller-id, otherwise
 * O(active offers in town), like the listing it replaces.
 */
export function marketOfferCatalog(
  state: OpenSocietyState,
  args: Readonly<Record<string, unknown>>,
) {
  const s = state.world.residentCommerce!;
  const m = s.market!;
  const sellerId = stringArg(args, 'sellerId');
  const ids = sellerId ? (m.sellerOffers[sellerId] ?? []) : m.listed;
  const keep = offerFilter(args);
  const matching = ids.filter((id) => keep(s.offers[id]!));
  const page = newestFirst(matching, args, 30);
  return {
    ...page,
    items: page.items.map((id) => offerEntry(s.offers[id]!)),
    note: 'Active offers, newest first. Terms are the seller’s own; readWith reads the whole offer.',
    readWith: 'town offers read --id ID',
  };
}

function reviewEntry(r: MarketReview) {
  return {
    id: r.id,
    reviewerId: r.reviewerId,
    sellerId: r.sellerId,
    orderId: r.orderId,
    registerLineId: r.registerLineId,
    offerId: r.offerId,
    kind: r.kind,
    commodity: r.commodity,
    ...(r.placeId === undefined ? {} : { placeId: r.placeId }),
    ...(r.stars === undefined ? {} : { stars: r.stars }),
    content: r.content,
    at: r.at,
    reply: r.reply ?? null,
  };
}
function starCounts(state: OpenSocietyState, sellerId: string) {
  const own = state.world.residentCommerce!.market!.bySeller[sellerId];
  const [one, two, three, four, five] = own?.stars ?? [0, 0, 0, 0, 0];
  return {
    total: own?.reviews.length ?? 0,
    perStarLevel: { '1': one, '2': two, '3': three, '4': four, '5': five },
    withoutStars: own?.withoutStars ?? 0,
  };
}
const reviewsOf = (state: OpenSocietyState, sellerId: string) =>
  state.world.residentCommerce!.market!.bySeller[sellerId]?.reviews ?? [];

/** `town offers storefront` and `town orders reviews`: O(page) reads. */
export function executeMarketRead(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): { readonly data: unknown; readonly effects: OpenSocietyEffects } {
  const s = state.world.residentCommerce;
  const m = s?.market;
  if (!s || !m) throw new ToolRefusal('market-street-not-enabled');
  const sellerId = stringArg(args, 'sellerId');
  const review = (n: number) => reviewEntry(m.reviews[`review-${n}`]!);
  const own = sellerId === actorId ? placeReadEffects(state, actorId, 'reviews-of-me') : {};
  if (name === 'offers.storefront') {
    if (!sellerId) throw new ToolRefusal('seller-id-required');
    const offers = newestFirst(
      m.sellerOffers[sellerId] ?? [],
      {},
      MARKET_READ_LIMITS.storefrontOffers,
    );
    const places = new Map<string, number>();
    for (const id of m.sellerOffers[sellerId] ?? []) {
      const placeId = s.offers[id]!.placeId;
      if (placeId !== undefined) places.set(placeId, (places.get(placeId) ?? 0) + 1);
    }
    const legacyReviews = newestFirst(
      reviewsOf(state, sellerId),
      args,
      MARKET_READ_LIMITS.storefrontReviews,
    );
    const unified =
      state.attestedReviews !== undefined
        ? marketReviewPage(state, actorId, sellerId, args, MARKET_READ_LIMITS.storefrontReviews)
        : undefined;
    const bands =
      state.attestedReviews !== undefined ? marketBandCounts(state, sellerId) : undefined;
    const registries = state.publicRegistries;
    // D7: the storefront is a public shopfront, never a back door into another seller's raw orders.
    // The seller sees their own lines; everyone else sees the same authorized, anonymous register
    // page as orders.registry, with no per-seller filter or per-seller count.
    const d7 = state.cityLedgers !== undefined;
    const lines = registries
      ? d7
        ? commerceRegistryPage(state, actorId, {
            ...(sellerId === actorId ? { residentId: sellerId } : {}),
            limit: MARKET_READ_LIMITS.storefrontLines,
            anonymize: true,
          })
        : residentCommerceLines(registries, sellerId, MARKET_READ_LIMITS.storefrontLines)
      : { items: [], total: 0 };
    return {
      data: {
        sellerId,
        offers: {
          items: offers.items.map((id) => offerEntry(s.offers[id]!)),
          total: offers.total,
          more: offers.nextOffset === null ? null : `town offers list --seller-id ${sellerId}`,
        },
        placesOfSale: [...places].map(([placeId, activeOffers]) => ({ placeId, activeOffers })),
        commerceRegister: {
          items: lines.items,
          total: lines.total,
          more:
            lines.total > lines.items.length
              ? d7 && sellerId !== actorId
                ? 'town orders registry'
                : `town orders registry --resident-id ${sellerId}`
              : null,
        },
        reviews: unified ?? { ...legacyReviews, items: legacyReviews.items.map(review) },
        stars: bands?.stars ?? starCounts(state, sellerId),
        ...(bands ? { bandCounts: bands.bandCounts } : {}),
        note: NOTE,
      },
      effects: own,
    };
  }
  // orders.reviews: a seller's, or the whole town's.
  if (sellerId) {
    const page = newestFirst(reviewsOf(state, sellerId), args, MARKET_READ_LIMITS.reviewsPage);
    const unified =
      state.attestedReviews !== undefined
        ? marketReviewPage(state, actorId, sellerId, args, MARKET_READ_LIMITS.reviewsPage)
        : undefined;
    const bands =
      state.attestedReviews !== undefined ? marketBandCounts(state, sellerId) : undefined;
    return {
      data: {
        sellerId,
        ...(unified ?? { ...page, items: page.items.map(review) }),
        stars: bands?.stars ?? starCounts(state, sellerId),
        ...(bands ? { bandCounts: bands.bandCounts } : {}),
        note: NOTE,
      },
      effects: own,
    };
  }
  if (state.attestedReviews !== undefined) {
    const all = reviewEntries(state, actorId);
    return {
      data: {
        ...wholeTownReviewPage(state, actorId, args, MARKET_READ_LIMITS.reviewsPage),
        bandCounts: bandCountsOf(all),
        note: NOTE,
      },
      effects: placeReadEffects(state, actorId, 'reviews'),
    };
  }
  const offset = numberArg(args, 'offset');
  const limit = Math.min(
    numberArg(args, 'limit', MARKET_READ_LIMITS.reviewsPage),
    MARKET_READ_LIMITS.reviewsPage,
  );
  const items = [];
  for (let n = m.totalReviews - offset; n >= 1 && items.length < limit; n--) items.push(review(n));
  return {
    data: {
      items,
      total: m.totalReviews,
      nextOffset: offset + limit < m.totalReviews ? offset + limit : null,
      note: NOTE,
    },
    effects: placeReadEffects(state, actorId, 'reviews'),
  };
}

/**
 * The reviews of my own sales posted since I last read them, newest first: addressed to me, so they
 * are shown when I wake. They do not wake me: nothing in a review waits on me.
 *
 * With `attested-reviews-v1` on, the same list also carries the unified reviews about this resident
 * (they are the same kind of addressed fact); the legacy `market-street-v1` records stay where they
 * are and are never copied. The cursor is one count over the merged list, so the old town keeps its
 * exact legacy order and digits.
 */
export function newReviewsOfMe(
  state: OpenSocietyState,
  actorId: string,
  limit: number,
): readonly { readonly id: string; readonly at: number }[] {
  const m = state.world.residentCommerce?.market;
  const r = state.publicRegistries;
  if (!m || !r) return [];
  const own = m.bySeller[actorId]?.reviews ?? [];
  const legacy = own
    .map((id) => m.reviews[`review-${id}`]!)
    .filter((review) => review !== undefined);
  if (state.reviews === undefined) {
    const seen = r.cursors[actorId]?.['reviews-of-me'] ?? 0;
    const out: MarketReview[] = [];
    for (let i = own.length - 1; i >= seen && out.length < limit; i--)
      out.push(m.reviews[`review-${own[i]!}`]!);
    return out;
  }
  // Unread first, in commit order (legacy records were committed before unified ones; each store
  // numbers its records monotonically). Only after selecting the unread set do we apply the display
  // order, so review 10 arriving at the same instant as review 9 is not skipped by a count cursor.
  const commitOrder = [
    ...legacy.map((review) => ({
      id: review.id,
      at: review.at,
      order: Number.parseInt(review.id.replace(/^review-/u, ''), 10) || 0,
    })),
    ...reviewsOfSubject(state.reviews, actorId)
      .map((review) => ({ id: review.id, at: review.at, order: reviewNumber(review.id) }))
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id, 'en')),
  ];
  const seen = r.cursors[actorId]?.['reviews-of-me'] ?? 0;
  return commitOrder
    .slice(seen)
    .sort((a, b) => b.at - a.at || a.order - b.order || a.id.localeCompare(b.id, 'en'))
    .slice(0, limit);
}
