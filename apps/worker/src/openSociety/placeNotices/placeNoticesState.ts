/**
 * The worker's place-notice fold and presence checks (Track L2, RFC W2b §4 D14).
 *
 * Notices are committed world facts; this module folds them and answers the presence-gated
 * questions the tools ask. It never decides who may post: that is the information aggregate's
 * decision, called with the author's committed location.
 */
import {
  emptyPlaceNotices,
  readableNotices,
  withNotice,
  withWithdrawal,
  type PlaceNotice,
  type PlaceNoticesState,
} from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';

const noticesOf = (state: Readonly<Record<string, unknown>>): PlaceNoticesState => ({
  notices: (state['notices'] as PlaceNoticesState['notices']) ?? emptyPlaceNotices().notices,
});

/** Fold `PlaceNoticePosted` and `PlaceNoticeWithdrawn`. */
export function applyPlaceNoticesStateEvent(
  state: Readonly<Record<string, unknown>>,
  event: WorldEvent,
): Readonly<Record<string, unknown>> | undefined {
  if (event.type === 'PlaceNoticePosted') {
    const payload = event.payload;
    const notice: PlaceNotice = {
      version: 'place-notices-v1',
      noticeId: payload.noticeId,
      placeId: payload.placeId,
      authorId: payload.authorId,
      postedAt: payload.postedAt,
      expiresAt: payload.expiresAt,
      body: payload.body,
      ...(payload.contactId === undefined ? {} : { contactId: payload.contactId }),
    };
    return { notices: withNotice(noticesOf(state), notice).notices };
  }
  if (event.type === 'PlaceNoticeWithdrawn') {
    const next = withWithdrawal(
      noticesOf(state),
      event.payload.noticeId,
      event.payload.at,
      event.payload.withdrawnBy,
    );
    return { notices: next.notices };
  }
  return undefined;
}

/** The notices readable at one place by one present reader (newest first). */
export function noticesReadableAt(
  state: Readonly<Record<string, unknown>>,
  input: { readonly placeId: string; readonly readerPlaceId: string | null; readonly at: number },
): readonly PlaceNotice[] {
  return readableNotices(noticesOf(state), input);
}

/** The contact a notice grants to its reader, when it carries one. */
export function noticeContact(
  state: Readonly<Record<string, unknown>>,
  noticeId: string,
): string | undefined {
  return noticesOf(state).notices[noticeId]?.contactId;
}
