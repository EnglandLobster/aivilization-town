/**
 * The worker's contact-book fold (Track K2, RFC W2b §4 D14).
 *
 * The information aggregate owns the contact invariants; this is the anti-corruption seam that
 * folds the committed world facts into the information-side family state. The send gate and the
 * opening book live here too, so a tool never invents a contact.
 *
 * An accepted introduction is committed as one world fact; the contact family keeps its own copy of
 * the proposal so the fold can add both mutual edges without reading another family's state.
 */
import {
  CONTACT_BOOK_VERSION,
  contactKey,
  decideDirectMessage,
  emptyContactBook,
  openingContactEntry,
  withContact,
  withoutContact,
  withReplyRight,
  type ContactBookState,
  type ContactEntry,
  type ContactFallbackPath,
  type ContactSource,
  type DirectMessageChannel,
  type DirectMessageDecision,
} from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';

export type ContactsFamilyState = {
  readonly entries: Readonly<Record<string, ContactEntry>>;
  /** Proposed introductions this family saw, kept only to apply their acceptance. */
  readonly introductions?: Readonly<Record<string, readonly [string, string]>>;
};

export const emptyContactsFamilyState = (): ContactsFamilyState => ({
  entries: emptyContactBook().entries,
});

function bookOf(state: Readonly<Record<string, unknown>>): ContactBookState {
  return { entries: (state['entries'] as Readonly<Record<string, ContactEntry>>) ?? {} };
}

const introductionsOf = (
  state: Readonly<Record<string, unknown>>,
): Readonly<Record<string, readonly [string, string]>> =>
  (state['introductions'] as Readonly<Record<string, readonly [string, string]>>) ?? {};

/** Fold contact facts and the introduction edges they imply. */
export function applyContactsStateEvent(
  state: Readonly<Record<string, unknown>>,
  event: WorldEvent,
): Readonly<Record<string, unknown>> | undefined {
  if (event.type === 'ContactAdded') {
    const payload = event.payload;
    const book = withContact(bookOf(state), {
      version: CONTACT_BOOK_VERSION,
      ownerId: payload.ownerId,
      contactId: payload.contactId,
      source: payload.source as ContactSource,
      sourceFactId: payload.sourceFactId,
      addedAt: payload.addedAt,
    });
    return { ...state, entries: book.entries };
  }
  if (event.type === 'ContactRemoved') {
    const book = withoutContact(bookOf(state), event.payload.ownerId, event.payload.contactId);
    return { ...state, entries: book.entries };
  }
  if (event.type === 'IntroductionProposed') {
    return {
      ...state,
      introductions: {
        ...introductionsOf(state),
        [event.payload.introductionId]: [...event.payload.partyIds] as [string, string],
      },
    };
  }
  if (event.type === 'IntroductionAccepted') {
    const parties = introductionsOf(state)[event.payload.introductionId];
    if (parties === undefined) return undefined;
    let book = bookOf(state);
    for (const [ownerId, contactId] of [
      [parties[0], parties[1]],
      [parties[1], parties[0]],
    ] as const)
      book = withContact(book, {
        version: CONTACT_BOOK_VERSION,
        ownerId,
        contactId,
        source: 'introduction',
        sourceFactId: event.payload.introductionId,
        addedAt: event.payload.at,
      });
    return { ...state, entries: book.entries };
  }
  return undefined;
}

/** Whether the sender may send this recipient directly; a structured refusal lists the ways out. */
export function directMessageDecision(
  state: Readonly<Record<string, unknown>>,
  input: {
    readonly senderId: string;
    readonly recipientId: string;
    readonly channel: DirectMessageChannel;
  },
): DirectMessageDecision {
  return decideDirectMessage({ book: bookOf(state), ...input });
}

/** Reading an inbound message grants the reply right (caller-row display, the reader may delete). */
export function replyRightState(
  state: Readonly<Record<string, unknown>>,
  input: {
    readonly readerId: string;
    readonly senderId: string;
    readonly sourceFactId: string;
    readonly at: number;
  },
): ContactsFamilyState {
  const book = withReplyRight({ book: bookOf(state), ...input });
  return {
    entries: book.entries,
    ...(state['introductions'] === undefined ? {} : { introductions: introductionsOf(state) }),
  };
}

/** The opening book: family and opening relations are in it from the first instant. */
export function openingContactsState(
  relations: readonly {
    readonly ownerId: string;
    readonly contactId: string;
    readonly source: Extract<
      ContactSource,
      'family' | 'opening-relation' | 'face-to-face-exchange'
    >;
    readonly sourceFactId: string;
    readonly at: number;
  }[],
): ContactsFamilyState {
  let book = emptyContactBook();
  for (const relation of relations) book = withContact(book, openingContactEntry(relation));
  return { entries: book.entries };
}

/** The fallback paths a refusal names, so a resident knows what still works. */
export function contactFallbacksFor(
  decision: DirectMessageDecision,
): readonly ContactFallbackPath[] {
  return decision.accepted ? [] : decision.alternatives;
}

/** One resident's book, sorted, for a tool or a context fragment. */
export function contactsInBook(
  state: Readonly<Record<string, unknown>>,
  ownerId: string,
): readonly string[] {
  return Object.values(bookOf(state).entries)
    .filter((entry) => entry.ownerId === ownerId)
    .map((entry) => entry.contactId)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/** The book key, re-exported so a caller never builds its own concatenation. */
export { contactKey };
