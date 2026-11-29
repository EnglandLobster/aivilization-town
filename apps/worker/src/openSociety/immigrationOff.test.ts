import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { digest } from './journal';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { journalRecordsDigest } from './testFixtures/journalRecords';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
/**
 * With immigration off a town is the town of the code before resident-immigration-v1: these
 * digests were captured by running this same script at 0f0361ec, the commit this work started
 * from. The script crosses two day boundaries, where arrivals would be evaluated.
 * The manifest is compared without the capability catalog and Skill versions it names, and the
 * journal without its hash chain (which starts from the manifest digest), so a version bump does
 * not move these pins. State and journal were re-captured once, when compacted advances began to
 * keep the world sequence number they reached (`worldSequenceThrough`).
 */
const PINNED = {
  state: '9c20d6730078fa08c55a40872dccab500dcfa3926860110a610279818c5f9336',
  journalRecords: '40aae764180f16ab6f94e1528653f5c35322d4871ee0f328bfee6e3afea6c9a2',
  manifest: '43f2613a0bf980772f75a546c250866abae1207a1e10982f2151458e97dc3d92',
};
test('immigration off: manifest, state and journal bytes are those of the code before it', () => {
  const root = mkdtempSync(join(tmpdir(), 'immigration-off-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({ count: 4, seed: 'off', initialization: 'settled' });
  const r = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => r.close());
  const ids = manifest.residents.map((x) => x.id);
  let n = 0;
  for (let day = 0; day < 2; day++) {
    for (const [i, id] of ids.entries()) {
      r.beginTurn(id);
      r.invoke(id, { name: 'world.observe', arguments: { view: 'self' }, requestId: `o-${++n}` });
      r.invoke(id, {
        name: 'messages.send',
        arguments: { recipientId: ids[(i + 1) % ids.length], content: `day ${day}` },
        requestId: `m-${++n}`,
      });
      r.invoke(id, {
        name: 'world.move',
        arguments: { targetLocationId: i % 2 ? 'market' : 'school' },
        requestId: `v-${++n}`,
      });
      r.finishTurn(id, { summary: 'scripted' });
    }
    for (let step = 0; step < 5; step++)
      expect(r.advanceTime(6 * 3_600_000, `a-${++n}`).ok).toBe(true);
  }
  const state = digest(r.state);
  const { capabilityCatalog, residentSkill, ...provenance } = manifest.provenance as Record<
    string,
    unknown
  >;
  void capabilityCatalog;
  void residentSkill;
  expect({
    state,
    journalRecords: journalRecordsDigest(root),
    manifest: digest({ ...manifest, provenance }),
  }).toEqual(PINNED);
});
