import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { decideAttachReview, decideReplyReview, reviewById } from '@aivilization/information';
import { numberArg, stringArg, ToolRefusal } from '../arguments';
import { choice, integer, page, text, tool } from '../capabilitySchema';
import { FACT_REF_KINDS, projectFactRef, type FactRef, type FactRefKind } from '../facts/factRef';
import { currentOfficeHolder, resolveReviewFact } from '../facts/factResolvers';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyState } from '../types';
import { reviewList, reviewableFacts } from './reviewAdapters';

/**
 * Stage 2 unified review tools (`attested-reviews-v1`). `REVIEW_TOOLS` stays empty so
 * `open-capabilities-v90` and `OPEN_SOCIETY_TOOLS` are unchanged; the complete tools are exported as
 * `REVIEW_TOOLS_V1` for Wave 2 to spread into v91. Runtime dispatch can already execute them through
 * the Track T3 anchor, exactly as the stage 1 body tools did before their catalog wave.
 *
 * Evidence level: `脚本`.
 */
export const REVIEW_TOOLS: readonly OpenToolDefinition[] = [];

const reviewFact = {
  kind: choice(FACT_REF_KINDS),
  sourceId: text('The existing authoritative record ID', 240),
};

export const REVIEW_TOOLS_V1: readonly OpenToolDefinition[] = [
  tool(
    'reviews.list',
    'Read reviews as their authors wrote them, newest first, with one record per fact and author. Filter by review, subject, author or the exact fact (kind and source id together). Only per-star-level counts are returned; nothing is averaged, scored or ranked. A non-party’s fact projection carries no amount, price, wage, illness or private text.',
    false,
    {
      reviewId: text('Exact review ID', 120),
      subjectId: text('Reviews about this resident', 96),
      authorId: text('Reviews written by this resident', 96),
      factKind: choice(FACT_REF_KINDS),
      factSourceId: text('Exact source record ID; factKind is required with it', 240),
      ...page,
    },
    [],
  ),
  tool(
    'reviews.facts',
    'List the facts you may attach a review to, newest first: orders you were a party to, your employment joins and leaves, your medical charges, public office acts, court rulings and public registrations. Public facts appear to every living resident; party facts only to their parties.',
    false,
    { kind: choice(FACT_REF_KINDS), ...page },
    [],
  ),
  tool(
    'reviews.attach',
    'Attach one review, in your own words, to an existing fact you are eligible to review: a party reviews the other party; any living resident reviews the holder of a public office act, a judge’s ruling or a public registrar. Stars 1-5 are optional and yours. One review per fact; it cannot be edited.',
    true,
    {
      ...reviewFact,
      content: text('Your review, in your words', 1000),
      stars: { ...integer('Your own stars, 1 to 5', 5), minimum: 1 },
    },
    ['kind', 'sourceId', 'content'],
  ),
  tool(
    'reviews.reply',
    'As the reviewed party, answer one review about you once, in public. For an office act, the office’s current holder may answer the holder at the time. It cannot be edited.',
    true,
    { reviewId: text('Review ID (attested-review-N)', 120), content: text('Your reply', 500) },
    ['reviewId', 'content'],
  ),
  tool(
    'orders.review-reply',
    'attested-reviews-v1: alias of reviews.reply for the market app; answers exactly one review of an order, once.',
    true,
    { reviewId: text('Review ID', 120), content: text('Your reply', 500) },
    ['reviewId', 'content'],
  ),
];

export const REVIEW_TOOLS_BY_NAME_V1: ReadonlyMap<string, OpenToolDefinition> = new Map(
  REVIEW_TOOLS_V1.map((definition) => [definition.name, definition]),
);

function reviewFactRef(args: Readonly<Record<string, unknown>>): FactRef {
  const kind = stringArg(args, 'kind');
  const sourceId = stringArg(args, 'sourceId');
  if (!(FACT_REF_KINDS as readonly string[]).includes(kind) || sourceId.length === 0)
    // The same refusal for an unknown fact and an ineligible viewer: no fact detail is a side channel.
    throw new ToolRefusal('review-fact-not-reviewable');
  return { kind: kind as FactRefKind, sourceId };
}

/**
 * `reviews.*` execution. Eligibility is decided once, by the fact resolver; the domain decision in
 * `@aivilization/information` re-checks the already-vetted resolution. Refusals never echo the fact.
 */
export function executeReviewTool(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): ToolExecution {
  const store = state.reviews;
  if (!store || state.attestedReviews === undefined)
    throw new ToolRefusal('attested-reviews-not-enabled');
  if (name === 'reviews.list') return { data: reviewList(state, actorId, args), effects: {} };
  if (name === 'reviews.facts') return { data: reviewableFacts(state, actorId, args), effects: {} };
  if (name === 'reviews.attach') {
    const fact = reviewFactRef(args);
    const resolution = resolveReviewFact(state, fact, actorId);
    if (!resolution || !resolution.viewerCanAttach || resolution.reviewSubjectId === undefined)
      throw new ToolRefusal('review-fact-not-reviewable');
    const decision = decideAttachReview(store, {
      fact,
      authorId: actorId,
      text: stringArg(args, 'content'),
      at: state.world.clock.now,
      ...(args.stars === undefined ? {} : { stars: numberArg(args, 'stars') }),
      resolution: {
        fact: { kind: fact.kind, sourceId: fact.sourceId },
        subjectId: resolution.reviewSubjectId,
        occurredAt: resolution.occurredAt,
        canAttach: resolution.viewerCanAttach,
      },
    });
    if (!decision.accepted) throw new ToolRefusal(decision.reason);
    if (decision.event.type !== 'AttestedReviewPosted')
      throw new ToolRefusal('invalid-review-decision');
    const review = decision.event.review;
    return {
      data: {
        review: {
          id: review.id,
          source: 'attested-reviews-v1',
          fact: projectFactRef(resolution, actorId),
          authorId: review.authorId,
          subjectId: review.subjectId,
          at: review.at,
          revision: review.revision,
          content: review.text,
          ...(review.stars === undefined ? {} : { stars: review.stars }),
          reply: null,
        },
        note: 'One review per fact and author. The record is the same one every app shows.',
      },
      effects: { reviewEvents: [decision.event] },
    };
  }
  if (name === 'reviews.reply' || name === 'orders.review-reply') {
    const reviewId = stringArg(args, 'reviewId');
    const review = reviewById(store, reviewId);
    if (!review) throw new ToolRefusal('review-not-found');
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
      reviewId,
      authorId: actorId,
      text: stringArg(args, 'content'),
      at: state.world.clock.now,
      ...(additionalReplierIds.length ? { additionalReplierIds } : {}),
    });
    if (!decision.accepted) throw new ToolRefusal(decision.reason);
    if (decision.event.type !== 'AttestedReviewReplied')
      throw new ToolRefusal('invalid-review-decision');
    return {
      data: {
        reply: decision.event.reply,
        reviewId,
        source: 'attested-reviews-v1',
        note: 'One public reply by the reviewed party. The review and its reply are never edited.',
      },
      effects: { reviewEvents: [decision.event] },
    };
  }
  throw new ToolRefusal('unknown-review-command');
}
