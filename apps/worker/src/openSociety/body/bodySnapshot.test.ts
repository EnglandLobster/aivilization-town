import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest, TOWN_BODY_FEATURES } from '../runProfile';
import { verifyOpenSocietyJournal } from '../journal';
import { snapshotJson, writeSnapshotFile } from '../journalStorage';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});
const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'body-snapshot-'));
  clean.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a pre-fix enabled snapshot without interruptClock restores and verifies from genesis', () => {
  const dir = root();
  const manifest = createTownManifest({ profile: 'county-g2', count: 40, ...TOWN_BODY_FEATURES });
  const storage = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
  const live = new OpenSocietyRuntime(dir, manifest, storage);
  const [a] = manifest.residents.map((resident) => resident.id) as [string, string];
  live.beginTurn(a);
  expect(
    live.invoke(a, {
      name: 'schedule.remind',
      arguments: { id: 'clock-check', at: live.state.world.clock.now + 60_000, text: 'x' },
      requestId: 'clock-check-reminder',
    }).ok,
  ).toBe(true);
  live.finishTurn(a, { summary: 'snapshot' });
  live.close();

  const snapshotDir = join(dir, 'journal-snapshots');
  const file = readdirSync(snapshotDir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .at(-1)!;
  const snapshot = JSON.parse(readFileSync(join(snapshotDir, file), 'utf8')) as {
    state: Record<string, unknown>;
    sequence: number;
  };
  // Simulate a snapshot written before `interruptClock` became part of the state.
  delete snapshot.state.interruptClock;
  writeSnapshotFile(dir, snapshot.sequence, Buffer.from(snapshotJson(snapshot)), 2);
  rmSync(join(snapshotDir, file), { force: true });

  const restored = new OpenSocietyRuntime(dir);
  clean.push(() => restored.close());
  expect(restored.state.interruptClock).toBeDefined();
  expect(restored.journal.openedFromSnapshot).toBe(snapshot.sequence);

  const replica = root();
  cpSync(dir, replica, { recursive: true });
  rmSync(join(replica, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(replica, 'journal-index.bin'), { force: true });
  rmSync(join(replica, 'writer.lock'), { force: true });
  const full = new OpenSocietyRuntime(replica);
  clean.push(() => full.close());
  expect(restored.state).toEqual(full.state);
  const revision = restored.state.revision;
  restored.close();
  full.close();
  expect(verifyOpenSocietyJournal(dir).commits).toBe(revision);
});
