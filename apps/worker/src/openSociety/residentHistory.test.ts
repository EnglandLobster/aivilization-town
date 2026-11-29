import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asAgentId } from '@aivilization/sim-core';
import { FileShortTermMemoryRepository, createShortTermMemoryRecord } from '@aivilization/memory';
import { afterEach, expect, test } from 'vitest';
import { readCanonicalResidentMemory } from '../canonicalMemoryContinuation';
import { pageItems } from './arguments';
import { executeCognitionTool } from './cognitionTools';
import { RESIDENT_CONTEXT_DELIVERY } from './contextDelivery';
import { digest, verifyOpenSocietyJournal } from './journal';
import { createOpenSocietyManifest } from './manifest';
import { HISTORY_FILE, HISTORY_INDEX_FILE } from './residentHistory';
import { OpenSocietyRuntime } from './runtime';
import { executeInformationTool, MAX_UNREAD_MESSAGES } from './informationTools';
import { initialExperiences, initialOpenSocietyState } from './state';
import type { OpenSocietyManifest, ResidentExperience, ResidentReminder } from './types';

/** Tiny segments and the smallest snapshot interval, so a short town rotates and snapshots. */
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const NO_NEW_SNAPSHOT = {
  segmentBytes: STORAGE.segmentBytes,
  snapshotBytes: Number.MAX_SAFE_INTEGER,
};
const roots: string[] = [];
const handles: { close(): void }[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function directory(): string {
  const root = mkdtempSync(join(tmpdir(), 'resident-history-'));
  roots.push(root);
  return root;
}
function open(root: string, storage = NO_NEW_SNAPSHOT) {
  const runtime = new OpenSocietyRuntime(root, undefined, storage);
  handles.push(runtime);
  return runtime;
}
const files = (root: string) => [join(root, HISTORY_FILE), join(root, HISTORY_INDEX_FILE)];

/** Resident `a` arrives with historical records; everyone reads, writes, talks and keeps notes. */
async function town(rounds = 4) {
  const root = directory();
  const base = createOpenSocietyManifest({ count: 3 });
  const ids = base.residents.map((resident) => resident.id) as [string, string, string];
  const [a, b] = ids;
  const repository = new FileShortTermMemoryRepository({ rootDir: join(root, 'source') });
  await repository.appendMany(
    Array.from({ length: 12 }, (_, i) =>
      createShortTermMemoryRecord({
        id: `original-${i}`,
        agentId: asAgentId(a),
        kind: 'human-command',
        status: 'observed',
        summary: `Historical harvest note ${i}`,
        occurredAt: 1000 + i,
        importanceScore: 0.5,
        source: { eventIds: [] },
        provenance: { kind: 'implanted', status: 'influencing' },
      }),
    ),
  );
  const manifest: OpenSocietyManifest = {
    ...base,
    canonicalMemoryContinuation: await readCanonicalResidentMemory({
      residentIds: ids,
      partitions: [{ partitionKey: 'old', repository }],
    }),
  };
  const worldRoot = join(root, 'town');
  const r = new OpenSocietyRuntime(worldRoot, manifest, STORAGE);
  const call = (actorId: string, name: string, args: Record<string, unknown>, id: string) => {
    const result = r.invoke(actorId, { name, arguments: args, requestId: id });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result;
  };
  r.beginTurn(a);
  call(
    a,
    'spaces.create',
    { id: 'notes', title: 'Notes', visibility: 'public', posting: 'everyone' },
    'space',
  );
  r.finishTurn(a, { summary: 'opened a space' });
  for (let round = 0; round < rounds; round++) {
    for (const [index, actorId] of ids.entries()) {
      const next = ids[(index + 1) % ids.length]!;
      r.beginTurn(actorId);
      call(actorId, 'world.observe', { view: 'self' }, `observe-${round}`);
      call(
        actorId,
        'messages.send',
        { recipientId: next, content: `Round ${round}: shall we trade harvest?` },
        `message-${round}`,
      );
      call(
        actorId,
        'files.create',
        {
          spaceId: 'notes',
          path: `${actorId}-${round}.md`,
          content: `Harvest notes of round ${round}`,
        },
        `file-${round}`,
      );
      if (round > 0) {
        // Reading someone's note records it once per revision; reading it again adds nothing.
        const path = `${ids[(index + 2) % ids.length]}-${round - 1}.md`;
        call(actorId, 'files.read', { spaceId: 'notes', path }, `read-${round}`);
        call(actorId, 'files.read', { spaceId: 'notes', path }, `reread-${round}`);
      }
      const evidence = r.experiences(actorId).at(-1)!;
      call(
        actorId,
        'cognition.update',
        {
          key: `note-${round}`,
          kind: 'note',
          statement: `Round ${round} went fine`,
          confidence: 0.5,
          evidenceIds: round % 2 ? [evidence.id] : evidence.sourceIds.slice(0, 1),
          expectedRevision: 0,
          active: true,
        },
        `think-${round}`,
      );
      call(
        actorId,
        'schedule.remind',
        {
          id: `check-${round}`,
          at: r.state.world.clock.now + 600_000,
          text: `Check harvest ${round}`,
        },
        `remind-${round}`,
      );
      if (round % 2 === 1)
        call(actorId, 'schedule.cancel', { id: `check-${round}` }, `cancel-${round}`);
      r.finishTurn(actorId, { summary: `round ${round}` });
    }
    expect(r.advanceTime(1_800_000, `advance-${round}`).ok).toBe(true);
  }
  // A few experiences after the newest snapshot, so opening replays a tail.
  r.beginTurn(b);
  call(b, 'world.observe', { view: 'self' }, 'late-observe');
  call(
    b,
    'messages.send',
    { recipientId: a, content: 'A late word about the harvest' },
    'late-message',
  );
  r.finishTurn(b, { summary: 'late' });
  const live = structuredClone(r.state);
  const liveFiles = files(worldRoot).map((path) => readFileSync(path));
  const commits = r.journal.commits;
  r.close();
  return { root: worldRoot, manifest, ids, a, b, live, liveFiles, commits };
}

/** Every experience of `owner` exactly as the state used to hold them: from the journal alone. */
function referenceExperiences(
  manifest: OpenSocietyManifest,
  commits: readonly { readonly experiences?: readonly ResidentExperience[] }[],
  owner: string,
): ResidentExperience[] {
  return [
    ...initialExperiences(manifest),
    ...commits.flatMap((commit) => commit.experiences ?? []),
  ].filter((entry) => entry.ownerId === owner);
}
type Search = {
  query?: string;
  personId?: string;
  sourceId?: string;
  locationId?: string;
  after?: number;
  before?: number;
  limit?: number;
  offset?: number;
};
/** The previous `memory.search`, over the full list. */
function referenceSearch(experiences: readonly ResidentExperience[], args: Search) {
  const query = (args.query ?? '').toLocaleLowerCase();
  const words = query.split(/\s+/).filter(Boolean);
  const after = args.after ?? -1;
  const before = args.before ?? Number.MAX_SAFE_INTEGER;
  const items = [...experiences]
    .reverse()
    .filter(
      (entry) =>
        entry.at > after &&
        entry.at < before &&
        (!args.sourceId || entry.sourceIds.includes(args.sourceId)) &&
        (!args.locationId || entry.locationIds?.includes(args.locationId)) &&
        (!args.personId || entry.people.includes(args.personId)) &&
        words.every((word) => entry.summary.toLocaleLowerCase().includes(word)),
    );
  return pageItems(
    items.map((entry) => ({
      id: entry.id,
      ownerId: entry.ownerId,
      at: entry.at,
      kind: entry.kind,
      sourceIds: entry.sourceIds,
      people: entry.people,
      provenance: entry.provenance,
      ...(entry.occurredAt === undefined ? {} : { occurredAt: entry.occurredAt }),
      ...(entry.locationIds === undefined ? {} : { locationIds: entry.locationIds }),
      summary: entry.summary.slice(0, 700),
      expandedBy: 'memory.read',
    })),
    args,
  );
}
/** The previous context `memories` section, over the full list. */
function referenceContextMemories(experiences: readonly ResidentExperience[], limit: number) {
  const memories = experiences
    .filter((entry) => !entry.canonicalSource && !entry.canonicalDocument)
    .reverse();
  const chars = RESIDENT_CONTEXT_DELIVERY.textPreviewChars;
  return {
    items: memories.slice(0, limit).map((entry) => ({
      ...entry,
      summary: entry.summary.slice(0, chars),
      truncated: entry.summary.length > chars,
      readWith: 'town memory read',
    })),
    total: experiences.length,
    ...(experiences.length !== memories.length
      ? { historicalRecords: experiences.length - memories.length }
      : {}),
    expandedBy: 'memory.search/read',
  };
}
const SEARCHES: Search[] = [
  {},
  { query: 'harvest', limit: 30 },
  { query: 'historical harvest', limit: 5, offset: 3 },
  { query: 'files.read', limit: 30 },
  { query: 'trade', offset: 2 },
  { personId: 'resident-0002', limit: 30 },
  { after: 0, before: 4_000_000, limit: 30 },
  { query: 'nothing like this' },
];
/** Search, read and the context's memories equal the reference for every resident. */
function expectSameMemories(runtime: OpenSocietyRuntime, t: Awaited<ReturnType<typeof town>>) {
  for (const owner of t.ids) {
    const reference = referenceExperiences(t.manifest, t.commits, owner);
    expect(runtime.experiences(owner)).toEqual(reference);
    for (const args of SEARCHES) {
      const sourceId = reference[5]?.sourceIds[0];
      for (const search of [args, ...(sourceId ? [{ ...args, sourceId }] : [])])
        expect(
          executeCognitionTool(runtime.state, runtime.history, owner, 'memory.search', search).data,
        ).toEqual(referenceSearch(reference, search));
    }
    for (const entry of [reference[0], reference[7], reference.at(-1)])
      expect(
        executeCognitionTool(runtime.state, runtime.history, owner, 'memory.read', {
          id: entry!.id,
        }).data,
      ).toEqual(entry);
    expect(() =>
      executeCognitionTool(runtime.state, runtime.history, owner, 'memory.read', { id: 'nope' }),
    ).toThrow('not-found');
    expect(runtime.context(owner).memories).toEqual(
      referenceContextMemories(reference, runtime.manifest.policy.contextMemories),
    );
  }
}

test('memory search, read and context memories equal the full-history reference: live, from a snapshot, without the store', async () => {
  const t = await town();
  // Historical records and older experiences are well outside the state's recent window.
  expect(referenceExperiences(t.manifest, t.commits, t.a).length).toBeGreaterThan(40);
  let r = open(t.root);
  expect(r.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(r.journal.openedFromSnapshot).toBeLessThan(r.state.revision);
  expectSameMemories(r, t);
  r.close();
  for (const path of files(t.root)) rmSync(path);
  r = open(t.root);
  expectSameMemories(r, t);
  r.close();
  expect(files(t.root).map((path) => readFileSync(path))).toEqual(t.liveFiles);
  // The state's per-resident part stays small whatever the history.
  for (const owner of t.ids)
    expect(r.state.memories[owner]!.recent.length).toBeLessThanOrEqual(
      t.manifest.policy.contextMemories,
    );
});

test('snapshot open equals full replay for the state and the history store; verify-journal checks both', async () => {
  const t = await town();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = open(copy);
  expect(replayed.journal.openedFromSnapshot).toBe(0);
  const fromSnapshot = open(t.root);
  expect(fromSnapshot.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(fromSnapshot.state)).toBe(digest(replayed.state));
  expect(digest(fromSnapshot.state)).toBe(digest(t.live));
  expect(fromSnapshot.state).toEqual(replayed.state);
  for (const owner of t.ids) {
    expect(fromSnapshot.experiences(owner)).toEqual(replayed.experiences(owner));
    expect(fromSnapshot.history.records('reminder', owner)).toEqual(
      replayed.history.records('reminder', owner),
    );
  }
  replayed.close();
  fromSnapshot.close();
  expect(files(copy).map((path) => readFileSync(path))).toEqual(t.liveFiles);
  expect(files(t.root).map((path) => readFileSync(path))).toEqual(t.liveFiles);
  expect(verifyOpenSocietyJournal(t.root).snapshots.every((s) => s.status === 'equal')).toBe(true);
  // A same-length change inside the store opens (only read lines are checked) but never verifies.
  const content = Buffer.from(t.liveFiles[0]!);
  const at = content.indexOf('Round 1');
  content[at] = 'X'.charCodeAt(0);
  writeFileSync(files(t.root)[0]!, content);
  expect(() => verifyOpenSocietyJournal(t.root)).toThrow('resident-history-mismatch');
});

test('a missing, short or damaged history store is rebuilt from the journal', async () => {
  const t = await town();
  const [content, index] = files(t.root) as [string, string];
  const restore = () => t.liveFiles.forEach((bytes, i) => writeFileSync(files(t.root)[i]!, bytes));
  const reopened = () => {
    const r = open(t.root);
    expect(digest(r.state)).toBe(digest(t.live));
    for (const owner of t.ids)
      expect(r.experiences(owner)).toEqual(referenceExperiences(t.manifest, t.commits, owner));
    r.close();
    expect(files(t.root).map((path) => readFileSync(path))).toEqual(t.liveFiles);
  };
  // Missing content; a short content file; a damaged index entry; a missing index.
  rmSync(content);
  reopened();
  truncateSync(content, 100);
  reopened();
  const damagedIndex = Buffer.from(t.liveFiles[1]!);
  damagedIndex[40] = damagedIndex[40]! ^ 1;
  writeFileSync(index, damagedIndex);
  reopened();
  rmSync(index);
  reopened();
  // A damaged line in the middle opens unnoticed, but the first read of it rebuilds the store and
  // answers from the rebuilt one.
  const damaged = Buffer.from(t.liveFiles[0]!);
  const at = damaged.indexOf('Round 0');
  const start = damaged.lastIndexOf(10, at) + 1;
  const owner = (
    JSON.parse(damaged.toString('utf8', start, damaged.indexOf(10, at))) as ResidentExperience
  ).ownerId;
  damaged[at] = 'X'.charCodeAt(0);
  writeFileSync(content, damaged);
  const r = open(t.root);
  const reference = referenceExperiences(t.manifest, t.commits, owner);
  expect(
    executeCognitionTool(r.state, r.history, owner, 'memory.search', {
      query: 'round 0',
      limit: 30,
    }).data,
  ).toEqual(referenceSearch(reference, { query: 'round 0', limit: 30 }));
  r.close();
  expect(files(t.root).map((path) => readFileSync(path))).toEqual(t.liveFiles);
  restore();
});

test('a crash between the journal append and the history write is repaired on open', async () => {
  const t = await town();
  // Commits after the newest snapshot, as a writer that will die before writing their history.
  let r = open(t.root);
  const sizes = files(t.root).map((path) => statSync(path).size);
  r.beginTurn(t.a);
  r.invoke(t.a, { name: 'world.observe', arguments: { view: 'self' }, requestId: 'crash-observe' });
  r.invoke(t.a, {
    name: 'messages.send',
    arguments: { recipientId: t.b, content: 'Written before the crash' },
    requestId: 'crash-message',
  });
  const live = structuredClone(r.state);
  const commits = r.journal.commits;
  r.close();
  expect(r.journal.openedFromSnapshot).toBeLessThan(live.revision - 2);
  // The journal has the commits; the history never got their lines, or only part of one.
  files(t.root).forEach((path, i) => truncateSync(path, sizes[i]));
  appendFileSync(files(t.root)[0]!, '{"id":"experience-half-writ');
  appendFileSync(files(t.root)[1]!, Buffer.alloc(13, 7));
  r = open(t.root);
  expect(digest(r.state)).toBe(digest(live));
  for (const owner of t.ids)
    expect(r.experiences(owner)).toEqual(referenceExperiences(t.manifest, commits, owner));
  expect(
    executeCognitionTool(r.state, r.history, t.b, 'memory.search', { query: 'before the crash' })
      .data,
  ).toMatchObject({ total: 1 });
  r.close();
  expect(verifyOpenSocietyJournal(t.root).commits).toBe(live.revision);
});

test('the state keeps two turns per resident at most; history and counters come from the journal', () => {
  const root = directory();
  const manifest = createOpenSocietyManifest({ count: 2 });
  const [a, b] = manifest.residents.map((resident) => resident.id) as [string, string];
  const r = new OpenSocietyRuntime(root, manifest, STORAGE);
  handles.push(r);
  for (let n = 0; n < 6; n++)
    for (const actorId of [a, b]) {
      r.beginTurn(actorId);
      // A provider failure before any call hands the opportunity back: not an acted one.
      if (n === 4 && actorId === b) {
        r.finishTurn(actorId, { status: 'provider-error', summary: 'down', requeue: true });
        r.beginTurn(actorId);
      }
      r.invoke(actorId, {
        name: 'world.observe',
        arguments: { view: 'self' },
        requestId: `observe-${n}`,
      });
      if (n === 2 && actorId === a)
        r.invoke(actorId, {
          name: 'schedule.wait',
          arguments: { until: r.state.world.clock.now + 60_000, summary: 'waiting' },
          requestId: `wait-${n}`,
        });
      r.finishTurn(actorId, { summary: `turn ${n}`, sessionId: `session-${actorId}` });
      expect(r.advanceTime(60_000, `advance-${n}-${actorId}`).ok).toBe(true);
    }
  r.beginTurn(a);
  const history = r.turnHistory();
  expect(history).toHaveLength(14);
  expect(history.filter((turn) => turn.requeued)).toHaveLength(1);
  // What remains: each resident's latest turn and latest finished turn.
  expect(Object.keys(r.state.turns).sort()).toEqual(
    [
      r.state.residents[a]!.activeTurnId!,
      r.state.residents[a]!.lastFinishedTurnId!,
      r.state.residents[b]!.activeTurnId!,
    ].sort(),
  );
  expect(r.state.actedOpportunities).toBe(
    history.filter((turn) => turn.status !== 'running' && !turn.requeued).length,
  );
  expect(r.state.actedOpportunities).toBe(12);
  expect(r.context(a).previousHandoff).toBe('turn 5');
  expect(r.state.residents[b]!.sessionId).toBe(`session-${b}`);
  const live = structuredClone(r.state);
  r.close();
  const reopened = open(root);
  expect(reopened.state).toEqual(live);
  expect(reopened.turnHistory()).toEqual(history);
});

test('done reminders leave the state but stay listable, in order, with their IDs taken', () => {
  const root = directory();
  const manifest = createOpenSocietyManifest({ count: 2 });
  const [a] = manifest.residents.map((resident) => resident.id) as [string, string];
  const r = new OpenSocietyRuntime(root, manifest, STORAGE);
  handles.push(r);
  const call = (name: string, args: Record<string, unknown>, requestId: string) =>
    r.invoke(a, { name, arguments: args, requestId });
  r.beginTurn(a);
  const now = r.state.world.clock.now;
  call('schedule.remind', { id: 'soon', at: now + 60_000, text: 'Soon' }, 'r1');
  call('schedule.remind', { id: 'cancelled', at: now + 120_000, text: 'Never' }, 'r2');
  call('schedule.remind', { id: 'later', at: now + 7_200_000, text: 'Later' }, 'r3');
  expect(call('schedule.cancel', { id: 'cancelled' }, 'c1').ok).toBe(true);
  r.finishTurn(a, { summary: 'set reminders' });
  expect(r.advanceTime(600_000, 'fire-soon').ok).toBe(true);
  // Only the pending reminder is live state; the planner looks at nothing else.
  expect(Object.keys(r.state.reminders)).toEqual([`${a}:later`]);
  expect(r.state.residents[a]!.wakeReason).toBe('reminder:Soon');
  r.beginTurn(a);
  const list = call('schedule.list', { limit: 30 }, 'list').data as { items: ResidentReminder[] };
  expect(list.items.map((reminder) => [reminder.id, reminder.done])).toEqual([
    [`${a}:soon`, true],
    [`${a}:cancelled`, true],
    [`${a}:later`, false],
  ]);
  expect(call('schedule.remind', { id: 'soon', at: now + 9e6, text: 'Again' }, 'r4')).toMatchObject(
    {
      ok: false,
      error: 'reminder-id-unavailable',
    },
  );
  // Cancelling a reminder that is already done answers as it always did.
  expect(call('schedule.cancel', { id: 'soon' }, 'c2')).toMatchObject({
    ok: true,
    data: { id: `${a}:soon`, done: true, text: 'Soon' },
  });
  expect((r.context(a).reminders as unknown[]).length).toBe(1);
  r.finishTurn(a, { summary: 'listed' });
  expect(Object.keys(r.state.reminders)).toEqual([`${a}:later`]);
  const live = structuredClone(r.state);
  r.close();
  const reopened = open(root);
  expect(reopened.state).toEqual(live);
  reopened.beginTurn(a);
  expect(
    reopened.invoke(a, { name: 'schedule.list', arguments: { limit: 30 }, requestId: 'list-again' })
      .data,
  ).toEqual(list);
});

test('archived cognition leaves the state; list, update and the limits read it from history', () => {
  for (const continuity of [true, false]) {
    const root = directory();
    const manifest = createOpenSocietyManifest({ count: 2, continuity });
    const [a] = manifest.residents.map((resident) => resident.id) as [string, string];
    const r = new OpenSocietyRuntime(root, manifest, STORAGE);
    handles.push(r);
    r.beginTurn(a);
    const update = (key: string, active: boolean, expectedRevision: number, requestId: string) => {
      // Stay within the per-turn call budget.
      if (r.state.turns[r.state.residents[a]!.activeTurnId!]!.calls >= 30) {
        r.finishTurn(a, { summary: 'more' });
        r.beginTurn(a);
      }
      return r.invoke(a, {
        name: 'cognition.update',
        arguments: {
          key,
          kind: 'note',
          statement: `${key} ${active ? 'on' : 'off'}`,
          confidence: 0.5,
          evidenceIds: [],
          expectedRevision,
          active,
        },
        requestId,
      });
    };
    const list = (args: Record<string, unknown>, requestId: string) =>
      r.invoke(a, { name: 'cognition.list', arguments: { limit: 30, ...args }, requestId })
        .data as { items: { key: string; active: boolean; revision: number }[] };
    for (const key of ['first', 'second', 'third'])
      expect(update(key, true, 0, `create-${key}`).ok).toBe(true);
    expect(update('second', false, 1, 'archive-second').ok).toBe(true);
    expect(Object.keys(r.state.cognition[a]!)).toEqual(['first', 'third']);
    expect(list({}, 'list-all').items.map((e) => [e.key, e.active, e.revision])).toEqual([
      ['first', true, 1],
      ['second', false, 2],
      ['third', true, 1],
    ]);
    expect(list({ active: false }, 'list-archived').items.map((e) => e.key)).toEqual(['second']);
    // The archived entry keeps its revision: a stale update conflicts, the current one revives it.
    expect(update('second', true, 1, 'stale')).toMatchObject({ error: 'revision-conflict' });
    expect(update('second', true, 2, 'revive').ok).toBe(true);
    expect(Object.keys(r.state.cognition[a]!).sort()).toEqual(['first', 'second', 'third']);
    const context = r.context(a);
    expect('cognition' in context && context.cognition.total).toBe(3);
    if (!continuity) {
      // resident-cognition-v1 still counts every entry, archived ones included, toward 256.
      for (let n = 3; n < 256; n++) expect(update(`k${n}`, false, 0, `fill-${n}`).ok).toBe(true);
      expect(Object.keys(r.state.cognition[a]!)).toHaveLength(3);
      expect(update('one-more', true, 0, 'over')).toMatchObject({ error: 'cognition-limit' });
    }
    const live = structuredClone(r.state);
    r.close();
    const reopened = open(root);
    expect(reopened.state).toEqual(live);
    expect(reopened.history.latest('cognition', a, 'second')).toMatchObject({ revision: 3 });
  }
});

test('the unread inbox keeps the newest 1,000 message IDs; older ones stay readable', () => {
  const manifest = createOpenSocietyManifest({ count: 2 });
  const [a, b] = manifest.residents.map((resident) => resident.id) as [string, string];
  const initial = initialOpenSocietyState(manifest);
  const old = Array.from({ length: MAX_UNREAD_MESSAGES }, (_, i) => `msg-old-${i}`);
  const state = {
    ...initial,
    residents: { ...initial.residents, [a]: { ...initial.residents[a]!, unreadMessageIds: old } },
  };
  const sent = executeInformationTool({
    state,
    manifest,
    actorId: b,
    requestId: 'one-more',
    name: 'messages.send',
    args: { recipientId: a, content: 'Hello' },
  });
  const receiver = sent.effects.residents!.find((resident) => resident.actorId === a)!;
  expect(receiver.unreadMessageIds).toHaveLength(MAX_UNREAD_MESSAGES);
  expect(receiver.unreadMessageIds[0]).toBe('msg-old-1');
  expect(receiver.unreadMessageIds.at(-1)).toBe((sent.data as { id: string }).id);
});
