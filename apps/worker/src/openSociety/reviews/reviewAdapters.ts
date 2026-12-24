import {
  compareReviews,
  type AttestedReview,
  type ReviewStarBand,
} from '@aivilization/information';
import { projectFactRef, type FactRef, type FactRefPublicProjection } from '../facts/factRef';
import { resolveReviewFact } from '../facts/factResolvers';
import type { OpenSocietyState } from '../types';

/** Reviews as they are read: newest first, and how many gave each number of stars. */

export type ReviewEntry = {
  readonly id: string;
  readonly source: 'attested-reviews-v1';
  readonly fact: FactRefPublicProjection;
  readonly authorId: string;
  readonly subjectId: string;
  readonly at: number;
  readonly revision: number;
  readonly content: string;
  readonly stars?: ReviewStarBand;
};

function emptyFact(fact: FactRef, at: number): FactRefPublicProjection {
  return { kind: fact.kind, sourceId: fact.sourceId, parties: [], occurredAt: at, fields: {} };
}

function attestedEntry(
  state: OpenSocietyState,
  review: AttestedReview,
  viewerId: string,
): ReviewEntry {
  const resolution = resolveReviewFact(state, review.fact, viewerId);
  return {
    id: review.id,
    source: 'attested-reviews-v1',
    fact: resolution ? projectFactRef(resolution, viewerId) : emptyFact(review.fact, review.at),
    authorId: review.authorId,
    subjectId: review.subjectId,
    at: review.at,
    revision: review.revision,
    content: review.text,
    ...(review.stars === undefined ? {} : { stars: review.stars }),
  };
}

export function reviewEntries(state: OpenSocietyState, viewerId: string): readonly ReviewEntry[] {
  const attested = Object.values(state.reviews?.reviews ?? {}).map((review) =>
    attestedEntry(state, review, viewerId),
  );
  return [...attested].sort(compareReviews);
}
