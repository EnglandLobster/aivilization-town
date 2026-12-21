import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  cpSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { SocietyCommitReplica, readSocietyCommitPage } from './commitDelivery';
import {
  OpenSocietyJournal,
  digest,
  forEachCommittedRecord,
  recoverOpenSocietyJournal,
  stableJson,
  verifyOpenSocietyJournal,
} from './journal';
import { CommitIndex, forEachLine, indexEntry, requestKeyHash } from './journalStorage';
import { createOpenSocietyManifest } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyCommit, OpenSocietyState } from './types';
import { SMALL_COUNTY_TEST_DEFINITION } from './testFixtures/smallTownDefinition';

/** Tiny segments and the smallest snapshot interval, so a short test town rotates and snapshots. */
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
/** Reopen without writing a new snapshot, so a test observes exactly the files it prepared. */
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
  const root = mkdtempSync(join(tmpdir(), 'journal-storage-'));
  roots.push(root);
  return root;
}
function reopen(
  root: string,
  storage: { segmentBytes: number; snapshotBytes: number } = NO_NEW_SNAPSHOT,
) {
  const journal = new OpenSocietyJournal(root, undefined, storage);
  handles.push(journal);
  return journal;
}

/** Turns, observations, messages, documents, deposits and time advances by three residents. */
function town(storage = STORAGE, rounds = 18) {
  const root = directory();
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 3,
  });
  const r = new OpenSocietyRuntime(root, manifest, storage);
  const ids = manifest.residents.map((resident) => resident.id);
  const call = (
    actorId: string,
    name: string,
    args: Record<string, unknown>,
    requestId: string,
  ) => {
    const result = r.invoke(actorId, { name, arguments: args, requestId });
    expect(result.ok, result.error).toBe(true);
    return result;
  };
  const a = ids[0]!;
  r.beginTurn(a);
  const space = { id: 'notes', title: 'Notes', visibility: 'public', posting: 'everyone' };
  const spaceResult = call(a, 'spaces.create', space, 'space');
  r.finishTurn(a, { summary: 'opened a space' });
  for (let round = 0; round < rounds; round++) {
    for (const [index, actorId] of ids.entries()) {
      r.beginTurn(actorId);
      call(actorId, 'world.observe', { view: 'self' }, `observe-${round}`);
      call(
        actorId,
        'messages.send',
        { recipientId: ids[(index + 1) % ids.length], content: `Round ${round}: shall we trade?` },
        `message-${round}`,
      );
      call(
        actorId,
        'files.create',
        {
          spaceId: 'notes',
          path: `${actorId}-${round}.md`,
          content: `Notes of round ${round} ${'x'.repeat(3_500)}`,
        },
        `file-${round}`,
      );
      if (round % 2 === 0) call(actorId, 'world.deposit', { amount: 3 }, `deposit-${round}`);
      r.finishTurn(actorId, { summary: `round ${round}` });
    }
    expect(r.advanceTime(1_800_000, `advance-${round}`).ok).toBe(true);
  }
  const live = structuredClone(r.state);
  r.close();
  return { root, manifest, a, space, spaceResult, live };
}
const segmentDir = (root: string) => join(root, 'journal-segments');
const snapshotDir = (root: string) => join(root, 'journal-snapshots');
const sealed = (root: string) =>
  existsSync(segmentDir(root))
    ? readdirSync(segmentDir(root))
        .sort()
        .map((name) => join(segmentDir(root), name))
    : [];
const snapshots = (root: string) =>
  readdirSync(snapshotDir(root))
    .filter((name) => !name.startsWith('.'))
    .sort()
    .map((name) => join(snapshotDir(root), name));
const sequenceOf = (snapshot: string) => Number(/(\d{12})-/.exec(snapshot)![1]);
/** Every record in file order, read independently of the journal code. */
function records(root: string): OpenSocietyCommit[] {
  const active = join(root, 'journal.jsonl');
  return [...sealed(root), ...(existsSync(active) ? [active] : [])].flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as OpenSocietyCommit),
  );
}
/** The state of a copy opened by full replay: snapshots and index removed. */
function fullReplay(root: string): OpenSocietyState {
  const copy = directory();
  cpSync(root, copy, { recursive: true });
  rmSync(snapshotDir(copy), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const journal = reopen(copy);
  expect(journal.openedFromSnapshot).toBe(0);
  return journal.state;
}
/** Rewrites one record in place with a same-length change to its body (not its hash). */
function corrupt(root: string, sequence: number) {
  for (const path of [...sealed(root), join(root, 'journal.jsonl')]) {
    const lines = readFileSync(path, 'utf8').split('\n');
    const at = lines.findIndex(
      (line) => line && (JSON.parse(line) as OpenSocietyCommit).sequence === sequence,
    );
    if (at === -1) continue;
    const line = lines[at]!;
    const position = line.indexOf('"fingerprint":"') + 15;
    lines[at] =
      line.slice(0, position) + (line[position] === '0' ? '1' : '0') + line.slice(position + 1);
    writeFileSync(path, lines.join('\n'));
    return;
  }
  throw new Error('no-such-record');
}

test('opening from the newest snapshot equals full replay, and retries stay exact across it', () => {
  const t = town();
  const files = snapshots(t.root);
  expect(files).toHaveLength(2); // older ones were pruned
  const replayed = fullReplay(t.root);
  const r = new OpenSocietyRuntime(t.root, undefined, NO_NEW_SNAPSHOT);
  handles.push(r);
  expect(r.journal.openedFromSnapshot).toBe(sequenceOf(files[1]!));
  expect(r.journal.openedFromSnapshot).toBeLessThan(r.state.revision);
  expect(digest(r.state)).toBe(digest(replayed));
  expect(digest(r.state)).toBe(digest(t.live));
  expect(r.state).toEqual(replayed);
  // The request index came back without replaying from genesis; results are read from disk.
  const space = records(t.root).find((commit) => commit.requestId === 'space')!;
  expect(space.sequence).toBeLessThan(r.journal.openedFromSnapshot);
  expect(r.journal.lookup(t.a, 'space')).toEqual({
    fingerprint: space.fingerprint,
    result: space.result,
  });
  expect(r.journal.lookup(t.a, 'never-sent')).toBeUndefined();
  const revision = r.state.revision;
  const request = { name: 'spaces.create', arguments: t.space, requestId: 'space' };
  expect(r.invoke(t.a, request)).toEqual(t.spaceResult);
  expect(r.invoke(t.a, { ...request, arguments: { ...t.space, title: 'Other' } })).toMatchObject({
    ok: false,
    error: 'request-id-conflict',
  });
  expect(r.state.revision).toBe(revision);
  r.close();
  const report = verifyOpenSocietyJournal(t.root);
  expect(report).toMatchObject({
    commits: revision,
    stateDigest: digest(t.live),
    openedFromSnapshot: sequenceOf(files[1]!),
    snapshots: files.map((file) => ({ sequence: sequenceOf(file), status: 'equal' })),
  });
  expect(report.segments).toBe(sealed(t.root).length + 1);
});

test('rotation seals bounded segments that read, page, deliver and reopen across boundaries', () => {
  const t = town();
  const written = records(t.root);
  expect(written.map((commit) => commit.sequence)).toEqual(written.map((_, index) => index + 1));
  const segments = sealed(t.root);
  expect(segments.length).toBeGreaterThanOrEqual(3);
  const largest = Math.max(...written.map((commit) => stableJson(commit).length + 1));
  for (const path of segments) {
    const [, first, last] = /(\d{12})-(\d{12})\.jsonl$/.exec(path)!.map(Number);
    const bytes = readFileSync(path);
    const inside = bytes.toString('utf8').split('\n').filter(Boolean);
    expect(inside.map((line) => (JSON.parse(line) as OpenSocietyCommit).sequence)).toEqual(
      Array.from({ length: last! - first! + 1 }, (_, index) => first! + index),
    );
    // Rotation happens before the append that would start past the limit.
    expect(bytes.length).toBeLessThan(STORAGE.segmentBytes + largest);
  }
  const journal = reopen(t.root, STORAGE);
  expect(journal.commits).toEqual(written);
  for (const page of [1, 3, 7]) {
    const paged: OpenSocietyCommit[] = [];
    for (let sequence = 1; sequence <= written.length; sequence += page)
      paged.push(...journal.readCommits(sequence, page));
    expect(paged).toEqual(written);
  }
  expect(journal.readCommits(written.length + 1, 4)).toEqual([]);
  expect(journal.hashAt(written.length)).toBe(written.at(-1)!.hash);
  const unlocked: OpenSocietyCommit[] = [];
  forEachCommittedRecord(t.root, (commit) => unlocked.push(commit));
  expect(unlocked).toEqual(written);
  // A replica paged from the rotated source, itself rotating, reaches the same state.
  const replicaRoot = directory();
  const replica = new OpenSocietyJournal(replicaRoot, t.manifest, { replica: true, ...STORAGE });
  handles.push(replica);
  const source = { sequence: 0, hash: digest(t.manifest) };
  for (let after = source; after.sequence < written.length; ) {
    const page = readSocietyCommitPage(journal, after, 5);
    for (const record of page.records) replica.receive(record);
    after = page.next;
  }
  expect(digest(replica.state)).toBe(digest(t.live));
  replica.close();
  expect(sealed(replicaRoot).length).toBeGreaterThanOrEqual(3);
  const resumed = new SocietyCommitReplica(replicaRoot);
  handles.push(resumed);
  expect(resumed.cursor).toEqual({ sequence: written.length, hash: written.at(-1)!.hash });
  expect(digest(resumed.state)).toBe(digest(t.live));
  // Appending after reopening continues the current segment and the chain.
  journal.close();
  const r = new OpenSocietyRuntime(t.root, undefined, STORAGE);
  handles.push(r);
  expect(r.advanceTime(60_000, 'after-reopen').ok).toBe(true);
  expect(r.journal.commitAt(written.length + 1).previousHash).toBe(written.at(-1)!.hash);
  expect(records(t.root)).toEqual(r.journal.commits);
});

test('one record per segment: a journal far larger than any segment opens, replays and verifies', () => {
  const t = town({ segmentBytes: 1, snapshotBytes: 1 }, 2);
  const written = records(t.root);
  expect(sealed(t.root)).toHaveLength(written.length - 1);
  expect(digest(fullReplay(t.root))).toBe(digest(t.live));
  const journal = reopen(t.root, { segmentBytes: 1, snapshotBytes: Number.MAX_SAFE_INTEGER });
  expect(journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(journal.commits).toEqual(written);
  journal.close();
  expect(verifyOpenSocietyJournal(t.root).commits).toBe(written.length);
});

test('lines are read in bounded chunks, including records longer than a chunk', () => {
  const root = directory();
  const path = join(root, 'lines');
  const lines = ['a', '', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'cc', 'd'.repeat(100)];
  writeFileSync(path, `${lines.join('\n')}\npartial`);
  const fd = openSync(path, 'r');
  try {
    const seen: [string, number][] = [];
    const size = readFileSync(path).length;
    const tail = forEachLine(
      fd,
      0,
      size,
      (line, offset) => void seen.push([line.toString(), offset]),
      7,
    );
    expect(seen).toEqual([
      ['a', 0],
      ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 3],
      ['cc', 34],
      ['d'.repeat(100), 37],
    ]);
    expect(tail.toString()).toBe('partial');
    // A sub-range starting mid-file, and an early stop.
    const later: number[] = [];
    forEachLine(fd, 34, size, (_line, offset) => void later.push(offset), 5);
    expect(later).toEqual([34, 37]);
    let visits = 0;
    expect(forEachLine(fd, 0, size, () => ++visits === 2, 3)).toHaveLength(0);
    expect(visits).toBe(2);
  } finally {
    closeSync(fd);
  }
});

test('a corrupted, partial or interrupted snapshot falls back to an older one, then to full replay', () => {
  const t = town();
  const [older, newer] = snapshots(t.root) as [string, string];
  const bytes = readFileSync(newer);
  writeFileSync(
    newer,
    Buffer.concat([bytes.subarray(0, 100), Buffer.from('X'), bytes.subarray(101)]),
  );
  writeFileSync(join(snapshotDir(t.root), '.tmp-interrupted'), bytes.subarray(0, 50));
  let journal = reopen(t.root);
  expect(journal.openedFromSnapshot).toBe(sequenceOf(older));
  expect(digest(journal.state)).toBe(digest(t.live));
  expect(existsSync(join(snapshotDir(t.root), '.tmp-interrupted'))).toBe(false);
  journal.close();
  truncateSync(newer, bytes.length >> 1); // a partial write that somehow got its final name
  truncateSync(older, 10);
  journal = reopen(t.root);
  expect(journal.openedFromSnapshot).toBe(0);
  expect(digest(journal.state)).toBe(digest(t.live));
  expect(journal.state).toEqual(t.live);
  journal.close();
  // The next opening with the normal cadence writes a fresh snapshot and prunes the damaged ones.
  reopen(t.root, STORAGE).close();
  const [fresh] = snapshots(t.root).slice(-1);
  expect(sequenceOf(fresh!)).toBe(t.live.revision);
  expect(reopen(t.root).openedFromSnapshot).toBe(t.live.revision);
});

test('a damaged or missing index is never trusted and is rebuilt identically', () => {
  const t = town();
  const indexPath = join(t.root, 'journal-index.bin');
  const original = readFileSync(indexPath);
  const newest = sequenceOf(snapshots(t.root)[1]!);
  const damaged = Buffer.from(original);
  damaged[5] = damaged[5]! ^ 1;
  writeFileSync(indexPath, damaged);
  let journal = reopen(t.root);
  expect(journal.openedFromSnapshot).toBe(0);
  expect(digest(journal.state)).toBe(digest(t.live));
  journal.close();
  expect(readFileSync(indexPath)).toEqual(original);
  rmSync(indexPath);
  journal = reopen(t.root);
  expect(journal.openedFromSnapshot).toBe(0);
  journal.close();
  expect(readFileSync(indexPath)).toEqual(original);
  // An index shorter than the newest snapshot's prefix falls back to the older snapshot.
  truncateSync(indexPath, (newest - 1) * 48);
  journal = reopen(t.root);
  expect(journal.openedFromSnapshot).toBe(sequenceOf(snapshots(t.root)[0]!));
  expect(digest(journal.state)).toBe(digest(t.live));
  journal.close();
  expect(reopen(t.root).openedFromSnapshot).toBe(newest);
});

test('corrupted segments, broken chains and missing segments fail closed', () => {
  const t = town();
  const written = records(t.root);
  const newest = sequenceOf(snapshots(t.root)[1]!);
  const pristine = directory();
  cpSync(t.root, pristine, { recursive: true });
  const restore = () => {
    rmSync(t.root, { recursive: true, force: true });
    cpSync(pristine, t.root, { recursive: true });
  };
  // After the snapshot: replay checks every hash.
  corrupt(t.root, written.length);
  expect(() => reopen(t.root)).toThrow('invalid-open-society-journal-hash');
  restore();
  // Before every snapshot: opening does not replay it, but no read returns it and the full
  // verification refuses the journal.
  corrupt(t.root, 2);
  const journal = reopen(t.root);
  expect(() => journal.commitAt(2)).toThrow('journal-read-mismatch');
  journal.close();
  expect(() => verifyOpenSocietyJournal(t.root)).toThrow('invalid-open-society-journal-hash');
  restore();
  // A re-hashed record that does not link to its predecessor.
  const last = records(t.root).at(-1)!;
  const body: Record<string, unknown> = { ...last, previousHash: '0'.repeat(64) };
  delete body['hash'];
  const relinked = { ...body, hash: digest(body) };
  const active = join(t.root, 'journal.jsonl');
  const lines = readFileSync(active, 'utf8').trimEnd().split('\n');
  lines[lines.length - 1] = stableJson(relinked);
  writeFileSync(active, `${lines.join('\n')}\n`);
  expect(() => reopen(t.root)).toThrow('invalid-open-society-journal-hash');
  restore();
  // A missing middle segment, and a shortened sealed segment before the snapshot.
  const segments = sealed(t.root);
  rmSync(segments[1]!);
  expect(() => reopen(t.root)).toThrow('journal-segment-gap');
  restore();
  const first = readFileSync(segments[0]!, 'utf8').trimEnd().split('\n');
  expect(Number(/-(\d{12})\.jsonl$/.exec(segments[0]!)![1])).toBeLessThan(newest);
  writeFileSync(segments[0]!, `${first.slice(0, -1).join('\n')}\n`);
  expect(() => reopen(t.root)).toThrow('journal-snapshot-conflict');
  restore();
  expect(digest(reopen(t.root).state)).toBe(digest(t.live));
});

test('a snapshot that disagrees with the journal fails closed; a forged one is caught by full verification', () => {
  const t = town();
  const newest = snapshots(t.root)[1]!;
  const pristine = directory();
  cpSync(t.root, pristine, { recursive: true });
  corrupt(t.root, sequenceOf(newest));
  expect(() => reopen(t.root)).toThrow('journal-snapshot-conflict');
  rmSync(t.root, { recursive: true, force: true });
  cpSync(pristine, t.root, { recursive: true });
  // Without the journal behind it a self-consistent snapshot still proves its commit happened.
  rmSync(join(t.root, 'journal-index.bin'));
  for (const path of sealed(t.root).filter((path) => sequenceOf(path) > 1)) rmSync(path);
  rmSync(join(t.root, 'journal.jsonl'));
  expect(() => reopen(t.root)).toThrow('journal-missing-snapshotted-commits');
  rmSync(t.root, { recursive: true, force: true });
  cpSync(pristine, t.root, { recursive: true });
  // The hash is not a signature: a rewritten snapshot with matching digests opens, and only the
  // explicit replay from genesis exposes it.
  const snapshot = JSON.parse(readFileSync(newest, 'utf8')) as { state: OpenSocietyState };
  const forgedSpace = { ...snapshot.state.information.spaces['notes']!, title: 'Forged' };
  snapshot.state = {
    ...snapshot.state,
    information: {
      ...snapshot.state.information,
      spaces: { ...snapshot.state.information.spaces, notes: forgedSpace },
    },
  };
  const forged = Buffer.from(JSON.stringify(snapshot));
  rmSync(newest);
  writeFileSync(
    join(
      snapshotDir(t.root),
      `${String(sequenceOf(newest)).padStart(12, '0')}-${createHash('sha256').update(forged).digest('hex')}.json`,
    ),
    forged,
  );
  expect(reopen(t.root).state.information.spaces['notes']!.title).toBe('Forged');
  handles.splice(0).forEach((handle) => handle.close());
  expect(() => verifyOpenSocietyJournal(t.root)).toThrow(/journal-(snapshot-)?state-mismatch/);
});

test('crash states around snapshots and rotation reopen to the same state and continue', () => {
  const t = town({ segmentBytes: 16 * 1024 * 1024, snapshotBytes: 1 });
  expect(sealed(t.root)).toEqual([]);
  // Died right after a snapshot at the tip, before the next append would rotate the segment.
  rmSync(snapshotDir(t.root), { recursive: true });
  reopen(t.root, { segmentBytes: 16 * 1024 * 1024, snapshotBytes: 1 }).close();
  expect(sequenceOf(snapshots(t.root).at(-1)!)).toBe(t.live.revision);
  const small = { segmentBytes: 4096, snapshotBytes: Number.MAX_SAFE_INTEGER };
  let r = new OpenSocietyRuntime(t.root, undefined, small);
  handles.push(r);
  expect(r.journal.openedFromSnapshot).toBe(t.live.revision);
  expect(digest(r.state)).toBe(digest(t.live));
  expect(r.advanceTime(60_000, 'rotates').ok).toBe(true);
  r.close();
  expect(sealed(t.root).map((path) => /[^/]+$/.exec(path)![0])).toEqual([
    `000000000001-${String(t.live.revision).padStart(12, '0')}.jsonl`,
  ]);
  const afterRotation = records(t.root);
  // Died between the rename that seals a segment and the first append to the new one.
  const before = reopen(t.root).state;
  handles.splice(0).forEach((handle) => handle.close());
  renameSync(
    join(t.root, 'journal.jsonl'),
    join(
      segmentDir(t.root),
      `${String(afterRotation.length).padStart(12, '0')}-${String(afterRotation.length).padStart(12, '0')}.jsonl`,
    ),
  );
  r = new OpenSocietyRuntime(t.root, undefined, small);
  handles.push(r);
  expect(digest(r.state)).toBe(digest(before));
  expect(r.advanceTime(60_000, 'after-seal').ok).toBe(true);
  r.close();
  expect(records(t.root).map((commit) => commit.sequence)).toEqual(
    Array.from({ length: afterRotation.length + 1 }, (_, index) => index + 1),
  );
  expect(verifyOpenSocietyJournal(t.root).commits).toBe(afterRotation.length + 1);
});

test('an incomplete tail after rotation is refused, then recovered without losing a commit', () => {
  const t = town();
  const active = join(t.root, 'journal.jsonl');
  const prefix = readFileSync(active);
  const segments = sealed(t.root).map((path) => readFileSync(path));
  appendFileSync(active, '{"worldEvents":[{"type":"unfinished');
  const damaged = readFileSync(active);
  expect(() => reopen(t.root)).toThrow('truncated-open-society-journal');
  const report = recoverOpenSocietyJournal(t.root);
  expect(report).toMatchObject({
    action: 'removed-incomplete-tail',
    throughRevision: t.live.revision,
  });
  expect(readFileSync(report.backupPath!)).toEqual(damaged);
  expect(readFileSync(active)).toEqual(prefix);
  expect(sealed(t.root).map((path) => readFileSync(path))).toEqual(segments);
  const r = new OpenSocietyRuntime(t.root, undefined, NO_NEW_SNAPSHOT);
  handles.push(r);
  expect(r.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(r.state)).toBe(digest(t.live));
  expect(r.invoke(t.a, { name: 'spaces.create', arguments: t.space, requestId: 'space' })).toEqual(
    t.spaceResult,
  );
  r.close();
  // A whole final record that lost only its newline is kept.
  writeFileSync(active, prefix.subarray(0, -1));
  expect(recoverOpenSocietyJournal(t.root).action).toBe('completed-record-newline');
  expect(readFileSync(active)).toEqual(prefix);
  expect(digest(reopen(t.root).state)).toBe(digest(t.live));
});

test('a duplicate of a request from before the snapshot is detected on replay', () => {
  const t = town();
  const written = records(t.root);
  const original = written.find((commit) => commit.requestId === 'space')!;
  const last = written.at(-1)!;
  const body = {
    schemaVersion: last.schemaVersion,
    sequence: last.sequence + 1,
    actorId: original.actorId,
    requestId: original.requestId,
    fingerprint: original.fingerprint,
    capability: original.capability,
    at: last.at,
    result: { ...original.result, revision: last.sequence + 1 },
    previousHash: last.hash,
  };
  appendFileSync(join(t.root, 'journal.jsonl'), `${stableJson({ ...body, hash: digest(body) })}\n`);
  expect(() => reopen(t.root)).toThrow('duplicate-journal-request');
});

test('request index: colliding key hashes return every candidate, and growth keeps all entries', () => {
  const index = new CommitIndex();
  const hash = (n: number) => n.toString(16).padStart(64, '0');
  const collide = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
  for (let sequence = 1; sequence <= 5000; sequence++)
    index.push(
      indexEntry(
        hash(sequence),
        sequence % 1000 === 0 ? collide : requestKeyHash('actor', `request-${sequence}`),
        sequence * 10,
      ),
    );
  expect(index.length).toBe(5000);
  expect(index.requestCandidates(collide)).toEqual(
    expect.arrayContaining([1000, 2000, 3000, 4000, 5000]),
  );
  expect(index.requestCandidates(collide)).toHaveLength(5);
  expect(index.requestCandidates(requestKeyHash('actor', 'request-4321'))).toEqual([4321]);
  expect(index.requestCandidates(requestKeyHash('actor', 'missing'))).toEqual([]);
  expect(index.hashAt(4321)).toBe(hash(4321));
  expect(index.offsetAt(4321)).toBe(43210);
});
