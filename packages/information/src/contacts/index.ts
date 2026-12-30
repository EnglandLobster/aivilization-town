/**
 * `contact-book-v1` decisions (RFC W2b §4 D14, §9 invariant 14).
 *
 * A direct message needs a known contact; whoever deals with the public is written to there, and
 * what somebody said or wrote to one can always be answered. Contacts enter only through the closed
 * source set, so a text claim cannot make someone reachable.
 */
import { refusal, type StatedRefusal } from '@aivilization/sim-core';
import {
  CONTACT_BOOK_VERSION,
  assertContactEntry,
  type ContactEntry,
  type ContactSource,
} from '../contacts';

export type ContactBookState = {
  readonly entries: Readonly<Record<string, ContactEntry>>;
};

export const emptyContactBook = (): ContactBookState => ({ entries: {} });

export const contactKey = (ownerId: string, contactId: string): string => `${ownerId}/${contactId}`;

/** Add one contact fact; adding the same edge twice keeps the first committed source. */
export function withContact(state: ContactBookState, entry: ContactEntry): ContactBookState {
  assertContactEntry(entry);
  const key = contactKey(entry.ownerId, entry.contactId);
  if (state.entries[key] !== undefined) return state;
  return { ...state, entries: { ...state.entries, [key]: entry } };
}

export function knowsContact(state: ContactBookState, ownerId: string, contactId: string): boolean {
  return state.entries[contactKey(ownerId, contactId)] !== undefined;
}

export type DirectMessageDecision =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: 'self' | StatedRefusal<'no-contact'> };

/**
 * Whether this sender may send this recipient a direct message: they have the contact, they answer
 * what the other said or wrote to them, or the other deals with the public (keeps a shop, holds an
 * office, has something of theirs up on a board) and is reached there like anybody's shop is.
 */
export function decideDirectMessage(input: {
  readonly book: ContactBookState;
  readonly senderId: string;
  readonly recipientId: string;
  readonly isAnswer: boolean;
  readonly isPublic: boolean;
}): DirectMessageDecision {
  if (input.senderId === input.recipientId) return { accepted: false, reason: 'self' };
  return input.isAnswer ||
    input.isPublic ||
    knowsContact(input.book, input.senderId, input.recipientId)
    ? { accepted: true }
    : { accepted: false, reason: refusal('no-contact', { residentId: input.recipientId }) };
}

/** Family and opening relations are in the book from the opening instant. */
export function openingContactEntry(input: {
  readonly ownerId: string;
  readonly contactId: string;
  readonly source: Extract<ContactSource, 'family' | 'opening-relation' | 'face-to-face-exchange'>;
  readonly sourceFactId: string;
  readonly at: number;
}): ContactEntry {
  return {
    version: CONTACT_BOOK_VERSION,
    ownerId: input.ownerId,
    contactId: input.contactId,
    source: input.source,
    sourceFactId: input.sourceFactId,
    addedAt: input.at,
  };
}
