import type { OpenSocietyState } from '../types';
import type { FollowState } from './followTypes';

/**
 * Stage 2 follow read helpers (`resident-follow-v1`). Wave 0 is a pure skeleton; Track T1 fills
 * the edges, cursors and the by-time read. Following reads only public speech and never wakes.
 *
 * Evidence level: `脚本`.
 */

/** Wave 0: no snapshot carries follow state yet, so this is empty. */
export function followStateOf(state: OpenSocietyState): FollowState {
  return state.followEdges ?? { version: 'resident-follow-v1', followers: {}, cursors: {} };
}

/** Whether `followerId` follows `subjectId`. */
export function follows(state: OpenSocietyState, followerId: string, subjectId: string): boolean {
  return followStateOf(state).followers[subjectId]?.includes(followerId) ?? false;
}

/** Everyone who follows `subjectId` (the public direction); empty in Wave 0. */
export function followersOf(state: OpenSocietyState, subjectId: string): readonly string[] {
  return followStateOf(state).followers[subjectId] ?? [];
}
