/**
 * `contact-book-v1` decisions (RFC W2b §4 D14, §9 invariant 14).
 *
 * A direct message needs a known contact; a public counter, a public post, a face-to-face word and
 * a reply to an inbound message never do. Contacts enter only through the closed source set, so a
 * text claim cannot make someone reachable, and a refusal is a structured fact that names the ways
 * that still work.
 */
import { refusal, type StatedRefusal } from '@aivilization/sim-core';
import {
  CONTACT_BOOK_VERSION,
  CONTACT_SOURCES,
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

/** Remove one contact (the resident's own right); the historical fact stays in the journal. */
export function withoutContact(
  state: ContactBookState,
  ownerId: string,
  contactId: string,
): ContactBookState {
  const key = contactKey(ownerId, contactId);
  if (state.entries[key] === undefined) return state;
  const entries = { ...state.entries };
  delete entries[key];
  return { ...state, entries };
}

export function knowsContact(state: ContactBookState, ownerId: string, contactId: string): boolean {
  return state.entries[contactKey(ownerId, contactId)] !== undefined;
}

/** Every id in one resident's book, sorted so a context or a test is byte-stable. */
export function contactsOf(state: ContactBookState, ownerId: string): readonly string[] {
  return Object.values(state.entries)
    .filter((entry) => entry.ownerId === ownerId)
    .map((entry) => entry.contactId)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

export const DIRECT_MESSAGE_CHANNELS = ['direct', 'counter', 'public'] as const;
export type DirectMessageChannel = (typeof DIRECT_MESSAGE_CHANNELS)[number];

/** The paths a refused sender may still take; named in the refusal, never a hidden door. */
export const CONTACT_FALLBACK_PATHS = [
  'public-counter',
  'public-post',
  'face-to-face',
  'reply-right',
  'introduction',
  'notice-contact',
] as const;
export type ContactFallbackPath = (typeof CONTACT_FALLBACK_PATHS)[number];

export type DirectMessageDecision =
  | { readonly accepted: true }
  | {
      readonly accepted: false;
      readonly reason: 'self' | StatedRefusal<'no-contact'>;
      readonly alternatives: readonly ContactFallbackPath[];
    };

/**
 * Whether this sender may send this recipient a direct message. `counter` is a public counter
 * (a business, organisation, office, job or listing) and `public` is any public channel; neither
 * needs a contact, and a reply right is just an ordinary contact entry.
 */
export function decideDirectMessage(input: {
  readonly book: ContactBookState;
  readonly senderId: string;
  readonly recipientId: string;
  readonly channel: DirectMessageChannel;
}): DirectMessageDecision {
  if (input.senderId === input.recipientId)
    return { accepted: false, reason: 'self', alternatives: ['face-to-face'] };
  if (input.channel !== 'direct') return { accepted: true };
  if (knowsContact(input.book, input.senderId, input.recipientId)) return { accepted: true };
  return {
    accepted: false,
    reason: refusal('no-contact', { residentId: input.recipientId }),
    alternatives: [...CONTACT_FALLBACK_PATHS],
  };
}

/** Reading an inbound message grants a reply right: the sender becomes reachable back. */
export function withReplyRight(input: {
  readonly book: ContactBookState;
  readonly readerId: string;
  readonly senderId: string;
  readonly sourceFactId: string;
  readonly at: number;
}): ContactBookState {
  return withContact(input.book, {
    version: CONTACT_BOOK_VERSION,
    ownerId: input.readerId,
    contactId: input.senderId,
    source: 'inbound-reply-right',
    sourceFactId: input.sourceFactId,
    addedAt: input.at,
  });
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

/** True when a source is one of the closed set; used by the worker's anti-corruption fold. */
export function isContactSource(value: string): value is ContactSource {
  return (CONTACT_SOURCES as readonly string[]).includes(value);
}
