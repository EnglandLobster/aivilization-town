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
