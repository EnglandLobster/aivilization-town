/**
 * A historical v0 town must keep opening and replaying to the same state (town-definition
 * refactor, step 0 guard rails). `testFixtures/v0TownCents/` holds the manifest and journal the
 * `money-cents-v1` build wrote (see its README): two residents, a walk, a message, an hour of public
 * labor paid as a public wage, a meal, and a day boundary with the public recruitment and exam
 * cycles. Towns founded before `money-cents-v1` replay at the `society-gen1` tag only.
 *
 * HOW TO UPDATE THESE PINS. Do not. The fixture's bytes are history, and the state they replay to
 * is what every later build must reproduce. If a change makes this fail, the change alters how
 * existing towns open or replay: fix the change, or, if an old town is meant to read differently,
 * say so in the commit and get the owner's agreement before re-pinning. Never regenerate the
 * fixture in place; a new fixture goes in a new directory.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { digest } from './journal';
import { OpenSocietyRuntime } from './runtime';

const FIXTURE = join(import.meta.dirname, 'testFixtures', 'v0TownCents');
const FILES = ['manifest.json', 'journal.jsonl'] as const;
const PINNED = {
  /** sha256 of the committed files: proves the fixture itself was not edited. */
  manifestBytes: 'd43d9aa5382e1716cb748e74b3a628aebbc36ef18f9cc6892ed398837dc8a80e',
  journalBytes: '3acbf3c9f6647d67e50a46169df1e16146e3eab5ab99ed8c421f861d5aecdd9d',
  /** The replayed world projection, and the whole replayed runtime state that contains it. */
  world: '45fae9985cfd6b13f954872ce42e452cfaaf0dbe9298108f748e0b6c4b915673',
  state: 'd5a70b766faea964087e23aa3d4ae998aa48a62bfa432b00ff6bb9febbc5a961',
};

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

/** sha256 of a file's bytes, as `sha256sum` prints it. */
function bytesDigest(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

test('the v0 fixture town opens and replays to its pinned state', () => {
  // The runtime opens a copy: opening writes derived files (index, history, lock) next to it.
  const root = mkdtempSync(join(tmpdir(), 'v0-historical-town-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  for (const file of FILES) copyFileSync(join(FIXTURE, file), join(root, file));

  // Opening also recomputes the world policies from today's code and refuses a mismatch with the
  // ones the manifest recorded (`world-policy-version-mismatch`).
  const runtime = new OpenSocietyRuntime(root);
  const state = structuredClone(runtime.state);
  runtime.close();
  expect({
    manifestBytes: bytesDigest(join(FIXTURE, 'manifest.json')),
    journalBytes: bytesDigest(join(FIXTURE, 'journal.jsonl')),
    world: digest(state.world),
    state: digest(state),
  }).toEqual(PINNED);

  // What the journal records, so a reader can see the fixture covers what it claims.
  const world = state.world;
  expect(world.clock.now).toBe(24 * 3_600_000 + 15 * 60_000);
  expect(Object.keys(world.agents)).toEqual(['resident-0001', 'resident-0002']);
  const sessions = Object.values(world.publicLabor!.process.sessions);
  expect(sessions).toMatchObject([{ actorId: 'resident-0001', status: 'completed' }]);
  expect(sessions[0]!.paidCents).toBeGreaterThan(0);

  // Opening wrote nothing to the history, and a second open (from the derived files the first
  // left behind) reaches the same state.
  for (const file of FILES)
    expect(bytesDigest(join(root, file))).toBe(bytesDigest(join(FIXTURE, file)));
  const reopened = new OpenSocietyRuntime(root);
  cleanup.push(() => reopened.close());
  expect(reopened.state).toEqual(state);
});

test('a town founded before money-cents-v1 is refused by name, never read as cents', () => {
  // The manifest alone (its journal's hash chain starts from the original manifest bytes).
  const root = mkdtempSync(join(tmpdir(), 'v0-yuan-town-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(join(FIXTURE, 'manifest.json'), join(root, 'manifest.json'));
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as {
    provenance: Record<string, unknown>;
  };
  delete manifest.provenance['money'];
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest));
  expect(() => new OpenSocietyRuntime(root)).toThrow('town-predates-money-cents-v1');
});
