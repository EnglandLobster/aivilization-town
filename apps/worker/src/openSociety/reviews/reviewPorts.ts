import {
  decideAttachReview,
  decideReplyReview,
  replyOf,
  reviewById,
  reviewsOfAuthor,
  reviewsOfFact,
  reviewsOfSubject,
  type ReviewStoreState,
} from '@aivilization/information';
import type { OpenSocietyState } from '../types';
import type { FactRef } from '../facts/factRef';
import { currentOfficeHolder, resolveReviewFact } from '../facts/factResolvers';
import type { ReviewReadPort, ReviewWritePort } from './reviewTypes';

/**
 * The one authoritative read port over the unified review store. The reviews app, the market and
 * any work view call this so the same review carries the same ID and revision everywhere.
 * Legacy `market-street-v1` reviews are not read here: they live in the commerce projection and are
 * added by the read-only adapter in `reviewAdapters.ts`, never copied.
 */
export function reviewStore(state: OpenSocietyState): ReviewStoreState | undefined {
  return state.reviews;
}

export function reviewReadPort(state: OpenSocietyState): ReviewReadPort | undefined {
  const store = state.reviews;
  if (!store) return undefined;
  return {
    get: (reviewId) => reviewById(store, reviewId),
    listByFact: (fact: FactRef) => reviewsOfFact(store, fact),
    listBySubject: (subjectId) => reviewsOfSubject(store, subjectId),
    replyOf: (reviewId) => replyOf(store, reviewId),
  };
}

/**
 * The one authoritative write port over the unified review store (Wave 2 wiring). It resolves the
 * fact through the same FactRef resolver as `reviews.attach` and applies the same domain decision,
 * so `city.review`, `reviews.attach` and `reviews.reply` write one record with one ID and revision.
 * The event is returned to the caller as an effect; nothing is kept in a second copy.
 */
export function reviewWritePort(state: OpenSocietyState): ReviewWritePort | undefined {
  const store = state.reviews;
  if (!store) return undefined;
  return {
    attach: (input) => {
      const resolution = resolveReviewFact(state, input.fact, input.authorId);
      if (
        !resolution ||
        !resolution.viewerCanAttach ||
        resolution.reviewSubjectId === undefined ||
        (input.subjectId !== undefined && input.subjectId !== resolution.reviewSubjectId)
      )
        return { accepted: false, reason: 'review-fact-not-reviewable' };
      const decision = decideAttachReview(store, {
        fact: input.fact,
        authorId: input.authorId,
        text: input.text,
        at: input.at,
        ...(input.stars === undefined ? {} : { stars: input.stars }),
        resolution: {
          fact: { kind: input.fact.kind, sourceId: input.fact.sourceId },
          subjectId: resolution.reviewSubjectId,
          occurredAt: resolution.occurredAt,
          canAttach: resolution.viewerCanAttach,
        },
      });
      return decision.accepted ? { accepted: true, event: decision.event } : decision;
    },
    reply: (input) => {
      const review = reviewById(store, input.reviewId);
      if (!review) return { accepted: false, reason: 'review-not-found' };
      const additionalReplierIds: string[] = [];
      if (review.fact.kind === 'office-act') {
        const record = state.reviewFacts?.records[`office-act|${review.fact.sourceId}`];
        const office = record?.publicFields.office;
        if (typeof office === 'string') {
          const holder = currentOfficeHolder(state, office);
          if (holder !== undefined) additionalReplierIds.push(holder);
        }
      }
      const decision = decideReplyReview(store, {
        reviewId: input.reviewId,
        authorId: input.authorId,
        text: input.text,
        at: input.at,
        ...(additionalReplierIds.length ? { additionalReplierIds } : {}),
      });
      return decision.accepted ? { accepted: true, event: decision.event } : decision;
    },
  };
}

/**
 * The ports a city-app call uses. They read and write the same store as the review tools: one
 * record, one ID, one revision, and `bandCounts` with no average anywhere.
 */
export function cityAppReviewPorts(state: OpenSocietyState) {
  return { read: reviewReadPort(state), write: reviewWritePort(state) };
}

/**
 * A bounded summary for the city-app facade (Track T4/Wave 2): counts only, never text, scores or
 * rankings. The full record is read on demand through `reviews.list`.
 */
export function reviewsContext(state: OpenSocietyState, actorId: string) {
  const store = state.reviews;
  if (!store) return undefined;
  const mine = reviewsOfAuthor(store, actorId);
  const about = reviewsOfSubject(store, actorId);
  const waiting = new Set(
    about.filter((review) => !replyOf(store, review.id)).map((review) => review.id),
  );
  // An office act also lets the office's current holder answer, even when the act named their
  // predecessor.
  for (const review of Object.values(store.reviews)) {
    if (review.fact.kind !== 'office-act' || replyOf(store, review.id)) continue;
    const office =
      state.reviewFacts?.records[`office-act|${review.fact.sourceId}`]?.publicFields.office;
    if (typeof office === 'string' && currentOfficeHolder(state, office) === actorId)
      waiting.add(review.id);
  }
  return {
    version: store.version,
    yourReviews: mine.length,
    aboutYou: about.length,
    awaitingYourReply: waiting.size,
    readWith: 'town reviews list (yours: --author-id; about you: --subject-id)',
    note: 'Reviews are their authors’ own words. Only how many gave each star level is shown; nothing is averaged, scored, ranked or recommended.',
  };
}
