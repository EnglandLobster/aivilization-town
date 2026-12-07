/**
 * Stage 2 following (`resident-follow-v1`). Following is a public fact, not a weight: the follower
 * reads the followed resident's public speech by time (public posts, reviews and replies; never
 * direct messages, group messages or face-to-face talk). A per-follower cursor counts what is new;
 * the count may appear as one signpost line and never wakes anyone or ranks anything.
 *
 * Wave 0 fixes the shape only; Track T1 fills the state transitions and tools.
 * Evidence level: `脚本`.
 */

/** Followers of one resident: this direction is the public fact "who follows whom". */
export type FollowState = {
  readonly version: 'resident-follow-v1';
  readonly followers: Readonly<Record<string, readonly string[]>>;
  /** Per follower, per followed resident: the last public record seen. */
  readonly cursors: Readonly<Record<string, Readonly<Record<string, number>>>>;
};

export const emptyFollowState = (): FollowState => ({
  version: 'resident-follow-v1',
  followers: {},
  cursors: {},
});

/** The public speech a followed resident may have produced; private channels are absent by type. */
export type FollowableSpeechKind = 'post' | 'review' | 'reply';

export type FollowableSpeech = {
  readonly kind: FollowableSpeechKind;
  readonly id: string;
  readonly authorId: string;
  readonly at: number;
};

/** New items since a cursor, newest first by publication time then ID (D8, §4.5). */
export function compareFollowableSpeech(a: FollowableSpeech, b: FollowableSpeech): number {
  if (a.at !== b.at) return a.at > b.at ? -1 : 1;
  return a.id.localeCompare(b.id, 'en');
}
