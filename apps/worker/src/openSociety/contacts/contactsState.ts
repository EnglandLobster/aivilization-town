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
  decideDirectMessage,
  emptyContactBook,
  openingContactEntry,
  withContact,
  withoutContact,
  type ContactBookState,
  type ContactEntry,
  type ContactSource,
  type DirectMessageChannel,
  type DirectMessageDecision,
} from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';

type ContactsFamilyState = {
  readonly entries: Readonly<Record<string, ContactEntry>>;
};

function bookOf(state: Readonly<Record<string, unknown>>): ContactBookState {
  return { entries: (state['entries'] as Readonly<Record<string, ContactEntry>>) ?? {} };
}

/** Fold contact facts. */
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
