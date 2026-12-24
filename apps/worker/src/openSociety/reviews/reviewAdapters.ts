import {
  compareReviews,
  factKey,
  type AttestedReview,
  type ReviewBandCounts,
  type ReviewStarBand,
} from '@aivilization/information';
import { numberArg, stringArg, ToolRefusal } from '../arguments';
import {
  FACT_REF_KINDS,
  projectFactRef,
  type FactRef,
  type FactRefPublicProjection,
} from '../facts/factRef';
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

export function bandCountsOf(entries: readonly ReviewEntry[]): ReviewBandCounts {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, total: entries.length };
  for (const entry of entries) if (entry.stars !== undefined) counts[entry.stars] += 1;
  return counts;
}

function page<T>(items: readonly T[], args: Readonly<Record<string, unknown>>, maximum: number) {
  const offset = numberArg(args, 'offset');
  const limit = Math.min(numberArg(args, 'limit', Math.min(10, maximum)), maximum);
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}

type ReviewQuery = {
  readonly reviewId?: string;
  readonly subjectId?: string;
  readonly authorId?: string;
  readonly factKind?: string;
  readonly factSourceId?: string;
};

export function filteredReviewEntries(
  state: OpenSocietyState,
  viewerId: string,
  query: ReviewQuery,
): readonly ReviewEntry[] {
  let entries = reviewEntries(state, viewerId);
  if (query.reviewId !== undefined) entries = entries.filter((e) => e.id === query.reviewId);
  if (query.subjectId !== undefined)
    entries = entries.filter((e) => e.subjectId === query.subjectId);
  if (query.authorId !== undefined) entries = entries.filter((e) => e.authorId === query.authorId);
  if (query.factKind !== undefined || query.factSourceId !== undefined) {
    if (query.factKind === undefined || query.factSourceId === undefined)
      throw new ToolRefusal('review-fact-kind-and-source-required');
    if (!(FACT_REF_KINDS as readonly string[]).includes(query.factKind))
      throw new ToolRefusal('unknown-review-fact-kind');
    entries = entries.filter(
      (e) => e.fact.kind === query.factKind && e.fact.sourceId === query.factSourceId,
    );
  }
  return entries;
}

export function reviewList(
  state: OpenSocietyState,
  actorId: string,
  args: Readonly<Record<string, unknown>>,
) {
  const entries = filteredReviewEntries(state, actorId, {
    ...(args.reviewId === undefined ? {} : { reviewId: stringArg(args, 'reviewId') }),
    ...(args.subjectId === undefined ? {} : { subjectId: stringArg(args, 'subjectId') }),
    ...(args.authorId === undefined ? {} : { authorId: stringArg(args, 'authorId') }),
    ...(args.factKind === undefined ? {} : { factKind: stringArg(args, 'factKind') }),
    ...(args.factSourceId === undefined ? {} : { factSourceId: stringArg(args, 'factSourceId') }),
  });
  const pageResult = page(entries, args, 30);
  return {
    ...pageResult,
    bandCounts: bandCountsOf(entries),
    source: 'attested-reviews-v1',
    note: 'One record per fact and author; the same record appears in every app with the same id and revision. Stars are the authors’ own; only per-level counts are shown. Nothing is averaged, scored, ranked or recommended. A non-party’s fact projection carries no amount, price, wage, illness or private text.',
  };
}

/** The bounded facts a resident could still review, newest first. Only eligible facts are listed. */
export function reviewableFacts(
  state: OpenSocietyState,
  actorId: string,
  args: Readonly<Record<string, unknown>>,
) {
  const kind = stringArg(args, 'kind');
  if (kind && !(FACT_REF_KINDS as readonly string[]).includes(kind))
    throw new ToolRefusal('unknown-review-fact-kind');
  const records = Object.values(state.reviewFacts?.records ?? {})
    .filter((record) => (kind ? record.kind === kind : true))
    .map((record) => {
      const resolution = resolveReviewFact(state, record, actorId);
      if (!resolution?.viewerCanAttach) return undefined;
      const fact: FactRef = { kind: record.kind, sourceId: record.sourceId };
      return {
        kind: record.kind,
        sourceId: record.sourceId,
        parties: record.parties,
        occurredAt: record.occurredAt,
        reviewSubjectId: resolution.reviewSubjectId,
        reviewedByYou: Object.hasOwn(state.reviews?.reviews ?? {}, `${factKey(fact)}|${actorId}`),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
    .sort((a, b) => b.occurredAt - a.occurredAt || a.sourceId.localeCompare(b.sourceId));
  return {
    ...page(records, args, 30),
    note: reviewNotes(),
  };
}

function reviewNotes() {
  return 'Facts you may review, newest first. Party facts appear only to their parties; public facts appear to every living resident. The fact projection never carries money, prices, wages, illness or private text.';
}
