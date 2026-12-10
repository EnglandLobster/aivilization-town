/**
 * The worker's introduction fold (Track K2, RFC W2b §4 D14).
 *
 * A proposal and its acceptance are committed world facts; the fold keeps the agreed proposal and
 * the mutual book edges exactly once. The handler only emits `IntroductionAccepted` after both
 * parties agreed, so the fold adds both contact edges with the introduction as their source.
 */
import {
  CONTACT_BOOK_VERSION,
  emptyIntroductions,
  withAcceptance,
  withContact,
  withIntroduction,
  type ContactBookState,
  type IntroductionsState,
} from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';

const introductionsOf = (state: Readonly<Record<string, unknown>>): IntroductionsState => ({
  introductions: (state['introductions'] as IntroductionsState['introductions']) ?? {},
  acceptedBy: (state['acceptedBy'] as IntroductionsState['acceptedBy']) ?? {},
});

const bookOf = (state: Readonly<Record<string, unknown>>): ContactBookState => ({
  entries: (state['entries'] as ContactBookState['entries']) ?? {},
});

/** Fold `IntroductionProposed` and `IntroductionAccepted` into proposals and mutual contacts. */
export function applyIntroductionsStateEvent(
  state: Readonly<Record<string, unknown>>,
  event: WorldEvent,
): Readonly<Record<string, unknown>> | undefined {
  if (event.type === 'IntroductionProposed') {
    const payload = event.payload;
    const next = withIntroduction(introductionsOf(state), {
      version: 'introductions-v1',
      introductionId: payload.introductionId,
      introducerId: payload.introducerId,
      partyIds: payload.partyIds,
      factRefs: payload.factRefs,
      status: 'proposed',
      proposedAt: payload.proposedAt,
    });
    return { ...state, ...next };
  }
  if (event.type === 'IntroductionAccepted') {
    const introductionId = event.payload.introductionId;
    const current = introductionsOf(state);
    const introduction = current.introductions[introductionId];
    if (introduction === undefined) return undefined;
    let book = bookOf(state);
    const [first, second] = introduction.partyIds;
    for (const [ownerId, contactId] of [
      [first, second],
      [second, first],
    ] as const)
      book = withContact(book, {
        version: CONTACT_BOOK_VERSION,
        ownerId,
        contactId,
        source: 'introduction',
        sourceFactId: introductionId,
        addedAt: event.payload.at,
      });
    let next = withAcceptance(current, introductionId, first, false);
    next = withAcceptance(next, introductionId, second, true);
    return { ...state, ...next, entries: book.entries };
  }
  return undefined;
}

export { emptyIntroductions };
