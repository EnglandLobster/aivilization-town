import type { OpenSocietyState } from '../types';
import {
  compareFollowableSpeech,
  emptyFollowState,
  type FollowState,
  type FollowableSpeech,
  type FollowableSpeechKind,
} from './followTypes';

/**
 * Stage 2 follow read helpers (`resident-follow-v1`). The edge and cursors are pure state; the
 * by-time read lists only public speech (public posts, reviews and replies). Direct messages, group
 * messages and face-to-face statements are absent from the source and from the type.
 *
 * Following is a public fact, never a weight: it wakes nobody, and no ordering, selection or
 * recommendation in this file reads follower counts.
 *
 * Evidence level: `脚本`.
 */

/** One public speech record, with the author's own words. */
export type FollowableSpeechItem = FollowableSpeech & {
  /** The author's text; public by construction (public space, market review or its reply). */
  readonly text: string;
  /** A display line derived only by truncating the author's own text (never a generated summary). */
  readonly summary: string;
  readonly documentSpaceId?: string;
  readonly documentPath?: string;
};

const firstLine = (text: string): string => {
  const line = text.split(/\r?\n/u, 1)[0] ?? '';
  return line.slice(0, 240);
};

/** Wave 0: no snapshot carries follow state yet, so this is empty. */
export function followStateOf(state: OpenSocietyState): FollowState {
  return state.followEdges ?? emptyFollowState();
}

/** Whether `followerId` follows `subjectId`. */
export function follows(state: OpenSocietyState, followerId: string, subjectId: string): boolean {
  return followStateOf(state).followers[subjectId]?.includes(followerId) ?? false;
}

/** Everyone who follows `subjectId` (the public direction), sorted by ID. */
export function followersOf(state: OpenSocietyState, subjectId: string): readonly string[] {
  return [...(followStateOf(state).followers[subjectId] ?? [])].sort((a, b) =>
    a.localeCompare(b, 'en'),
  );
}

/** Everyone `followerId` follows, sorted by ID. */
export function subjectsFollowedBy(state: OpenSocietyState, followerId: string): readonly string[] {
  const followers = followStateOf(state).followers;
  return Object.keys(followers)
    .filter((subjectId) => followers[subjectId]!.includes(followerId))
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/**
 * Every public speech record in the town, newest first by publication time then ID. A post is a
 * document in a public space; a review or reply is the unified store or the market-street record.
 * Private documents and every private channel are excluded here, once, for all readers.
 */
export function allFollowableSpeech(state: OpenSocietyState): readonly FollowableSpeechItem[] {
  const found = new Map<string, FollowableSpeechItem>();
  const add = (item: FollowableSpeechItem) => found.set(`${item.kind}|${item.id}`, item);
  for (const document of Object.values(state.information.documents)) {
    if (document.deleted) continue;
    const space = state.information.spaces[document.spaceId];
    if (space === undefined || space.visibility !== 'public') continue;
    add({
      kind: 'post',
      id: document.id,
      authorId: document.authorId,
      at: document.createdAt,
      text: document.content,
      summary: document.title ?? firstLine(document.content),
      documentSpaceId: document.spaceId,
      documentPath: document.path,
    });
  }
  for (const review of Object.values(state.reviews?.reviews ?? {}))
    add({
      kind: 'review',
      id: review.id,
      authorId: review.authorId,
      at: review.at,
      text: review.text,
      summary: firstLine(review.text),
    });
  for (const reply of Object.values(state.reviews?.replies ?? {}))
    add({
      kind: 'reply',
      id: `reply:${reply.reviewId}`,
      authorId: reply.authorId,
      at: reply.at,
      text: reply.text,
      summary: firstLine(reply.text),
    });
  for (const review of Object.values(state.world.residentCommerce?.market?.reviews ?? {})) {
    add({
      kind: 'review',
      id: review.id,
      authorId: review.reviewerId,
      at: review.at,
      text: review.content,
      summary: firstLine(review.content),
    });
    if (review.reply)
      add({
        kind: 'reply',
        id: `${review.id}:reply`,
        authorId: review.sellerId,
        at: review.reply.at,
        text: review.reply.content,
        summary: firstLine(review.reply.content),
      });
  }
  return [...found.values()].sort(compareFollowableSpeech);
}

/** One subject's public speech, newest first. */
export function followableSpeechOf(
  state: OpenSocietyState,
  subjectId: string,
): readonly FollowableSpeechItem[] {
  return allFollowableSpeech(state).filter((item) => item.authorId === subjectId);
}

/** The newest public speech instant of a subject, or -1 when they have none. */
export function newestFollowableSpeechAt(state: OpenSocietyState, subjectId: string): number {
  let newest = -1;
  for (const item of followableSpeechOf(state, subjectId)) if (item.at > newest) newest = item.at;
  return newest;
}

export function followCursor(
  state: OpenSocietyState,
  followerId: string,
  subjectId: string,
): { readonly at: number; readonly ids: readonly string[] } | undefined {
  const cursor = followStateOf(state).cursors[followerId]?.[subjectId];
  if (cursor === undefined) return undefined;
  return typeof cursor === 'number' ? { at: cursor, ids: [] } : cursor;
}

/** Newest-first display order; unread selection is separate and never changes the display order. */
export function followSpeechPage(
  items: readonly FollowableSpeechItem[],
  offset: number,
  limit: number,
  revision: number,
) {
  const start = Math.max(0, offset);
  const selected = items.slice(start, start + limit);
  return {
    items: selected,
    total: items.length,
    start,
    end: start + selected.length,
    revision,
    nextOffset: start + selected.length < items.length ? start + selected.length : null,
  };
}

/** Whether one public item is past this cursor. At the boundary, every ID not listed is unread. */
export function isUnreadFollowableSpeech(
  item: FollowableSpeech,
  cursor: { readonly at: number; readonly ids: readonly string[] } | undefined,
): boolean {
  if (cursor === undefined) return true;
  if (item.at > cursor.at) return true;
  if (item.at < cursor.at) return false;
  return !cursor.ids.includes(item.id);
}

/** Public items of one subject (or every followed subject) that are still unread. */
export function unreadFollowableSpeech(
  state: OpenSocietyState,
  followerId: string,
  subjectId?: string,
): readonly FollowableSpeechItem[] {
  const followed = new Set(
    subjectId === undefined ? subjectsFollowedBy(state, followerId) : [subjectId],
  );
  if (followed.size === 0) return [];
  return allFollowableSpeech(state).filter(
    (item) =>
      followed.has(item.authorId) &&
      isUnreadFollowableSpeech(item, followCursor(state, followerId, item.authorId)),
  );
}

/** The boundary that marks every given item read: the oldest instant, with its returned IDs. */
export function followBoundary(
  items: readonly FollowableSpeechItem[],
): { readonly at: number; readonly ids: readonly string[] } | undefined {
  if (items.length === 0) return undefined;
  const at = items.reduce((oldest, item) => Math.min(oldest, item.at), items[0]!.at);
  return {
    at,
    ids: items
      .filter((item) => item.at === at)
      .map((item) => item.id)
      .sort(),
  };
}

/** How many public items each followed subject has produced since the follower's cursor. */
export function newFollowableSpeechCount(
  state: OpenSocietyState,
  followerId: string,
  subjectId?: string,
): number {
  return unreadFollowableSpeech(state, followerId, subjectId).length;
}

/** One signpost line: what is new from the people this resident follows. Never a ranking. */
export type FollowSignpostLine = {
  readonly app: 'life';
  readonly label: string;
  readonly count: number;
  readonly route: string;
};

/** The single resident-specific signpost line Wave 2 may show; `undefined` when nothing is new. */
export function followSignpostLine(
  state: OpenSocietyState,
  actorId: string,
): FollowSignpostLine | undefined {
  if (state.follow === undefined) return undefined;
  const count = newFollowableSpeechCount(state, actorId);
  if (count === 0) return undefined;
  return {
    app: 'life',
    label: 'New from people you follow',
    count,
    route: 'follow.read',
  };
}

/** A bounded follow summary for Wave 2's context block. It contains no private channel. */
export type FollowContext = {
  readonly version: 'resident-follow-v1';
  readonly followingCount: number;
  readonly followersCount: number;
  readonly newItems: number;
  readonly recent: readonly {
    readonly kind: FollowableSpeechKind;
    readonly id: string;
    readonly authorId: string;
    readonly at: number;
  }[];
};

/** The Wave 2 context entry point; pure, bounded and silent (it does not mark anything read). */
export function followContext(state: OpenSocietyState, actorId: string): FollowContext | undefined {
  if (state.follow === undefined) return undefined;
  const following = subjectsFollowedBy(state, actorId);
  const followed = new Set(following);
  const recent = allFollowableSpeech(state)
    .filter(
      (item) =>
        followed.has(item.authorId) &&
        isUnreadFollowableSpeech(item, followCursor(state, actorId, item.authorId)),
    )
    .slice(0, 8)
    .map(({ kind, id, authorId, at }) => ({ kind, id, authorId, at }));
  return {
    version: 'resident-follow-v1',
    followingCount: following.length,
    followersCount: followersOf(state, actorId).length,
    newItems: newFollowableSpeechCount(state, actorId),
    recent,
  };
}
