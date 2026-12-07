import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { page, text, tool } from '../capabilitySchema';
import { numberArg, pageItems, stringArg, ToolRefusal } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyState } from '../types';
import {
  allFollowableSpeech,
  followBoundary,
  followCursor,
  followSpeechPage,
  followersOf,
  followStateOf,
  follows,
  newFollowableSpeechCount,
  subjectsFollowedBy,
  unreadFollowableSpeech,
} from './followIndex';
import type { FollowState } from './followTypes';

/**
 * Stage 2 follow tools (`resident-follow-v1`). A resident manages only their own edges; every
 * mutation is committed as the complete follow record. Reading advances only the reader's own
 * cursor, shows only public speech and never wakes anyone.
 *
 * Evidence level: `脚本`.
 */

export const FOLLOW_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'follow.follow',
    'Follow another resident to read their public speech by time later: public posts, reviews and replies only. It is a public fact and never changes what they may see, how anything is ranked or who is woken.',
    true,
    { subjectId: text('Resident ID to follow', 96) },
    ['subjectId'],
  ),
  tool(
    'follow.unfollow',
    'Stop following a resident. Your own public speech and theirs are unchanged.',
    true,
    { subjectId: text('Resident ID to stop following', 96) },
    ['subjectId'],
  ),
  tool(
    'follow.list',
    'List who follows a resident (a public fact). For yourself, also list whom you follow and how many public items are new since your last read. Never a ranking or a recommendation.',
    false,
    { residentId: text('Resident ID; omit for yourself', 96), ...page },
    [],
  ),
  tool(
    'follow.read',
    'Read the public speech of the people you follow, newest first: public posts, reviews and replies. Never direct messages, group messages or face-to-face talk. Reading advances your own cursor; it wakes nobody.',
    true,
    { subjectId: text('Only this followed resident; omit for everyone you follow', 96), ...page },
    [],
  ),
];

export const FOLLOW_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  FOLLOW_TOOLS.map((definition) => [definition.name, definition]),
);

function requireFollow(state: OpenSocietyState): FollowState {
  if (state.follow === undefined) throw new ToolRefusal('follow-not-enabled');
  return followStateOf(state);
}

function requireResident(state: OpenSocietyState, residentId: string): void {
  const resident = state.residents[residentId];
  if (resident === undefined) throw new ToolRefusal('unknown-resident');
  if (resident.deceased) throw new ToolRefusal('resident-deceased');
}

export function executeFollowTool(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): ToolExecution {
  const follow = requireFollow(state);
  if (name === 'follow.list') {
    const residentId = stringArg(args, 'residentId') || actorId;
    requireResident(state, residentId);
    const own = residentId === actorId;
    const following = own ? subjectsFollowedBy(state, actorId) : undefined;
    return {
      data: {
        residentId,
        followers: pageItems(followersOf(state, residentId), args, 50),
        ...(following === undefined
          ? {}
          : {
              following: pageItems(following, args, 50),
              newItems: newFollowableSpeechCount(state, actorId),
            }),
      },
      effects: {},
    };
  }
  if (name === 'follow.follow' || name === 'follow.unfollow') {
    const subjectId = stringArg(args, 'subjectId');
    if (subjectId === actorId) throw new ToolRefusal('cannot-follow-self');
    requireResident(state, subjectId);
    if (name === 'follow.follow') {
      if (follows(state, actorId, subjectId))
        return { data: { subjectId, following: true, changed: false }, effects: {} };
      const followers = [...(follow.followers[subjectId] ?? []), actorId].sort((a, b) =>
        a.localeCompare(b, 'en'),
      );
      const next: FollowState = {
        ...follow,
        followers: { ...follow.followers, [subjectId]: followers },
        cursors: {
          ...follow.cursors,
          [actorId]: {
            ...(follow.cursors[actorId] ?? {}),
            // Existing speech at the newest instant is already readable and is not "new"; a later
            // post at the same instant is, because its ID is not in the boundary's ID set.
            [subjectId]: followBoundary(
              allFollowableSpeech(state).filter((item) => item.authorId === subjectId),
            ) ?? { at: -1, ids: [] },
          },
        },
      };
      return {
        data: { subjectId, following: true, changed: true },
        effects: { followEdges: next },
      };
    }
    if (!follows(state, actorId, subjectId))
      return { data: { subjectId, following: false, changed: false }, effects: {} };
    const followers = (follow.followers[subjectId] ?? []).filter((id) => id !== actorId);
    const cursors = { ...(follow.cursors[actorId] ?? {}) };
    delete cursors[subjectId];
    const next: FollowState = {
      ...follow,
      followers: { ...follow.followers, [subjectId]: followers },
      ...(follow.cursors[actorId] === undefined
        ? {}
        : { cursors: { ...follow.cursors, [actorId]: cursors } }),
    };
    return {
      data: { subjectId, following: false, changed: true },
      effects: { followEdges: next },
    };
  }
  if (name !== 'follow.read') throw new ToolRefusal('unknown-follow-tool');
  const subjectId = stringArg(args, 'subjectId');
  const followed = subjectsFollowedBy(state, actorId);
  if (subjectId.length > 0 && !followed.includes(subjectId)) throw new ToolRefusal('not-following');
  const wanted = subjectId.length > 0 ? [subjectId] : followed;
  const all = allFollowableSpeech(state).filter((item) => wanted.includes(item.authorId));
  const offset = numberArg(args, 'offset');
  const limit = Math.min(numberArg(args, 'limit', 10), 50);
  const newItems = newFollowableSpeechCount(
    state,
    actorId,
    subjectId.length > 0 ? subjectId : undefined,
  );
  const pageResult = followSpeechPage(all, offset, limit, state.revision);
  const cursors = { ...(follow.cursors[actorId] ?? {}) };
  const readThrough: Record<string, { readonly at: number; readonly ids: readonly string[] }> = {};
  for (const id of wanted) {
    const unread = unreadFollowableSpeech(state, actorId, id);
    const onPage = unread.filter((item) => pageResult.items.some((x) => x.id === item.id));
    // A page acknowledges a subject only when it returned every unread item of that subject. A
    // partial newest page must not advance past older unread items that were not shown.
    if (unread.length > 0 && onPage.length === unread.length) {
      const boundary = followBoundary(unread);
      if (boundary !== undefined) {
        const prior = followCursor(state, actorId, id);
        const merged =
          prior !== undefined && prior.at === boundary.at
            ? { at: boundary.at, ids: [...new Set([...prior.ids, ...boundary.ids])].sort() }
            : boundary;
        cursors[id] = merged;
        readThrough[id] = merged;
      }
    }
  }
  const changed = Object.keys(readThrough).length > 0;
  const effects: ToolExecution['effects'] = changed
    ? {
        followEdges: {
          ...follow,
          cursors: { ...follow.cursors, [actorId]: cursors },
        },
      }
    : {};
  return {
    data: {
      ...pageResult,
      subjectId: subjectId.length > 0 ? subjectId : null,
      newItems,
      readThrough,
      note: 'Public posts, reviews and replies only; private channels are never included. A subject’s cursor advances only when this page showed all of its unread items.',
    },
    effects,
  };
}
