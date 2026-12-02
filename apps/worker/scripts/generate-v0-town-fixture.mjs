// Generates the historical v0 fixture town (town-definition refactor, step 0 guard rails).
// A scripted test fixture, not resident behaviour and not run evidence: no model is involved and
// every action below is chosen by this script.
//
// Run once, from a clean checkout of the commit the fixture records, against that commit's build:
//   pnpm --filter '@aivilization/worker...' build
//   node apps/worker/scripts/generate-v0-town-fixture.mjs OUT_DIR
// OUT_DIR must not exist. Only manifest.json and journal.jsonl are written there: everything else
// a town directory holds (indexes, snapshots, resident history, the writer lock) is derived and
// rebuilt on open, and an open-society runtime keeps no credentials. Never regenerate a committed
// fixture in place: it records what an older build wrote. A new fixture goes in a new directory.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createTownManifest, OpenSocietyRuntime } from '@aivilization/worker';

const [outArg] = process.argv.slice(2);
assert.ok(outArg, 'usage: generate-v0-town-fixture.mjs OUT_DIR');
const out = resolve(outArg);
assert.ok(!existsSync(out), `${out} already exists`);

const scratch = mkdtempSync(join(tmpdir(), 'v0-town-fixture-'));
try {
  // What `pnpm residents init --count 2 --initialization settled` builds, with a fixed seed.
  const manifest = createTownManifest({ count: 2, seed: 'v0-fixture', initialization: 'settled' });
  const runtime = new OpenSocietyRuntime(scratch, manifest);
  try {
    const [a, b] = manifest.residents.map((resident) => resident.id);
    let n = 0;
    const act = (actor, name, args) => {
      runtime.beginTurn(actor);
      const result = runtime.invoke(actor, { name, arguments: args, requestId: `fixture-${++n}` });
      runtime.finishTurn(actor, { summary: 'scripted fixture' });
      assert.ok(result.ok, `${name}: ${result.error}`);
    };
    const advance = (ms) => assert.ok(runtime.advanceTime(ms, `fixture-advance-${++n}`).ok);
    act(a, 'world.observe', { view: 'self' });
    act(a, 'world.move', { targetLocationId: 'workshop' });
    act(b, 'messages.send', { recipientId: a, content: 'See you at the market.' });
    act(b, 'world.move', { targetLocationId: 'market' });
    advance(15 * 60_000); // the walk to the workshop takes 14 minutes
    // Both residents start as public Cleaners; an hour of public labor pays a public wage.
    act(a, 'world.work', { occupationName: 'Cleaner', laborSeconds: 3600 });
    advance(3_600_000);
    act(a, 'world.eat', { commodityName: 'Apple', quantity: 1 });
    // Past the first day boundary: the public recruitment and exam cycles complete.
    advance(23 * 3_600_000);
  } finally {
    runtime.close();
  }
  mkdirSync(out, { recursive: true });
  for (const file of ['manifest.json', 'journal.jsonl'])
    copyFileSync(join(scratch, file), join(out, file));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
