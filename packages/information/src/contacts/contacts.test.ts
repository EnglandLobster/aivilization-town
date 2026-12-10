import { describe, expect, test } from 'vitest';
import {
  contactKey,
  contactsOf,
  decideDirectMessage,
  emptyContactBook,
  knowsContact,
  openingContactEntry,
  withContact,
  withReplyRight,
  withoutContact,
} from './index';
import type { ContactEntry } from '../contacts';

const entry = (
  ownerId: string,
  contactId: string,
  source: ContactEntry['source'] = 'family',
): ContactEntry => ({
  version: 'contact-book-v1',
  ownerId,
  contactId,
  source,
  sourceFactId: `fact:${ownerId}:${contactId}`,
  addedAt: 1,
});

describe('contact book', () => {
  test('a direct message needs a contact; a counter and a public path never do', () => {
    const book = withContact(emptyContactBook(), entry('r-a', 'r-b'));
    expect(
      decideDirectMessage({ book, senderId: 'r-a', recipientId: 'r-b', channel: 'direct' }),
    ).toEqual({
      accepted: true,
    });
    expect(
      decideDirectMessage({ book, senderId: 'r-c', recipientId: 'r-b', channel: 'direct' }),
    ).toEqual({
      accepted: false,
      reason: 'no-contact',
      alternatives: [
        'public-counter',
        'public-post',
        'face-to-face',
        'reply-right',
        'introduction',
        'notice-contact',
      ],
    });
    expect(
      decideDirectMessage({ book, senderId: 'r-c', recipientId: 'shop', channel: 'counter' }),
    ).toEqual({
      accepted: true,
    });
    expect(
      decideDirectMessage({ book, senderId: 'r-c', recipientId: 'r-b', channel: 'public' }),
    ).toEqual({
      accepted: true,
    });
    expect(
      decideDirectMessage({ book, senderId: 'r-a', recipientId: 'r-a', channel: 'direct' }),
    ).toMatchObject({
      accepted: false,
      reason: 'self',
    });
  });

  test('family and opening relations are in the book from the opening instant', () => {
    const book = withContact(
      emptyContactBook(),
      openingContactEntry({
        ownerId: 'r-a',
        contactId: 'r-b',
        source: 'family',
        sourceFactId: 'opening',
        at: 0,
      }),
    );
    expect(knowsContact(book, 'r-a', 'r-b')).toBe(true);
    expect(knowsContact(book, 'r-b', 'r-a')).toBe(false);
    expect(contactsOf(book, 'r-a')).toEqual(['r-b']);
    expect(contactKey('r-a', 'r-b')).toBe('r-a/r-b');
  });

  test('reading an inbound message grants a reply right, and a resident may drop a contact', () => {
    const withRight = withReplyRight({
      book: emptyContactBook(),
      readerId: 'r-b',
      senderId: 'r-a',
      sourceFactId: 'msg-1',
      at: 5,
    });
    expect(knowsContact(withRight, 'r-b', 'r-a')).toBe(true);
    expect(knowsContact(withoutContact(withRight, 'r-b', 'r-a'), 'r-b', 'r-a')).toBe(false);
  });

  test('adding the same edge twice keeps the first committed source', () => {
    const once = withContact(emptyContactBook(), entry('r-a', 'r-b', 'family'));
    const twice = withContact(once, entry('r-a', 'r-b', 'introduction'));
    expect(twice.entries['r-a/r-b']?.source).toBe('family');
  });
});
