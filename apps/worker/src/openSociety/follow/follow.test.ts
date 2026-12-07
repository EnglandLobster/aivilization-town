import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { createOpenSocietyManifest, serializableWorldPolicy } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { executeFollowTool } from './followTools';
import {
  acknowledgeFollowItems,
  allFollowableSpeech,
  followContext,
  followSignpostLine,
  newFollowableSpeechCount,
  followStateOf,
  followableSpeechOf,
  followersOf,
  follows,
  subjectsFollowedBy,
} from './followIndex';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function town(count = 4, maxResultChars?: number) {
  const root = mkdtempSync(join(tmpdir(), 'resident-follow-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    count,
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    interrupts: true,
    nearby: true,
    follow: true,
    publicRegistries: true,
  });
  const agents = { ...base.initialWorld.agents };
  for (const resident of base.residents)
    agents[resident.id] = { ...agents[resident.id]!, locationId: 'workshop' as never };
  const initialWorld = { ...base.initialWorld, agents };
  const manifest: OpenSocietyManifest = {
    ...base,
    ...(maxResultChars === undefined ? {} : { policy: { ...base.policy, maxResultChars } }),
    initialWorld,
    worldPolicies: serializableWorldPolicy(base.seed, initialWorld, base.rhythm),
  };
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const ids = manifest.residents.map((resident) => resident.id);
  let calls = 0;
  const turn = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, {
      name,
      arguments: args,
      requestId: `f${++calls}`,
    });
    runtime.finishTurn(actor, { summary: 'test' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = turn(actor, name, args);
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  return { root, runtime, manifest, ids, turn, ok };
}

type Mutable = {
  -readonly [K in keyof OpenSocietyState]: OpenSocietyState[K];
};
const editable = (state: OpenSocietyState): Mutable => structuredClone(state);

describe('follow edges and public speech', () => {
  test('only the follower changes their edge; who follows whom is public; new counts and cursors update', () => {
    const { runtime, ids, turn, ok } = town(4);
    const [a, b, c] = ids as [string, string, string, string];
    ok(b, 'spaces.create', {
      id: 'space-b',
      title: 'B public',
      visibility: 'public',
      posting: 'everyone',
    });
    ok(b, 'files.create', {
      spaceId: 'space-b',
      path: 'posts/hello',
      content: 'Hello public',
    });
    // A follow is the caller's own edge: it never touches the followed resident's wake.
    const wakeBeforeFollow = runtime.state.residents[b]!.nextWakeAt;
    const reasonBeforeFollow = runtime.state.residents[b]!.wakeReason;
    // A and C both follow B; each mutation is the caller's own edge.
    expect(ok(a, 'follow.follow', { subjectId: b })).toMatchObject({ changed: true });
    expect(runtime.state.residents[b]!.nextWakeAt).toBe(wakeBeforeFollow);
    expect(runtime.state.residents[b]!.wakeReason).toBe(reasonBeforeFollow);
    expect(ok(c, 'follow.follow', { subjectId: b })).toMatchObject({ changed: true });
    expect(runtime.state.residents[b]!.nextWakeAt).toBe(wakeBeforeFollow);
    expect(runtime.state.residents[b]!.wakeReason).toBe(reasonBeforeFollow);
    expect(follows(runtime.state, a, b)).toBe(true);
    expect(follows(runtime.state, c, b)).toBe(true);
    expect(subjectsFollowedBy(runtime.state, c)).toEqual([b]);
    expect(followersOf(runtime.state, b)).toEqual([a, c].sort((x, y) => x.localeCompare(y, 'en')));
    // Who follows B is public; only the owner sees their own following list.
    const publicList = ok(a, 'follow.list', { residentId: b }) as {
      followers: { items: string[] };
      following?: unknown;
    };
    expect(publicList.followers.items).toEqual([a, c].sort((x, y) => x.localeCompare(y, 'en')));
    expect(publicList.following).toBeUndefined();
    const own = ok(c, 'follow.list', {}) as {
      following: { items: string[] };
      newItems: number;
    };
    expect(own.following.items).toEqual([b]);
    expect(own.newItems).toBe(0);
    // Existing speech is readable immediately, but only what appears after following is "new".
    runtime.advanceTime(60_000, 'advance-1');
    ok(b, 'files.create', {
      spaceId: 'space-b',
      path: 'posts/second',
      content: 'Second public',
    });
    expect(followSignpostLine(runtime.state, c)?.count).toBe(1);
    expect(followContext(runtime.state, c)?.newItems).toBe(1);
    expect((ok(c, 'follow.list', {}) as { newItems: number }).newItems).toBe(1);
    const wakeBeforeRead = runtime.state.residents[b]!.nextWakeAt;
    const reasonBeforeRead = runtime.state.residents[b]!.wakeReason;
    const read = ok(c, 'follow.read', {}) as {
      items: { id: string; kind: string; at: number }[];
      newItems: number;
      total: number;
    };
    expect(read.newItems).toBe(1);
    expect(read.total).toBe(2);
    expect(read.items.map((item) => item.kind)).toEqual(['post', 'post']);
    expect(read.items[0]!.at).toBeGreaterThanOrEqual(read.items[1]!.at);
    expect((ok(c, 'follow.list', {}) as { newItems: number }).newItems).toBe(0);
    expect(followSignpostLine(runtime.state, c)).toBeUndefined();
    expect(runtime.state.residents[b]!.nextWakeAt).toBe(wakeBeforeRead);
    expect(runtime.state.residents[b]!.wakeReason).toBe(reasonBeforeRead);
    // Unfollowing is still only the caller's own edge.
    const wakeBeforeUnfollow = runtime.state.residents[b]!.nextWakeAt;
    expect(turn(c, 'follow.unfollow', { subjectId: b }).ok).toBe(true);
    expect(follows(runtime.state, a, b)).toBe(true);
    expect(follows(runtime.state, c, b)).toBe(false);
    expect(followersOf(runtime.state, b)).toEqual([a]);
    expect(runtime.state.residents[b]!.nextWakeAt).toBe(wakeBeforeUnfollow);
  });

  test('a post at the same instant as following is new, and a partial page does not skip older unread items', () => {
    const { ids, ok } = town(3);
    const [a, b] = ids as [string, string, string];
    ok(b, 'spaces.create', {
      id: 'space-same',
      title: 'Same instant',
      visibility: 'public',
      posting: 'everyone',
    });
    ok(b, 'files.create', {
      spaceId: 'space-same',
      path: 'posts/old',
      content: 'old',
    });
    ok(a, 'follow.follow', { subjectId: b });
    // No clock advance: the commit is at the same simulated instant as the cursor boundary.
    ok(b, 'files.create', {
      spaceId: 'space-same',
      path: 'posts/new',
      content: 'new',
    });
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(1);
    const partial = ok(a, 'follow.read', { limit: 1 }) as {
      newItems: number;
      start: number;
      end: number;
      revision: number;
    };
    expect(partial).toMatchObject({ start: 0, end: 1 });
    expect(typeof partial.revision).toBe('number');
    // One unread item returned is all of them, so this page acknowledges it.
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(0);

    // Two new items at once: a one-item page must not jump past the one it did not show.
    ok(b, 'files.create', { spaceId: 'space-same', path: 'posts/x', content: 'x' });
    ok(b, 'files.create', { spaceId: 'space-same', path: 'posts/y', content: 'y' });
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(2);
    ok(a, 'follow.read', { limit: 1 });
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(2);
    ok(a, 'follow.read', { limit: 10 });
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(0);
  });

  test('a 55-item backlog converges to zero unread across ten-item pages', () => {
    const { ids, ok } = town(2);
    const [a, b] = ids as [string, string];
    ok(b, 'spaces.create', {
      id: 'space-backlog',
      title: 'Backlog',
      visibility: 'public',
      posting: 'everyone',
    });
    ok(b, 'files.create', { spaceId: 'space-backlog', path: 'posts/base', content: 'base' });
    ok(a, 'follow.follow', { subjectId: b });
    for (let i = 0; i < 55; i += 1)
      ok(b, 'files.create', {
        spaceId: 'space-backlog',
        path: `posts/p${String(i).padStart(2, '0')}`,
        content: `post ${i}`,
      });
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(55);
    for (let page = 0; page < 6; page += 1) ok(a, 'follow.read', { offset: page * 10, limit: 10 });
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(0);
  });

  test('R1 {at,ids} cursors remain readable and acknowledged', () => {
    const { ids, ok } = town(2);
    const [a, b] = ids as [string, string];
    ok(b, 'spaces.create', {
      id: 'space-r1',
      title: 'R1',
      visibility: 'public',
      posting: 'everyone',
    });
    ok(b, 'files.create', { spaceId: 'space-r1', path: 'posts/old', content: 'old' });
    ok(a, 'follow.follow', { subjectId: b });
    const r1 = { at: 0, ids: ['document-old'] } as const;
    expect(acknowledgeFollowItems([], r1, [])).toMatchObject({ floorAt: 0 });
  });

  test('a long post page is trimmed before acknowledgement, leaving unseen items unread', () => {
    const { ids, ok } = town(2);
    const [a, b] = ids as [string, string];
    ok(b, 'spaces.create', {
      id: 'space-long',
      title: 'Long',
      visibility: 'public',
      posting: 'everyone',
    });
    ok(b, 'files.create', { spaceId: 'space-long', path: 'posts/base', content: 'base' });
    ok(a, 'follow.follow', { subjectId: b });
    for (let i = 0; i < 5; i += 1)
      ok(b, 'files.create', {
        spaceId: 'space-long',
        path: `posts/l${i}`,
        content: 'x'.repeat(7_900),
      });
    const page = ok(a, 'follow.read', { limit: 10 }) as { items: unknown[] };
    expect(page.items.length).toBeLessThan(5);
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBeLessThan(5);
  });

  test('multi-author pages are budgeted with their real per-author receipts', () => {
    const { ids, ok } = town(31);
    const reader = ids[0]!;
    const authors = ids.slice(1);
    ok(authors[0]!, 'spaces.create', {
      id: 'space-multi',
      title: 'Multi',
      visibility: 'public',
      posting: 'everyone',
    });
    for (const author of authors) ok(reader, 'follow.follow', { subjectId: author });
    for (const [index, author] of authors.entries())
      ok(author, 'files.create', {
        spaceId: 'space-multi',
        path: `posts/p${index}`,
        content: 'x'.repeat(476),
      });
    const page = ok(reader, 'follow.read', { limit: 30 }) as {
      items: unknown[];
      truncated?: boolean;
      newItems: number;
    };
    expect(page.truncated).toBeUndefined();
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.length).toBeLessThanOrEqual(30);
    expect((ok(reader, 'follow.list', {}) as { newItems: number }).newItems).toBe(
      30 - page.items.length,
    );
  });

  test('a tiny response budget returns an addressable reference without acknowledging it', () => {
    const { runtime, ids, ok } = town(2);
    const [a, b] = ids as [string, string];
    ok(b, 'spaces.create', {
      id: 'space-tiny',
      title: 'Tiny',
      visibility: 'public',
      posting: 'everyone',
    });
    ok(a, 'follow.follow', { subjectId: b });
    ok(b, 'files.create', {
      spaceId: 'space-tiny',
      path: 'posts/long',
      content: 'x'.repeat(2_000),
    });
    const result = executeFollowTool(runtime.state, a, 'follow.read', { limit: 1 }, 350);
    const data = result.data as {
      items: { id: string; authorId: string; kind: string; at: number }[];
      truncated?: boolean;
    };
    expect(data.truncated).toBeUndefined();
    expect(data.items[0]).toMatchObject({ authorId: b, kind: 'post' });
    expect((ok(a, 'follow.list', {}) as { newItems: number }).newItems).toBe(1);
  });

  test('runtime returns a minimal reference under 350 chars and an empty body under 60', () => {
    const tiny = town(2, 350);
    const [reader, author] = tiny.ids as [string, string];
    const spaceId = 's'.repeat(70);
    const path = 'p'.repeat(230);
    tiny.ok(author, 'spaces.create', {
      id: spaceId,
      title: 'Long id',
      visibility: 'public',
      posting: 'everyone',
    });
    tiny.ok(reader, 'follow.follow', { subjectId: author });
    tiny.ok(author, 'files.create', { spaceId, path, content: 'x'.repeat(2_000) });
    tiny.runtime.beginTurn(reader);
    const result = tiny.runtime.invoke(reader, {
      name: 'follow.read',
      arguments: { limit: 1 },
      requestId: 'tiny-read',
    });
    tiny.runtime.finishTurn(reader, { summary: 'tiny' });
    const data = result.data as { items: { id?: string }[]; truncated?: boolean };
    expect(result.ok).toBe(true);
    expect(data.truncated).toBeUndefined();
    expect(typeof data.items[0]?.id).toBe('string');
    expect((tiny.ok(reader, 'follow.list', {}) as { newItems: number }).newItems).toBe(1);

    const empty = town(2, 60);
    const [r2, a2] = empty.ids as [string, string];
    empty.ok(r2, 'follow.follow', { subjectId: a2 });
    empty.runtime.beginTurn(r2);
    const emptyResult = empty.runtime.invoke(r2, {
      name: 'follow.read',
      arguments: {},
      requestId: 'empty-read',
    });
    empty.runtime.finishTurn(r2, { summary: 'empty' });
    expect((emptyResult.data as { items: unknown[] }).items).toEqual([]);
    expect(JSON.stringify(emptyResult.data).length).toBeLessThanOrEqual(60);
  });

  test('an exhausted budget returns a typed refusal instead of throwing or truncating', () => {
    const occupied = town(2, 11);
    const [reader, author] = occupied.ids as [string, string];
    occupied.ok(author, 'spaces.create', {
      id: 'space-tiny-budget',
      title: 'Tiny budget',
      visibility: 'public',
      posting: 'everyone',
    });
    occupied.ok(reader, 'follow.follow', { subjectId: author });
    occupied.ok(author, 'files.create', {
      spaceId: 'space-tiny-budget',
      path: 'posts/one',
      content: 'x',
    });
    occupied.runtime.beginTurn(reader);
    const occupiedResult = occupied.runtime.invoke(reader, {
      name: 'follow.read',
      arguments: { limit: 1 },
      requestId: 'budget-11-occupied',
    });
    occupied.runtime.finishTurn(reader, { summary: 'budget' });
    expect(occupiedResult).toMatchObject({
      ok: false,
      error: 'follow-read-budget-too-small',
    });
    expect(newFollowableSpeechCount(occupied.runtime.state, reader)).toBe(1);

    const empty = town(2, 11);
    const [r2, a2] = empty.ids as [string, string];
    empty.ok(r2, 'follow.follow', { subjectId: a2 });
    empty.runtime.beginTurn(r2);
    const emptyResult = empty.runtime.invoke(r2, {
      name: 'follow.read',
      arguments: {},
      requestId: 'budget-11-empty',
    });
    empty.runtime.finishTurn(r2, { summary: 'budget' });
    expect(emptyResult).toMatchObject({ ok: false, error: 'follow-read-budget-too-small' });
  });

  test('direct messages, group messages and face-to-face talk never appear; private posts never appear', () => {
    const { runtime, ids, ok } = town(4);
    const [a, b, c] = ids as [string, string, string, string];
    ok(b, 'spaces.create', {
      id: 'space-public',
      title: 'Public',
      visibility: 'public',
      posting: 'everyone',
    });
    ok(b, 'files.create', {
      spaceId: 'space-public',
      path: 'posts/public',
      content: 'public post text',
    });
    ok(b, 'spaces.create', {
      id: 'space-private',
      title: 'Private',
      visibility: 'private',
      posting: 'owner',
    });
    ok(b, 'files.create', {
      spaceId: 'space-private',
      path: 'posts/private',
      content: 'private post text',
    });
    ok(b, 'messages.send', { recipientId: a, content: 'direct message text' });
    ok(b, 'groups.create', { id: 'group-b', title: 'B group' });
    ok(b, 'groups.send', { groupId: 'group-b', content: 'group message text' });
    ok(b, 'nearby.speak', { recipientIds: [a], content: 'face to face text' });
    ok(c, 'follow.follow', { subjectId: b });
    const read = ok(c, 'follow.read', {}) as { items: { text: string; kind: string }[] };
    const json = JSON.stringify(read);
    expect(json).toContain('public post text');
    expect(json).not.toContain('private post text');
    expect(json).not.toContain('direct message text');
    expect(json).not.toContain('group message text');
    expect(json).not.toContain('face to face text');
    expect(read.items.every((item) => item.kind === 'post')).toBe(true);
    // The private channel records still exist; they are just not followable speech.
    expect(Object.keys(runtime.state.information.messages)).toHaveLength(1);
    expect(Object.keys(runtime.state.inPerson!.statements)).toHaveLength(1);
  });

  test('reviews and replies are followable public speech, and ordering is newest first then ID', () => {
    const { runtime, ids } = town(3);
    const [a, b] = ids as [string, string, string];
    const state = editable(runtime.state);
    state.reviews = {
      version: 'attested-reviews-v1',
      reviews: {
        'rev-1': {
          id: 'rev-1',
          fact: { kind: 'order', sourceId: 'order-1' },
          authorId: b,
          subjectId: a,
          at: 100,
          revision: 1,
          text: 'review text',
        },
      },
      replies: {
        'rev-1': {
          reviewId: 'rev-1',
          authorId: b,
          at: 200,
          revision: 1,
          text: 'reply text',
        },
      },
    };
    state.information = { ...state.information, documents: {} };
    const speech = allFollowableSpeech(state);
    expect(speech.map((item) => [item.kind, item.id, item.at])).toEqual([
      ['reply', 'reply:rev-1', 200],
      ['review', 'rev-1', 100],
    ]);
    expect(followableSpeechOf(state, b).map((item) => item.text)).toEqual([
      'reply text',
      'review text',
    ]);
  });

  test('same-instant speech is ordered by ID ascending, as the one deterministic order', () => {
    const { runtime, ids } = town(2);
    const [a, b] = ids as [string, string];
    const state = editable(runtime.state);
    state.reviews = {
      version: 'attested-reviews-v1',
      reviews: {
        'rev-z': {
          id: 'rev-z',
          fact: { kind: 'order', sourceId: 'o1' },
          authorId: b,
          subjectId: a,
          at: 50,
          revision: 1,
          text: 'z',
        },
        'rev-a': {
          id: 'rev-a',
          fact: { kind: 'order', sourceId: 'o2' },
          authorId: b,
          subjectId: a,
          at: 50,
          revision: 1,
          text: 'a',
        },
      },
      replies: {},
    };
    state.information = { ...state.information, documents: {} };
    expect(allFollowableSpeech(state).map((item) => item.id)).toEqual(['rev-a', 'rev-z']);
  });

  test('follow state reopens from the journal exactly', () => {
    const { root, runtime, ids, ok } = town(3);
    const [a, b] = ids as [string, string, string];
    ok(a, 'follow.follow', { subjectId: b });
    const snapshot = structuredClone(runtime.state);
    const before = followStateOf(snapshot);
    runtime.close();
    const reopened = new OpenSocietyRuntime(root);
    clean.push(() => reopened.close());
    expect(followStateOf(reopened.state)).toEqual(before);
    expect(reopened.state.followEdges).toEqual(snapshot.followEdges);
  });
});
