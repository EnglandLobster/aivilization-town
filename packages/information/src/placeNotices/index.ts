/**
 * `place-notices-v1` decisions (RFC W2b §4 D14).
 *
 * A notice board belongs to a place: a resident must be there to post or read, a notice expires at
 * a definition-bounded instant, an attached contact grants a reply right to its reader, and the
 * place's controller may withdraw it. A withdrawal leaves the posting fact in the journal.
 */
import { refusal } from '@aivilization/sim-core';
import {
  PLACE_NOTICES_VERSION,
  assertPlaceNotice,
  assertPlaceNoticesTerms,
  type PlaceNotice,
  type PlaceNoticesTerms,
} from '../placeNotices';

export type PlaceNoticesState = {
  readonly notices: Readonly<Record<string, PlaceNotice>>;
};

export const emptyPlaceNotices = (): PlaceNoticesState => ({ notices: {} });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

export type PostNoticeRequest = {
  readonly noticeId: string;
  readonly placeId: string;
  readonly authorId: string;
  readonly authorPlaceId: string | null;
  readonly postedAt: number;
  readonly durationMs?: number;
  readonly body: string;
  readonly contactId?: string;
};

export type PostNoticeDecision =
  | { readonly accepted: true; readonly notice: PlaceNotice }
  | { readonly accepted: false; readonly reason: string };

export function decidePostNotice(
  terms: PlaceNoticesTerms,
  request: PostNoticeRequest,
): PostNoticeDecision {
  try {
    assertPlaceNoticesTerms(terms);
  } catch (error) {
    return {
      accepted: false,
      reason: `invalid-terms:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!isName(request.noticeId) || !isName(request.placeId) || !isName(request.authorId))
    return { accepted: false, reason: 'invalid-identity' };
  if (request.authorPlaceId !== request.placeId)
    return { accepted: false, reason: refusal('not-present') };
  if (request.body.trim() === '' || request.body.length > terms.maxBodyChars)
    return { accepted: false, reason: 'body' };
  const durationMs = request.durationMs ?? terms.defaultDurationMs;
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0)
    return { accepted: false, reason: 'duration' };
  const notice: PlaceNotice = {
    version: PLACE_NOTICES_VERSION,
    noticeId: request.noticeId,
    placeId: request.placeId,
    authorId: request.authorId,
    postedAt: request.postedAt,
    expiresAt: request.postedAt + durationMs,
    body: request.body,
    ...(request.contactId === undefined ? {} : { contactId: request.contactId }),
  };
  try {
    assertPlaceNotice(notice);
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return { accepted: true, notice };
}

export type ReadNoticeDecision =
  | { readonly accepted: true; readonly notice: PlaceNotice }
  | { readonly accepted: false; readonly reason: 'not-present' | 'expired' | 'withdrawn' };

/** Reading needs presence; an expired or withdrawn notice is not readable, it is a fact. */
export function decideReadNotice(input: {
  readonly notice: PlaceNotice;
  readonly readerId: string;
  readonly readerPlaceId: string | null;
  readonly at: number;
}): ReadNoticeDecision {
  if (input.readerPlaceId !== input.notice.placeId)
    return { accepted: false, reason: refusal('not-present') };
  if (input.notice.withdrawnAt !== undefined) return { accepted: false, reason: 'withdrawn' };
  if (input.at >= input.notice.expiresAt) return { accepted: false, reason: 'expired' };
  return { accepted: true, notice: input.notice };
}

export type WithdrawNoticeDecision =
  | { readonly accepted: true; readonly notice: PlaceNotice }
  | { readonly accepted: false; readonly reason: string };

/** Only the place's controller may withdraw; the posting fact stays and the trace is committed. */
export function decideWithdrawNotice(input: {
  readonly notice: PlaceNotice;
  readonly actorId: string;
  readonly controllerId: string;
  readonly at: number;
}): WithdrawNoticeDecision {
  if (input.notice.withdrawnAt !== undefined)
    return { accepted: false, reason: 'already-withdrawn' };
  if (input.actorId !== input.controllerId)
    return { accepted: false, reason: 'not-place-controller' };
  return {
    accepted: true,
    notice: { ...input.notice, withdrawnAt: input.at, withdrawnBy: input.actorId },
  };
}

/** Fold a posting fact; a repeated id keeps the first. */
export function withNotice(state: PlaceNoticesState, notice: PlaceNotice): PlaceNoticesState {
  assertPlaceNotice(notice);
  if (state.notices[notice.noticeId] !== undefined) return state;
  return { ...state, notices: { ...state.notices, [notice.noticeId]: structuredClone(notice) } };
}

/** Fold a withdrawal; a missing or already-withdrawn notice is a no-op. */
export function withWithdrawal(
  state: PlaceNoticesState,
  noticeId: string,
  at: number,
  by: string,
): PlaceNoticesState {
  const notice = state.notices[noticeId];
  if (notice === undefined || notice.withdrawnAt !== undefined) return state;
  return {
    ...state,
    notices: {
      ...state.notices,
      [noticeId]: { ...notice, withdrawnAt: at, withdrawnBy: by },
    },
  };
}

/** Every readable notice at one place for one present reader, newest first. */
export function readableNotices(
  state: PlaceNoticesState,
  input: { readonly placeId: string; readonly readerPlaceId: string | null; readonly at: number },
): readonly PlaceNotice[] {
  if (input.readerPlaceId !== input.placeId) return [];
  return Object.values(state.notices)
    .filter(
      (notice) =>
        notice.placeId === input.placeId &&
        notice.withdrawnAt === undefined &&
        input.at < notice.expiresAt,
    )
    .sort((a, b) =>
      a.postedAt === b.postedAt
        ? a.noticeId.localeCompare(b.noticeId, 'en')
        : b.postedAt - a.postedAt,
    );
}

/** True when the notice carried a contact id; reading it is what grants the reply right. */
export function noticeGrantsContact(notice: PlaceNotice): string | undefined {
  return notice.contactId;
}
