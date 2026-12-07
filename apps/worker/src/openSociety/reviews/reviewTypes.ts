import type {
  AttestedReview as DomainReview,
  AttestedReviewReply as DomainReply,
  ReviewEvent as DomainReviewEvent,
  ReviewStarBand as DomainStarBand,
} from '@aivilization/information';
import type { FactRef, FactRefKind } from '../facts/factRef';

/**
 * Stage 2 unified reviews (`attested-reviews-v1`). The domain types and pure decisions live in
 * `@aivilization/information`; this module re-exports them and keeps the worker-side read/write
 * port signatures plus the `FactRef`-typed aliases. One review record per (fact, author); the fact
 * is resolved by the single resolver in `facts/factRef.ts`.
 *
 * Evidence level: `脚本`.
 */
export {
  ATTESTED_REVIEW_LIMITS,
  ATTESTED_REVIEWS_POLICY_VERSION,
  REVIEW_STAR_BANDS,
  REVIEWED_FACT_KINDS,
  applyReviewEvent,
  bandCounts,
  compareReviews,
  decideAttachReview,
  decideReplyReview,
  emptyReviewStore,
  factKey,
  isReviewStarBand,
  replyOf,
  reviewById,
  reviewKey,
  reviewNumber,
  reviewsOfAuthor,
  reviewsOfFact,
  reviewsOfSubject,
} from '@aivilization/information';
export type {
  AttachReviewInput,
  AttestedReview,
  AttestedReviewReply,
  ReplyReviewInput,
  ResolvedReviewFact,
  ReviewBandCounts,
  ReviewDecision,
  ReviewEvent,
  ReviewedFact,
  ReviewedFactKind,
  ReviewStarBand,
  ReviewStoreState,
} from '@aivilization/information';

export type ReviewFactKind = FactRefKind;
export type ReviewFact = FactRef;

/**
 * Read port: every query that renders reviews takes this port, so the market, the reviews app and
 * the work app see the same record (same ID and revision). `listByFact` is the one that lets
 * several apps show one record; `listBySubject` only lists, never ranks.
 */
export type ReviewReadPort = {
  readonly get: (reviewId: string) => DomainReview | undefined;
  readonly listByFact: (fact: FactRef) => readonly DomainReview[];
  readonly listBySubject: (subjectId: string) => readonly DomainReview[];
  readonly replyOf: (reviewId: string) => DomainReply | undefined;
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
    /** Derived from the fact resolver when omitted; supplied only to cross-check. */
    readonly subjectId?: string;
    readonly text: string;
    readonly stars?: DomainStarBand;
    readonly at: number;
    readonly requestId: string;
  }) =>
    | { readonly accepted: true; readonly event?: DomainReviewEvent }
    | { readonly accepted: false; readonly reason: string };
  readonly reply: (input: {
    readonly reviewId: string;
    readonly authorId: string;
    readonly text: string;
    readonly at: number;
    readonly requestId: string;
  }) =>
    | { readonly accepted: true; readonly event?: DomainReviewEvent }
    | { readonly accepted: false; readonly reason: string };
};
