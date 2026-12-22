import { describe, expect, test } from 'vitest';
import {
  CONTACT_BOOK_VERSION,
  SCOPED_VISIBILITY_VERSION,
  applyReviewEvent,
  applySharedRecordsEvent,
  assertContactEntry,
  assertPublicEligibility,
  assertScopedVisibility,
  bandCounts,
  canReadRegister,
  canReadScopedItem,
  contactsOf,
  decideAttachReview,
  decideDirectMessage,
  decideReplyReview,
  decideSharedRecords,
  emptyContactBook,
  emptyReviewStore,
  emptySharedRecordsState,
  knowsContact,
  openingContactEntry,
  sharedRegisterRecords,
  withContact,
  withReplyRight,
  withoutContact,
} from './index';

describe('scopedVisibility', () => {
  test('validates visibility scope fields and enforces live membership reads', () => {
    const memberScope = {
      version: SCOPED_VISIBILITY_VERSION,
      scope: 'member-scope' as const,
      memberSubjectId: 'guild-1',
    };
    expect(() => assertScopedVisibility(memberScope)).not.toThrow();
    expect(() =>
      assertScopedVisibility({ version: SCOPED_VISIBILITY_VERSION, scope: 'member-scope' }),
    ).toThrow(/member-subject/u);
    expect(() =>
      assertScopedVisibility({
        version: SCOPED_VISIBILITY_VERSION,
        scope: 'public',
        memberSubjectId: 'guild-1',
      }),
    ).toThrow(/unexpected-member-subject/u);

    expect(
      canReadScopedItem(memberScope, {
        viewerId: 'r1',
        subjectId: 'guild-1',
        at: 100,
        isMember: (_subject, viewer, at) => viewer === 'r1' && at < 200,
      }),
    ).toBe(true);
    expect(
      canReadScopedItem(memberScope, {
        viewerId: 'r1',
        subjectId: 'guild-1',
        at: 200,
        isMember: (_subject, viewer, at) => viewer === 'r1' && at < 200,
      }),
    ).toBe(false);
    expect(
      canReadScopedItem(
        { version: SCOPED_VISIBILITY_VERSION, scope: 'subject-only' },
        { viewerId: 'r2', subjectId: 'r1', at: 100, isMember: () => true },
      ),
    ).toBe(false);
  });

  test('refuses member scope and attestations in public eligibility rules', () => {
    expect(() =>
      assertPublicEligibility({ visibility: 'public', attestationIds: [], scopedItems: [] }),
    ).not.toThrow();
    expect(() => assertPublicEligibility({ visibility: 'member-scope' })).toThrow(
      /rejects-member-scope/u,
    );
    expect(() => assertPublicEligibility({ attestationIds: ['att-1'] })).toThrow(
      /rejects-attestation/u,
    );
  });
});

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
    expect(contactsOf(book, 'r1')).toEqual(['r2']);
    expect(book.entries['r1/r2']?.source).toBe('opening-relation');

    expect(
      decideDirectMessage({ book, senderId: 'r1', recipientId: 'r2', channel: 'direct' }),
    ).toEqual({ accepted: true });
    expect(
      decideDirectMessage({ book, senderId: 'r2', recipientId: 'r1', channel: 'direct' }),
    ).toMatchObject({ accepted: false, reason: { code: 'no-contact' } });
    expect(
      decideDirectMessage({ book, senderId: 'r2', recipientId: 'r1', channel: 'counter' }),
    ).toEqual({ accepted: true });

    const withReply = withReplyRight({
      book,
      readerId: 'r2',
      senderId: 'r1',
      sourceFactId: 'msg-1',
      at: 30,
    });
    expect(
      decideDirectMessage({
        book: withReply,
        senderId: 'r2',
        recipientId: 'r1',
        channel: 'direct',
      }),
    ).toEqual({ accepted: true });
    expect(knowsContact(withoutContact(withReply, 'r2', 'r1'), 'r2', 'r1')).toBe(false);
  });
});

describe('reviews', () => {
  test('allows one review per (fact, author), refuses self-review, and tracks band counts only', () => {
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

    expect(bandCounts(Object.values(store1.reviews))).toEqual({
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 1,
      total: 1,
    });

    const reviewId = posted.event.type === 'AttestedReviewPosted' ? posted.event.review.id : '';
    expect(
      decideReplyReview(store1, { reviewId, authorId: 'bystander', text: 'nope', at: 80 }),
    ).toEqual({ accepted: false, reason: 'only-the-reviewed-party-may-reply' });

    const reply = decideReplyReview(store1, {
      reviewId,
      authorId: 'seller-1',
      text: 'Thank you.',
      at: 80,
    });
    expect(reply.accepted).toBe(true);
    if (!reply.accepted) return;
    const store2 = applyReviewEvent(store1, reply.event);
    expect(store2.replies[reviewId]?.text).toBe('Thank you.');
  });
});

describe('sharedRecords', () => {
  test('enforces register visibility, editor permissions, and revision indexing', () => {
    const exists = (id: string) => ['owner', 'reader', 'outsider'].includes(id);
    const s0 = emptySharedRecordsState();

    const created = decideSharedRecords({
      state: s0,
      actorId: 'owner',
      at: 10,
      exists,
      command: {
        type: 'registers.create',
        id: 'reg-1',
        title: 'Market Log',
        visibility: 'private',
        readers: ['reader'],
        editors: [],
        fields: { item: 'string', qty: 'number' },
      },
    });
    expect(created.accepted).toBe(true);
    if (!created.accepted) return;
    const s1 = created.events.reduce(applySharedRecordsEvent, s0);
    const reg = s1.registers['reg-1']!;
    expect(canReadRegister(reg, 'reader')).toBe(true);
    expect(canReadRegister(reg, 'outsider')).toBe(false);

    expect(
      decideSharedRecords({
        state: s1,
        actorId: 'reader',
        at: 20,
        exists,
        command: {
          type: 'records.put',
          registerId: 'reg-1',
          key: 'row-1',
          expectedRevision: 0,
          values: { item: 'wheat', qty: 4 },
        },
      }).accepted,
    ).toBe(false);

    const written = decideSharedRecords({
      state: s1,
      actorId: 'owner',
      at: 20,
      exists,
      command: {
        type: 'records.put',
        registerId: 'reg-1',
        key: 'row-1',
        expectedRevision: 0,
        values: { item: 'wheat', qty: 4 },
      },
    });
    expect(written.accepted).toBe(true);
    if (!written.accepted) return;
    const s2 = written.events.reduce(applySharedRecordsEvent, s1);
    expect(sharedRegisterRecords(s2, 'reg-1')).toHaveLength(1);
    expect(sharedRegisterRecords(s2, 'reg-1')[0]?.values).toEqual({ item: 'wheat', qty: 4 });
  });
});
