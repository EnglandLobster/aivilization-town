import { describe, expect, test } from 'vitest';
import {
  applyReviewEvent,
  bandCounts,
  decideAttachReview,
  decideReplyReview,
  emptyReviewStore,
  reviewsOfFact,
  reviewsOfSubject,
  type AttestedReview,
  type ReviewStoreState,
  type ReviewedFact,
} from './reviews';

const fact: ReviewedFact = { kind: 'order', sourceId: 'order-1' };
const resolution = {
  fact,
  subjectId: 'seller',
  occurredAt: 10,
  canAttach: true,
};

function post(
  state: ReviewStoreState,
  authorId: string,
  input: { at?: number; stars?: number; text?: string } = {},
): ReviewStoreState {
  const decision = decideAttachReview(state, {
    fact,
    authorId,
    text: input.text ?? 'The order arrived as described.',
    at: input.at ?? 100,
    ...(input.stars === undefined ? {} : { stars: input.stars }),
    resolution: { ...resolution, subjectId: authorId === 'seller' ? 'buyer' : 'seller' },
  });
  if (!decision.accepted) throw new Error(decision.reason);
  return applyReviewEvent(state, decision.event);
}

describe('attested reviews domain', () => {
  test('one review per (fact, author); duplicate, self-review and invalid values are refused', () => {
    const state = post(emptyReviewStore(), 'buyer', { stars: 5 });
    const review = reviewsOfFact(state, fact)[0]!;
    expect(review).toMatchObject({
      id: 'attested-review-1',
      fact,
      authorId: 'buyer',
      subjectId: 'seller',
      revision: 1,
      stars: 5,
    });
    expect(
      decideAttachReview(state, {
        fact,
        authorId: 'buyer',
        text: 'again',
        at: 100,
        resolution,
      }),
    ).toMatchObject({ accepted: false, reason: 'review-already-attached' });
    expect(
      decideAttachReview(emptyReviewStore(), {
        fact,
        authorId: 'seller',
        text: 'myself',
        at: 100,
        resolution: { ...resolution, subjectId: 'seller' },
      }),
    ).toMatchObject({ accepted: false, reason: 'review-fact-not-reviewable' });
    expect(
      decideAttachReview(emptyReviewStore(), {
        fact,
        authorId: 'buyer',
        text: 'x',
        at: 100,
        stars: 6,
        resolution,
      }),
    ).toMatchObject({ accepted: false, reason: 'stars-must-be-1-to-5' });
    expect(
      decideAttachReview(emptyReviewStore(), {
        fact,
        authorId: 'buyer',
        text: '   ',
        at: 100,
        resolution,
      }),
    ).toMatchObject({ accepted: false, reason: 'review-text-required-within-limit' });
    expect(review.id).toBe('attested-review-1');
  });

  test('the reviewed party replies exactly once; nobody else may', () => {
    const state = post(emptyReviewStore(), 'buyer');
    const id = reviewsOfFact(state, fact)[0]!.id;
    expect(
      decideReplyReview(state, { reviewId: id, authorId: 'buyer', text: 'mine', at: 200 }),
    ).toMatchObject({ accepted: false, reason: 'only-the-reviewed-party-may-reply' });
    const ok = decideReplyReview(state, {
      reviewId: id,
      authorId: 'seller',
      text: 'Thank you.',
      at: 200,
    });
    expect(ok.accepted).toBe(true);
    if (!ok.accepted) throw new Error(ok.reason);
    const replied = applyReviewEvent(state, ok.event);
    expect(replied.replies[id]).toMatchObject({
      reviewId: id,
      authorId: 'seller',
      revision: 1,
      text: 'Thank you.',
    });
    expect(
      decideReplyReview(replied, { reviewId: id, authorId: 'seller', text: 'Again', at: 300 }),
    ).toMatchObject({ accepted: false, reason: 'review-already-replied' });
  });

  test('band counts are exact and expose no average; ordering is newest first then number', () => {
    let state = post(emptyReviewStore(), 'buyer', { at: 100, stars: 5 });
    state = post(state, 'other-buyer', { at: 200, stars: 3 });
    state = post(state, 'third-buyer', { at: 200 });
    const all = Object.values(state.reviews);
    expect(bandCounts(all)).toEqual({ 1: 0, 2: 0, 3: 1, 4: 0, 5: 1, total: 3 });
    expect(JSON.stringify(bandCounts(all))).not.toMatch(/average|score|rating|rank/);
    // Same instant: ascending review number, even though the older review was inserted first.
    expect(reviewsOfFact(state, fact).map((review) => review.id)).toEqual([
      'attested-review-2',
      'attested-review-3',
      'attested-review-1',
    ]);
    expect(reviewsOfSubject(state, 'seller').map((review) => review.id)).toEqual([
      'attested-review-2',
      'attested-review-3',
      'attested-review-1',
    ]);
  });

  test('an event with the wrong next id is rejected; replay of the same events is identical', () => {
    const state = post(emptyReviewStore(), 'buyer');
    const bad: AttestedReview = {
      ...reviewsOfFact(state, fact)[0]!,
      id: 'attested-review-9',
    };
    expect(() =>
      applyReviewEvent(emptyReviewStore(), { type: 'AttestedReviewPosted', review: bad }),
    ).toThrow('invalid-attested-review');
    // Re-applying the accepted sequence from the empty store yields exactly the same record.
    const replayed = applyReviewEvent(emptyReviewStore(), {
      type: 'AttestedReviewPosted',
      review: reviewsOfFact(state, fact)[0]!,
    });
    expect(replayed).toEqual(state);
  });
});
