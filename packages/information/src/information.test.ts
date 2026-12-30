import { describe, expect, test } from 'vitest';
import {
  CONTACT_BOOK_VERSION,
  applyReviewEvent,
  assertContactEntry,
  decideAttachReview,
  decideDirectMessage,
  emptyContactBook,
  emptyReviewStore,
  knowsContact,
  openingContactEntry,
  withContact,
} from './index';

describe('contacts', () => {
  test('enforces closed contact sources, keeps first edge, and gates direct messages', () => {
    expect(() =>
      assertContactEntry({
        version: CONTACT_BOOK_VERSION,
        ownerId: 'r1',
        contactId: 'r1',
        source: 'family',
        sourceFactId: 'f1',
        addedAt: 0,
      }),
    ).toThrow(/self/u);

    const first = openingContactEntry({
      ownerId: 'r1',
      contactId: 'r2',
      source: 'opening-relation',
      sourceFactId: 'f1',
      at: 10,
    });
    const duplicate = openingContactEntry({
      ownerId: 'r1',
      contactId: 'r2',
      source: 'face-to-face-exchange',
      sourceFactId: 'f2',
      at: 20,
    });
    const book = withContact(withContact(emptyContactBook(), first), duplicate);
    expect(knowsContact(book, 'r1', 'r2')).toBe(true);
    expect(book.entries['r1/r2']?.source).toBe('opening-relation');

    const send = (senderId: string, recipientId: string, how = {}) =>
      decideDirectMessage({
        ...{ book, senderId, recipientId, isAnswer: false, isPublic: false },
        ...how,
      });
    expect(send('r1', 'r2')).toEqual({ accepted: true });
    expect(send('r2', 'r1')).toMatchObject({ accepted: false, reason: { code: 'no-contact' } });
    expect(send('r2', 'r1', { isAnswer: true })).toEqual({ accepted: true });
    expect(send('r2', 'r1', { isPublic: true })).toEqual({ accepted: true });
  });
});

describe('reviews', () => {
  test('allows one review per (fact, author), refuses self-review', () => {
    const fact = { kind: 'order' as const, sourceId: 'order-1' };
    const resolution = { fact, subjectId: 'seller-1', occurredAt: 50, canAttach: true };
    const store0 = emptyReviewStore();

    expect(
      decideAttachReview(store0, {
        fact,
        authorId: 'seller-1',
        text: 'self review',
        at: 60,
        resolution,
      }),
    ).toEqual({ accepted: false, reason: 'review-fact-not-reviewable' });

    const posted = decideAttachReview(store0, {
      fact,
      authorId: 'buyer-1',
      text: 'Fresh bread.',
      at: 60,
      stars: 5,
      resolution,
    });
    expect(posted.accepted).toBe(true);
    if (!posted.accepted) return;
    const store1 = applyReviewEvent(store0, posted.event);

    expect(
      decideAttachReview(store1, {
        fact,
        authorId: 'buyer-1',
        text: 'duplicate',
        at: 70,
        resolution,
      }),
    ).toEqual({ accepted: false, reason: 'review-already-attached' });
  });
});
