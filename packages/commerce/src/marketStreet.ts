import { tradeFactsEqual } from './factsEqual';

/**
 * market-street-v1. What makes a town's commercial life readable the way a real street is: an
 * offer may name the place it is sold at and be served there (a meal eaten at the table), and the
 * buyer of a completed order may say what they think of it, once, in their own words, with their
 * own 1-5 stars; the seller may answer once. Code keeps the facts (who really bought what from
 * whom, the register line that records it) and the counts of reviews at each star level. It never
 * scores, averages, ranks or recommends; every list is by time.
 */
export const MARKET_STREET_POLICY = {
  version: 'market-street-v1',
  /** A review's text, the reviewer's own words. */
  maxReviewChars: 1000,
  /** The seller's one public reply. */
  maxReplyChars: 500,
} as const;
export type MarketStreetPolicy = {
  readonly version: 'market-street-v1';
  readonly maxReviewChars: number;
  readonly maxReplyChars: number;
};
export function assertMarketStreetPolicy(p: MarketStreetPolicy) {
  if (
    p.version !== MARKET_STREET_POLICY.version ||
    [p.maxReviewChars, p.maxReplyChars].some((n) => !Number.isSafeInteger(n) || n < 1)
  )
    throw new Error('invalid-market-street-policy');
}

export type MarketReview = {
  /** `review-N`, numbered in the order reviews were posted; it never changes. */
  readonly id: string;
  readonly n: number;
  readonly orderId: string;
  /** The public commerce register line (`commerce-N`) recording that this order was completed. */
  readonly registerLineId: string;
  readonly reviewerId: string;
  readonly sellerId: string;
  /** What was bought: the offer, its kind and its good (or `service`), and where it was sold. */
  readonly offerId: string;
  readonly kind: 'goods' | 'service';
  readonly commodity: string;
  readonly placeId?: string;
  /** The reviewer's own stars, when they gave any. */
  readonly stars?: 1 | 2 | 3 | 4 | 5;
  readonly content: string;
  readonly at: number;
  readonly reply?: { readonly content: string; readonly at: number };
};
/** Per seller: their reviews by number, oldest first, and how many sit at each star level. */
export type SellerReviews = {
  readonly reviews: readonly number[];
  /** Index 0 is one star, index 4 five stars. */
  readonly stars: readonly [number, number, number, number, number];
  readonly withoutStars: number;
};
export type MarketStreetState = {
  readonly policy: MarketStreetPolicy;
  readonly reviews: Readonly<Record<string, MarketReview>>;
  readonly totalReviews: number;
  readonly reviewByOrder: Readonly<Record<string, string>>;
  readonly bySeller: Readonly<Record<string, SellerReviews>>;
  /** Active offers in the order they were published, so a catalog read is newest first. */
  readonly listed: readonly string[];
  /** Active offers per seller, oldest first. */
  readonly sellerOffers: Readonly<Record<string, readonly string[]>>;
};
export function emptyMarketStreet(policy: MarketStreetPolicy): MarketStreetState {
  assertMarketStreetPolicy(policy);
  return {
    policy,
    reviews: {},
    totalReviews: 0,
    reviewByOrder: {},
    bySeller: {},
    listed: [],
    sellerOffers: {},
  };
}
const NO_REVIEWS: SellerReviews = { reviews: [], stars: [0, 0, 0, 0, 0], withoutStars: 0 };
export const reviewId = (n: number) => `review-${n}`;

export function applyMarketReviewPosted(
  m: MarketStreetState,
  review: MarketReview,
): MarketStreetState {
  if (
    review.n !== m.totalReviews + 1 ||
    review.id !== reviewId(review.n) ||
    Object.hasOwn(m.reviewByOrder, review.orderId) ||
    review.reply !== undefined
  )
    throw new Error('invalid-market-review');
  const seller = m.bySeller[review.sellerId] ?? NO_REVIEWS;
  const stars = [...seller.stars] as [number, number, number, number, number];
  if (review.stars !== undefined) stars[review.stars - 1]! += 1;
  return {
    ...m,
    reviews: { ...m.reviews, [review.id]: review },
    totalReviews: review.n,
    reviewByOrder: { ...m.reviewByOrder, [review.orderId]: review.id },
    bySeller: {
      ...m.bySeller,
      [review.sellerId]: {
        reviews: [...seller.reviews, review.n],
        stars,
        withoutStars: seller.withoutStars + (review.stars === undefined ? 1 : 0),
      },
    },
  };
}
export function applyMarketReviewReplied(
  m: MarketStreetState,
  review: MarketReview,
): MarketStreetState {
  const old = m.reviews[review.id];
  const { reply, ...rest } = review;
  if (!old || old.reply !== undefined || !reply || !tradeFactsEqual(old, rest))
    throw new Error('invalid-market-review-reply');
  return { ...m, reviews: { ...m.reviews, [review.id]: review } };
}
/** Keeps the active-offer indexes in step with one offer change. */
export function indexMarketOffer(
  m: MarketStreetState,
  offer: { id: string; sellerId: string; active: boolean },
  wasActive: boolean,
): MarketStreetState {
  if (offer.active === wasActive) return m;
  const own = m.sellerOffers[offer.sellerId] ?? [];
  return offer.active
    ? {
        ...m,
        listed: [...m.listed, offer.id],
        sellerOffers: { ...m.sellerOffers, [offer.sellerId]: [...own, offer.id] },
      }
    : {
        ...m,
        listed: m.listed.filter((id) => id !== offer.id),
        sellerOffers: { ...m.sellerOffers, [offer.sellerId]: own.filter((id) => id !== offer.id) },
      };
}
