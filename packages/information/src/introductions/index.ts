/**
 * `introductions-v1` decisions (RFC W2b §4 D14).
 *
 * Only a holder of both contacts may introduce two other parties with fact references. The
 * introduction becomes a mutual contact only after both parties accept; a decline leaves both
 * books untouched.
 */
import { CONTACT_BOOK_VERSION } from '../contacts';
import { withContact, type ContactBookState } from '../contacts/index';
import { INTRODUCTIONS_VERSION, assertIntroduction, type Introduction } from '../introductions';

export type IntroductionsState = {
  readonly introductions: Readonly<Record<string, Introduction>>;
  /** Per introduction, the parties that have accepted so far. */
  readonly acceptedBy: Readonly<Record<string, readonly string[]>>;
};

export const emptyIntroductions = (): IntroductionsState => ({
  introductions: {},
  acceptedBy: {},
});

export type IntroductionDecision =
  | { readonly accepted: true; readonly introduction: Introduction }
  | { readonly accepted: false; readonly reason: string };

const hasContact = (book: ContactBookState, ownerId: string, contactId: string): boolean =>
  book.entries[`${ownerId}/${contactId}`] !== undefined;

/** Propose one introduction: the introducer must itself hold both parties as contacts. */
export function decideIntroduction(input: {
  readonly book: ContactBookState;
  readonly introduction: Introduction;
}): IntroductionDecision {
  try {
    assertIntroduction(input.introduction);
  } catch (error) {
    return {
      accepted: false,
      reason: `invalid:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (input.introduction.status !== 'proposed')
    return { accepted: false, reason: 'introduction-not-proposed' };
  const { introducerId, partyIds } = input.introduction;
  for (const partyId of partyIds)
    if (!hasContact(input.book, introducerId, partyId))
      return { accepted: false, reason: `introducer-does-not-know:${partyId}` };
  return { accepted: true, introduction: structuredClone(input.introduction) };
}

export type IntroductionAcceptance =
  | {
      readonly accepted: true;
      readonly introduction: Introduction;
      readonly acceptedBy: readonly string[];
      /** The books as they stand after this acceptance; only the second one changes them. */
      readonly book: ContactBookState;
    }
  | { readonly accepted: false; readonly reason: string };

/**
 * One party accepts. Both must accept before either book changes; the second acceptance writes one
 * mutual contact edge in each direction, sourced by the introduction fact.
 */
export function acceptIntroduction(input: {
  readonly state: IntroductionsState;
  readonly book: ContactBookState;
  readonly introductionId: string;
  readonly accepterId: string;
  readonly at: number;
}): IntroductionAcceptance {
  const introduction = input.state.introductions[input.introductionId];
  if (introduction === undefined) return { accepted: false, reason: 'unknown-introduction' };
  if (introduction.status === 'declined')
    return { accepted: false, reason: 'introduction-declined' };
  if (!introduction.partyIds.includes(input.accepterId))
    return { accepted: false, reason: 'not-a-party' };
  const acceptedBy = [
    ...new Set([...(input.state.acceptedBy[input.introductionId] ?? []), input.accepterId]),
  ].sort((a, b) => a.localeCompare(b, 'en'));
  const bothAccepted = introduction.partyIds.every((party) => acceptedBy.includes(party));
  const next: Introduction = {
    ...introduction,
    status: bothAccepted ? 'accepted' : introduction.status,
  };
  let book = input.book;
  if (bothAccepted) {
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
        sourceFactId: introduction.introductionId,
        addedAt: input.at,
      });
  }
  return { accepted: true, introduction: next, acceptedBy, book };
}

/** Fold a proposed introduction; a repeated proposal keeps the first fact. */
export function withIntroduction(
  state: IntroductionsState,
  introduction: Introduction,
): IntroductionsState {
  assertIntroduction(introduction);
  if (state.introductions[introduction.introductionId] !== undefined) return state;
  return {
    ...state,
    introductions: {
      ...state.introductions,
      [introduction.introductionId]: structuredClone(introduction),
    },
  };
}

/** Fold one acceptance into the state; the caller folds the mutual book edges it returned. */
export function withAcceptance(
  state: IntroductionsState,
  introductionId: string,
  accepterId: string,
  bothAccepted: boolean,
): IntroductionsState {
  const acceptedBy = [...new Set([...(state.acceptedBy[introductionId] ?? []), accepterId])].sort(
    (a, b) => a.localeCompare(b, 'en'),
  );
  const current = state.introductions[introductionId];
  return {
    introductions:
      current === undefined
        ? state.introductions
        : {
            ...state.introductions,
            [introductionId]: {
              ...current,
              status: bothAccepted ? 'accepted' : current.status,
            },
          },
    acceptedBy: { ...state.acceptedBy, [introductionId]: acceptedBy },
  };
}

/** The version re-export keeps a consumer from importing the contract path directly. */
export { INTRODUCTIONS_VERSION };
