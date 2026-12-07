import type { FactRef, FactRefKind } from '../facts/factRef';

/**
 * Stage 2 unified reviews (`attested-reviews-v1`). One review record per (fact, author); the fact
 * is a `FactRef` resolved by the single resolver in `facts/factRef.ts`. The review text is the
 * author's own words and is never rewritten; stars are optional and author-supplied. Only per-band
 * counts may be shown, never an average, score or ranking.
 *
 * Wave 0 fixes the store shape and the read/write port signatures; Track T3 fills the domain
 * decision in `@aivilization/information` and the tool adapters.
 *
 * Evidence level: `脚本`.
 */

export const REVIEW_STAR_BANDS = [1, 2, 3, 4, 5] as const;
export type ReviewStarBand = (typeof REVIEW_STAR_BANDS)[number];

export type AttestedReview = {
  readonly id: string;
  readonly fact: FactRef;
  readonly authorId: string;
  /** The party being reviewed (never the author). */
  readonly subjectId: string;
  readonly at: number;
  readonly revision: number;
  /** The author's own words, kept verbatim. */
  readonly text: string;
  /** Optional, author-supplied; never aggregated into a score. */
  readonly stars?: ReviewStarBand;
};

export type AttestedReviewReply = {
  readonly reviewId: string;
  /** The reviewed party (or the holder in office at the time) and nobody else. */
  readonly authorId: string;
  readonly at: number;
  readonly revision: number;
  readonly text: string;
};

/** One record per (fact, author): the domain's primary key. */
export function reviewKey(fact: FactRef, authorId: string): string {
  return `${fact.kind}|${fact.sourceId}|${authorId}`;
}

/** What a resident's own state keeps: every current review and every reply, keyed as above. */
export type ReviewStoreState = {
  readonly version: 'attested-reviews-v1';
  readonly reviews: Readonly<Record<string, AttestedReview>>;
  readonly replies: Readonly<Record<string, AttestedReviewReply>>;
};

export const emptyReviewStore = (): ReviewStoreState => ({
  version: 'attested-reviews-v1',
  reviews: {},
  replies: {},
});

/** Per-band counts only (D5/D6): the shape any app may render; no average is computable here. */
export type ReviewBandCounts = Readonly<Record<ReviewStarBand, number>> & {
  readonly total: number;
};

export function bandCounts(reviews: readonly AttestedReview[]): ReviewBandCounts {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, total: reviews.length };
  for (const review of reviews) if (review.stars !== undefined) counts[review.stars] += 1;
  return counts;
}

/**
 * Read port: every query that renders reviews takes this port, so the market, the reviews app and
 * the work app see the same record (same ID and revision). `listByFact` is the one that lets
 * several apps show one record; `listBySubject` only lists, never ranks.
 */
export type ReviewReadPort = {
  readonly get: (reviewId: string) => AttestedReview | undefined;
  readonly listByFact: (fact: FactRef) => readonly AttestedReview[];
  readonly listBySubject: (subjectId: string) => readonly AttestedReview[];
  readonly replyOf: (reviewId: string) => AttestedReviewReply | undefined;
};

/**
 * Write port: the domain decision in `@aivilization/information` receives an already-resolved fact
 * (`FactRefResolution`) and the author's text. A duplicate (fact, author) is a refusal, and only the
 * reviewed party may reply once; the port itself mints nothing.
 */
export type ReviewWritePort = {
  readonly attach: (input: {
    readonly fact: FactRef;
    readonly authorId: string;
    readonly subjectId: string;
    readonly text: string;
    readonly stars?: ReviewStarBand;
    readonly at: number;
    readonly requestId: string;
  }) => { readonly accepted: true } | { readonly accepted: false; readonly reason: string };
  readonly reply: (input: {
    readonly reviewId: string;
    readonly authorId: string;
    readonly text: string;
    readonly at: number;
    readonly requestId: string;
  }) => { readonly accepted: true } | { readonly accepted: false; readonly reason: string };
};

/** The bands a review may cite; `0` or `6` are refused by the domain, not clamped here. */
export function isReviewStarBand(value: unknown): value is ReviewStarBand {
  return typeof value === 'number' && (REVIEW_STAR_BANDS as readonly number[]).includes(value);
}

export type ReviewFactKind = FactRefKind;
