/**
 * A historical v0 town must keep opening and replaying to the same state (town-definition
 * refactor, step 0 guard rails). `testFixtures/v0Town/` holds the manifest and journal a build of
 * e7fd90ed wrote (see its README): two residents, a walk, a message, an hour of public labor paid
 * as a public wage, a meal, and a day boundary with the public recruitment and exam cycles.
 *
 * HOW TO UPDATE THESE PINS. Do not. The fixture's bytes are history, and the state they replay to
 * is what every later build must reproduce. If a change makes this fail, the change alters how
 * existing towns open or replay: fix the change, or, if an old town is meant to read differently,
 * say so in the commit and get the owner's agreement before re-pinning. Never regenerate the
 * fixture in place; a new fixture goes in a new directory.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { digest } from './journal';
import { OpenSocietyRuntime } from './runtime';

const FIXTURE = join(import.meta.dirname, 'testFixtures', 'v0Town');
const FILES = ['manifest.json', 'journal.jsonl'] as const;
const PINNED = {
  /** sha256 of the committed files: proves the fixture itself was not edited. */
  manifestBytes: 'e8611c0c36c1094cac145fb6aee74faed4f2d51b6392d586d42da76dd59f937c',
  journalBytes: '89bbd7967dff5d12d34c8f6c3b51af2bea34e7639c018f1097e476587cdd0be5',
  /** The replayed world projection, and the whole replayed runtime state that contains it. */
  world: 'bf289854d92dbfdef78391b193205d2138b030e542005e0beadf12ddefe6310c',
  state: 'b306e7256c3490c22cec275a0a80dc6fc75ec32177aba8679aa15e3d47bcc051',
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
  expect(sessions[0]!.paidMicros).toBeGreaterThan(0);

  // Opening wrote nothing to the history, and a second open (from the derived files the first
  // left behind) reaches the same state.
  for (const file of FILES)
    expect(bytesDigest(join(root, file))).toBe(bytesDigest(join(FIXTURE, file)));
  const reopened = new OpenSocietyRuntime(root);
  cleanup.push(() => reopened.close());
  expect(reopened.state).toEqual(state);
});
