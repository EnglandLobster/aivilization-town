import { mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './runProfile';
import {
  OpenSocietyJournal,
  digest,
  recoverOpenSocietyJournal,
  verifyOpenSocietyJournal,
} from './journal';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});

const rootOf = (name: string) => {
  const root = mkdtempSync(join(tmpdir(), `${name}-`));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

const manifestOf = (journalGroupCommit: boolean) =>
  createTownManifest({
    profile: 'town-interdependent-v1',
    count: 3,
    initialization: 'settled',
    ...(journalGroupCommit ? { journalGroupCommit: true } : {}),
  });

/** One command opportunity: beginTurn, one observe and finishTurn commit three times. */
const call = (runtime: OpenSocietyRuntime, actor: string, id: string) => {
  runtime.beginTurn(actor);
  const result = runtime.invoke(actor, {
    name: 'world.observe',
    arguments: { view: 'self' },
    requestId: id,
  });
  runtime.finishTurn(actor, { summary: 'group-commit' });
  expect(result.ok, result.error).toBe(true);
};

test('a new town records journal-group-commit-v1; an old town records nothing', () => {
  const grouped = manifestOf(true);
  expect(grouped.journalPolicy).toEqual({ version: 'journal-group-commit-v1' });
  const plain = manifestOf(false);
  expect('journalPolicy' in plain).toBe(false);

  const groupedRoot = rootOf('group-manifest');
  new OpenSocietyJournal(groupedRoot, grouped).close();
  const written = JSON.parse(readFileSync(join(groupedRoot, 'manifest.json'), 'utf8')) as {
    journalPolicy?: unknown;
  };
  expect(written.journalPolicy).toEqual({ version: 'journal-group-commit-v1' });

  const plainRoot = rootOf('plain-manifest');
  new OpenSocietyJournal(plainRoot, plain).close();
  expect(readFileSync(join(plainRoot, 'manifest.json'), 'utf8')).not.toContain('journalPolicy');
});

test('a commit group shares one fsync and its receipts are the ones a replay reads back', () => {
  const root = rootOf('group-fsync');
  const runtime = new OpenSocietyRuntime(root, manifestOf(true));
  clean.push(() => runtime.close());
  expect(runtime.journal.groupCommit).toBe(true);
  const before = runtime.journal.fsyncCount;
  const [a, b] = runtime.manifest.residents.map((x) => x.id) as [string, string];
  runtime.runInCommitGroup(() => {
    call(runtime, a, 'g1');
    call(runtime, a, 'g2');
    call(runtime, b, 'g3');
  });
  // One group, one fsync, however many commits (each call commits begin, observe and finish).
  expect(runtime.journal.fsyncCount).toBe(before + 1);
  expect(runtime.state.revision).toBe(10);
  const live = digest(runtime.state);
  const receipt = runtime.journal.lookup(a, 'g1');
  expect(receipt?.result.ok).toBe(true);

  runtime.close();
  expect(verifyOpenSocietyJournal(root).commits).toBe(10);
  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  expect(digest(reopened.state)).toBe(live);
  expect(reopened.journal.lookup(a, 'g1')?.result).toEqual(receipt?.result);
});

test('without the policy every commit still syncs, and both towns write the same journal bytes', () => {
  const script = (runtime: OpenSocietyRuntime, actor: string) => {
    for (let i = 0; i < 4; i++) call(runtime, actor, `same-${i}`);
  };
  const plainRoot = rootOf('plain-bytes');
  const plain = new OpenSocietyRuntime(plainRoot, manifestOf(false));
  clean.push(() => plain.close());
  const before = plain.journal.fsyncCount;
  script(plain, plain.manifest.residents[0]!.id);
  expect(plain.journal.fsyncCount).toBe(before + 12);
  const plainBytes = readFileSync(join(plainRoot, 'journal.jsonl'), 'utf8');

  const groupedRoot = rootOf('group-bytes');
  const grouped = new OpenSocietyRuntime(groupedRoot, manifestOf(true));
  clean.push(() => grouped.close());
  script(grouped, grouped.manifest.residents[0]!.id);
  const groupedBytes = readFileSync(join(groupedRoot, 'journal.jsonl'), 'utf8');

  // The policy changes when bytes are synced, never which commits are written. The hash chain
  // differs only because the manifest (and so its hash) differs between the two towns.
  const bodies = (text: string) =>
    text
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const record = JSON.parse(line) as Record<string, unknown>;
        delete record.hash;
        delete record.previousHash;
        return record;
      });
  expect(bodies(groupedBytes)).toEqual(bodies(plainBytes));
  expect(digest(grouped.state)).toBe(digest(plain.state));
});

test('a crash keeps every confirmed group and drops only the unconfirmed tail record', () => {
  const root = rootOf('group-crash');
  const runtime = new OpenSocietyRuntime(root, manifestOf(true));
  const actor = runtime.manifest.residents[0]!.id;
  call(runtime, actor, 'before-group');
  const confirmed = digest(runtime.state);
  // A second, confirmed group is durable on its own.
  runtime.runInCommitGroup(() => {
    call(runtime, actor, 'in-group-1');
    call(runtime, actor, 'in-group-2');
  });
  // An unconfirmed group: its first record is written, then the crash cuts the second.
  let afterOne = '';
  runtime.runInCommitGroup(() => {
    runtime.beginTurn(actor);
    const observed = runtime.invoke(actor, {
      name: 'world.observe',
      arguments: { view: 'self' },
      requestId: 'tail-observe',
    });
    expect(observed.ok, observed.error).toBe(true);
    afterOne = digest(runtime.state);
    runtime.finishTurn(actor, { summary: 'cut' });
  });
  runtime.close();

  // A crash while the second record of the unconfirmed group was being written: the line is cut.
  const journalPath = join(root, 'journal.jsonl');
  const bytes = readFileSync(journalPath);
  truncateSync(journalPath, statSync(journalPath).size - 40);
  expect(bytes.length).toBeGreaterThan(40);

  const report = recoverOpenSocietyJournal(root);
  expect(report.action).toBe('removed-incomplete-tail');
  expect(verifyOpenSocietyJournal(root).commits).toBe(12);
  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  // The cut record is gone; every earlier commit, in confirmed and unconfirmed groups alike,
  // survived and the state is exactly the one before that record.
  expect(reopened.state.revision).toBe(12);
  expect(digest(reopened.state)).toBe(afterOne);
  expect(digest(reopened.state)).not.toBe(confirmed);
});

test('a crash that cuts the journal at a commit boundary loses only whole unconfirmed records', () => {
  const root = rootOf('group-crash-boundary');
  const runtime = new OpenSocietyRuntime(root, manifestOf(true));
  const actor = runtime.manifest.residents[0]!.id;
  let afterTwoCalls = '';
  runtime.runInCommitGroup(() => {
    call(runtime, actor, 'boundary-1');
    call(runtime, actor, 'boundary-2');
    afterTwoCalls = digest(runtime.state);
    call(runtime, actor, 'boundary-3');
  });
  runtime.close();
  const journalPath = join(root, 'journal.jsonl');
  const lines = readFileSync(journalPath, 'utf8').split('\n').filter(Boolean);
  expect(lines).toHaveLength(10);
  writeFileSync(journalPath, `${lines.slice(0, 7).join('\n')}\n`);

  expect(verifyOpenSocietyJournal(root).commits).toBe(7);
  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  expect(reopened.state.revision).toBe(7);
  expect(digest(reopened.state)).toBe(afterTwoCalls);
});
