import { describe, expect, test } from 'vitest';
import { emptyContactBook, withContact } from '../contacts/index';
import {
  emptyIntroductions,
  acceptIntroduction,
  decideIntroduction,
  withAcceptance,
  withIntroduction,
} from './index';
import type { Introduction } from '../introductions';

const book = () => {
  const base = emptyContactBook();
  return withContact(
    withContact(base, {
      version: 'contact-book-v1',
      ownerId: 'r-proposer',
      contactId: 'r-a',
      source: 'family',
      sourceFactId: 'f1',
      addedAt: 0,
    }),
    {
      version: 'contact-book-v1',
      ownerId: 'r-proposer',
      contactId: 'r-b',
      source: 'family',
      sourceFactId: 'f2',
      addedAt: 0,
    },
  );
};

const introduction = (overrides: Partial<Introduction> = {}): Introduction => ({
  version: 'introductions-v1',
  introductionId: 'intro-1',
  introducerId: 'r-proposer',
  partyIds: ['r-a', 'r-b'],
  factRefs: ['attestation:1'],
  status: 'proposed',
  proposedAt: 10,
  ...overrides,
});

describe('introductions', () => {
  test('only a holder of both contacts may propose', () => {
    expect(decideIntroduction({ book: book(), introduction: introduction() }).accepted).toBe(true);
    const stranger = introduction({ introducerId: 'r-z' });
    expect(decideIntroduction({ book: book(), introduction: stranger })).toMatchObject({
      accepted: false,
      reason: 'introducer-does-not-know:r-a',
    });
    expect(
      decideIntroduction({ book: book(), introduction: introduction({ factRefs: [] }) }),
    ).toMatchObject({ accepted: false });
  });

  test('both parties must accept before either book changes', () => {
    const state = withIntroduction(emptyIntroductions(), introduction());
    const first = acceptIntroduction({
      state,
      book: emptyContactBook(),
      introductionId: 'intro-1',
      accepterId: 'r-a',
      at: 20,
    });
    if (!first.accepted) throw new Error('expected acceptance');
    expect(first.introduction.status).toBe('proposed');
    expect(first.book.entries).toEqual({});
    const second = acceptIntroduction({
      state: withAcceptance(state, 'intro-1', 'r-a', false),
      book: first.book,
      introductionId: 'intro-1',
      accepterId: 'r-b',
      at: 21,
    });
    if (!second.accepted) throw new Error('expected acceptance');
    expect(second.introduction.status).toBe('accepted');
    expect(second.book.entries['r-a/r-b']?.source).toBe('introduction');
    expect(second.book.entries['r-b/r-a']?.source).toBe('introduction');
  });
});
