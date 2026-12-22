/**
 * attested-reviews-v1: one authoritative review record per (fact, author).
 *
 * The fact is a reference to an existing authoritative record (an order, an employment fact, a
 * medical charge, a public office act, a court ruling or a public registration). This module never
 * reads another domain and never copies the source record: the application adapter resolves the
 * fact through the one `FactRef` resolver and passes only the already-vetted resolution in. The
 * review text is the author's own words and is kept verbatim.
 *
 * Stars are optional and author-supplied. The only aggregate this module computes is how many
 * reviews gave each band, never an average, score, rank or recommendation.
 *
 * Evidence level: `脚本`.
 */

import { refusal } from '@aivilization/sim-core';
export const ATTESTED_REVIEWS_POLICY_VERSION = 'attested-reviews-v1';

/** The record families a public statement may be attached to. */
export const REVIEWED_FACT_KINDS = [
  'order',
  'employment',
  'medical',
  'office-act',
  'ruling',
  'registry',
] as const;
export type ReviewedFactKind = (typeof REVIEWED_FACT_KINDS)[number];

export type ReviewedFact = {
  readonly kind: ReviewedFactKind;
  /** The ID of the existing authoritative record; this module never mints one. */
  readonly sourceId: string;
};

export const REVIEW_STAR_BANDS = [1, 2, 3, 4, 5] as const;
export type ReviewStarBand = (typeof REVIEW_STAR_BANDS)[number];

/** Text bounds are repository choices, not measurements; the manifest policy is version-only. */
export const ATTESTED_REVIEW_LIMITS = {
  maxReviewChars: 1000,
  maxReplyChars: 500,
} as const;

export type AttestedReview = {
  /** `attested-review-N`, numbered in commit order; it never changes. */
  readonly id: string;
  readonly fact: ReviewedFact;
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

export type ReviewStoreState = {
  readonly version: typeof ATTESTED_REVIEWS_POLICY_VERSION;
  readonly reviews: Readonly<Record<string, AttestedReview>>;
  readonly replies: Readonly<Record<string, AttestedReviewReply>>;
};

export const emptyReviewStore = (): ReviewStoreState => ({
  version: ATTESTED_REVIEWS_POLICY_VERSION,
  reviews: {},
  replies: {},
});

/** One record per (fact, author): the domain's primary key. */
export function reviewKey(fact: ReviewedFact, authorId: string): string {
  return `${fact.kind}|${fact.sourceId}|${authorId}`;
}

export function factKey(fact: ReviewedFact): string {
  return `${fact.kind}|${fact.sourceId}`;
}

const REVIEW_ID = /^attested-review-([1-9][0-9]{0,15})$/u;
/** The numeric part of a review ID, or 0 for anything else (used only for deterministic order). */
export function reviewNumber(id: string): number {
  const m = REVIEW_ID.exec(id);
  return m ? Number(m[1]) : 0;
}

/** Newest first; at the same instant, ascending numeric review number. */
export function compareReviews(
  a: { readonly at: number; readonly id: string },
  b: { readonly at: number; readonly id: string },
): number {
  return b.at - a.at || reviewNumber(a.id) - reviewNumber(b.id) || a.id.localeCompare(b.id);
}

/** Per-band counts only (D5/D6): the shape any app may render; no average is computable here. */
export type ReviewBandCounts = Readonly<Record<ReviewStarBand, number>> & {
  readonly total: number;
};

export function bandCounts(reviews: readonly AttestedReview[]): ReviewBandCounts {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, total: reviews.length };
  for (const review of reviews) if (review.stars !== undefined) counts[review.stars] += 1;
  return counts;
}

/** The bands a review may cite; `0` or `6` are refused by the domain, not clamped here. */
export function isReviewStarBand(value: unknown): value is ReviewStarBand {
  return typeof value === 'number' && (REVIEW_STAR_BANDS as readonly number[]).includes(value);
}

export function reviewsOfFact(
  state: ReviewStoreState,
  fact: ReviewedFact,
): readonly AttestedReview[] {
  const key = factKey(fact);
  return Object.values(state.reviews)
    .filter((review) => factKey(review.fact) === key)
    .sort(compareReviews);
}

export function reviewsOfSubject(
  state: ReviewStoreState,
  subjectId: string,
): readonly AttestedReview[] {
  return Object.values(state.reviews)
    .filter((review) => review.subjectId === subjectId)
    .sort(compareReviews);
}

export function reviewsOfAuthor(
  state: ReviewStoreState,
  authorId: string,
): readonly AttestedReview[] {
  return Object.values(state.reviews)
    .filter((review) => review.authorId === authorId)
    .sort(compareReviews);
}

export function reviewById(state: ReviewStoreState, id: string): AttestedReview | undefined {
  return Object.values(state.reviews).find((review) => review.id === id);
}

export function replyOf(
  state: ReviewStoreState,
  reviewId: string,
): AttestedReviewReply | undefined {
  return state.replies[reviewId];
}

/** What the application adapter has already verified about one fact. */
export type ResolvedReviewFact = {
  readonly fact: ReviewedFact;
  /** The party the author would be reviewing; never the author. */
  readonly subjectId: string;
  readonly occurredAt: number;
  readonly canAttach: boolean;
};

export type AttachReviewInput = {
  readonly fact: ReviewedFact;
  readonly authorId: string;
  readonly text: string;
  readonly at: number;
  readonly stars?: number;
  readonly resolution: ResolvedReviewFact;
};

export type ReplyReviewInput = {
  readonly reviewId: string;
  readonly authorId: string;
  readonly text: string;
  readonly at: number;
  /**
   * Additional repliers the owning fact authorizes besides the subject (for an office act, the
   * office's current holder). The adapter computes this from the world; the domain still refuses
   * everyone else.
   */
  readonly additionalReplierIds?: readonly string[];
};

export type ReviewEvent =
  | { readonly type: 'AttestedReviewPosted'; readonly review: AttestedReview }
  | { readonly type: 'AttestedReviewReplied'; readonly reply: AttestedReviewReply };

export type ReviewDecision =
  | { readonly accepted: true; readonly event: ReviewEvent }
  | { readonly accepted: false; readonly reason: string };

const validText = (text: string, max: number) =>
  text.trim().length > 0 && text.length <= max && !text.includes('\u0000');
const validAt = (at: number) => Number.isSafeInteger(at) && at >= 0;

function nextReviewId(state: ReviewStoreState): string {
  let max = 0;
  for (const review of Object.values(state.reviews)) max = Math.max(max, reviewNumber(review.id));
  return `attested-review-${max + 1}`;
}

/**
 * The domain decision: the adapter has already resolved the fact and checked that this viewer can
 * attach. A missing/duplicate review, a self-review or an invalid text/stars value is a refusal.
 */
export function decideAttachReview(
  state: ReviewStoreState,
  input: AttachReviewInput,
): ReviewDecision {
  const { fact, authorId, text, at, stars, resolution } = input;
  if (
    !resolution.canAttach ||
    resolution.fact.kind !== fact.kind ||
    resolution.fact.sourceId !== fact.sourceId
  )
    return { accepted: false, reason: refusal('review-fact-not-reviewable') };
  if (resolution.subjectId === authorId)
    return { accepted: false, reason: refusal('review-fact-not-reviewable') };
  if (!validAt(at)) return { accepted: false, reason: 'invalid-review-time' };
  if (Object.hasOwn(state.reviews, reviewKey(fact, authorId)))
    return { accepted: false, reason: 'review-already-attached' };
  if (stars !== undefined && !isReviewStarBand(stars))
    return { accepted: false, reason: 'stars-must-be-1-to-5' };
  if (!validText(text, ATTESTED_REVIEW_LIMITS.maxReviewChars))
    return { accepted: false, reason: 'review-text-required-within-limit' };
  const review: AttestedReview = {
    id: nextReviewId(state),
    fact: { kind: fact.kind, sourceId: fact.sourceId },
    authorId,
    subjectId: resolution.subjectId,
    at,
    revision: 1,
    text,
    ...(stars === undefined ? {} : { stars }),
  };
  return { accepted: true, event: { type: 'AttestedReviewPosted', review } };
}

/** The reviewed party, or an explicitly authorized replier, answers once. */
export function decideReplyReview(
  state: ReviewStoreState,
  input: ReplyReviewInput,
): ReviewDecision {
  const review = reviewById(state, input.reviewId);
  if (!review) return { accepted: false, reason: 'review-not-found' };
  const allowed =
    input.authorId === review.subjectId ||
    (input.additionalReplierIds?.includes(input.authorId) ?? false);
  if (!allowed) return { accepted: false, reason: 'only-the-reviewed-party-may-reply' };
  if (input.authorId === review.authorId)
    return { accepted: false, reason: 'only-the-reviewed-party-may-reply' };
  if (Object.hasOwn(state.replies, review.id))
    return { accepted: false, reason: 'review-already-replied' };
  if (!validAt(input.at)) return { accepted: false, reason: 'invalid-review-time' };
  if (!validText(input.text, ATTESTED_REVIEW_LIMITS.maxReplyChars))
    return { accepted: false, reason: 'reply-text-required-within-limit' };
  return {
    accepted: true,
    event: {
      type: 'AttestedReviewReplied',
      reply: {
        reviewId: review.id,
        authorId: input.authorId,
        at: input.at,
        revision: 1,
        text: input.text,
      },
    },
  };
}

/** Structural event application; every business decision is already recorded in the event. */
export function applyReviewEvent(state: ReviewStoreState, event: ReviewEvent): ReviewStoreState {
  if (state.version !== ATTESTED_REVIEWS_POLICY_VERSION)
    throw new Error('invalid-review-store-version');
  if (event.type === 'AttestedReviewPosted') {
    const review = event.review;
    if (
      review.revision !== 1 ||
      review.id !== nextReviewId(state) ||
      review.authorId === review.subjectId ||
      (review.stars !== undefined && !isReviewStarBand(review.stars)) ||
      !validText(review.text, ATTESTED_REVIEW_LIMITS.maxReviewChars) ||
      Object.hasOwn(state.reviews, reviewKey(review.fact, review.authorId))
    )
      throw new Error('invalid-attested-review');
    return {
      ...state,
      reviews: { ...state.reviews, [reviewKey(review.fact, review.authorId)]: review },
    };
  }
  const reply = event.reply;
  const review = reviewById(state, reply.reviewId);
  if (
    !review ||
    reply.revision !== 1 ||
    Object.hasOwn(state.replies, reply.reviewId) ||
    !validText(reply.text, ATTESTED_REVIEW_LIMITS.maxReplyChars)
  )
    throw new Error('invalid-attested-review-reply');
  return { ...state, replies: { ...state.replies, [reply.reviewId]: reply } };
}
