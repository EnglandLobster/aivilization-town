import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { digest } from './journal';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
/**
 * With immigration off a town is the town of the code before resident-immigration-v1: these
 * digests were captured by running this same script at 0f0361ec, the commit this work started
 * from. The script crosses two day boundaries, where arrivals would be evaluated.
 * The manifest records the capability catalog and Skill versions, so its digest and the journal's
 * (whose first record is the manifest) were re-captured when those became v70 and v81; the
 * manifest differed in those two lines only and the state digest is the original.
 */
const PINNED = {
  state: '4643e6d42f6a00e9ae0545a912b010e9b6dd75eee5ebb9c1b92b0bede17d3c0f',
  journal: '5ec5a57be72e642993ab1ad5bcb9cf86c36cc70f75fb531d410cb7d373b70065',
  manifest: 'a93a97d566b0a0ca76b231fdd6272ff1964d2a4a8ba1b4cd94c0e11265406c81',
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
  const journal = createHash('sha256')
    .update(readFileSync(join(root, 'journal.jsonl')))
    .digest('hex');
  expect({ state, journal, manifest: digest(manifest) }).toEqual(PINNED);
});
