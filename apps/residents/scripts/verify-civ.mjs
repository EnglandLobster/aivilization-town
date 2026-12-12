// W5 `verify:civ` (RFC W5 §6 S13, §11; block Ⅰ + W5.F). Engineering acceptance only: scripted
// fixtures and the compiled CLI in deterministic clock mode, no model and no live civilization.
//
// 1. The block Ⅰ and W5.F moats (vitest): the coordinator over the golden federation (trade
//    chain, CV1–CV3 at every checkpoint, crash recovery exactly once, CA1–CA4, each town replays
//    alone), the bank dividend guard (Item 27 regression) and the cross-block run on the real
//    members (trade + migration + gazette + guard + body-input-v2 + observatory + replay).
// 2. The compiled CLI on the real preset: `civ init --preset civilization-2024-v5` founds three
//    150-person member towns with every W5 key; a second init is refused; `civ run --mode clock`
//    runs 26 one-hour epochs (each town publishes its midnight gazette to both neighbours); a second
//    run resumes from the last checkpoint; `civ status` and `civ verify` agree; a tampered ledger
//    is refused; each member town verifies alone (`verify-journal`).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = join(here, '..', '..', '..');
const cli = join(here, '..', 'dist', 'cli.js');
const step = (name) => process.stdout.write(`verify:civ: ${name}\n`);
const run = (...args) => {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};
const json = (...args) => {
  const result = run(...args);
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
  return JSON.parse(result.stdout);
};
/** `civ run` prints one JSON document per epoch and one closing status. */
const documents = (text) =>
  text
    .split(/\n(?=\{)/u)
    .filter((chunk) => chunk.trim().length > 0)
    .map((chunk) => JSON.parse(chunk));

step('block Ⅰ and W5.F moats (vitest)');
const tests = spawnSync(
  'pnpm',
  [
    '--filter',
    '@aivilization/worker',
    'exec',
    'vitest',
    'run',
    'src/civilization/federation.test.ts',
    'src/openSociety/banking/capitalDistribution.test.ts',
    'src/civilization/civilizationEndToEnd.test.ts',
  ],
  { cwd: repo, stdio: 'inherit', env: { ...process.env, VITEST_MAX_WORKERS: '1' } },
);
assert.equal(tests.status, 0, 'block Ⅰ / W5.F moats failed');

const civRoot = mkdtempSync(join(tmpdir(), 'verify-civ-'));
try {
  step('civ init --preset civilization-2024-v5');
  const founded = json('civ', 'init', '--root', civRoot, '--preset', 'civilization-2024-v5');
  assert.deepEqual(Object.keys(founded.towns), ['beiling', 'dongdu', 'qingshui']);
  for (const town of Object.values(founded.towns)) assert.equal(town.residents, 150);
  assert.deepEqual(founded.civilization.enabledKeys, [
    'bank-capital-distribution-v1',
    'body-input-v2',
    'civilization-federation-v1',
    'inter-town-migration-v1',
    'inter-town-trade-v1',
    'scale-engine-v3',
    'town-gazette-v1',
  ]);
  const again = run('civ', 'init', '--root', civRoot, '--preset', 'civilization-2024-v5');
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /civ-already-founded/u);

  step('civ run --mode clock --hours 24, then resume for 2 more');
  const first = documents(
    run('civ', 'run', '--root', civRoot, '--mode', 'clock', '--hours', '24').stdout,
  );
  assert.equal(first.at(-1).status, 'until-reached');
  assert.equal(first.at(-1).epoch, 24);
  const second = run('civ', 'run', '--root', civRoot, '--mode', 'clock', '--hours', '2');
  assert.equal(second.status, 0, second.stderr);
  const resumed = documents(second.stdout);
  assert.deepEqual(
    resumed
      .filter((doc) => doc.epoch !== undefined && doc.status === undefined)
      .map((d) => d.epoch),
    [24, 25],
  );

  step('civ status and civ verify');
  const status = json('civ', 'status', '--root', civRoot);
  assert.equal(status.lastCheckpoint.epoch, 25);
  // Each town's day-0 and day-1 gazettes, one to each of its two neighbours.
  assert.equal(status.envelopes['gazette.issue'], 12);
  for (const town of Object.values(status.lastCheckpoint.towns)) assert.equal(town.present, 150);
  const verified = json('civ', 'verify', '--root', civRoot);
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));
  assert.equal(verified.head, status.head);

  step('each member town verifies alone');
  for (const townId of ['beiling', 'dongdu', 'qingshui']) {
    const report = json('verify-journal', '--root', join(civRoot, 'towns', townId));
    assert.ok(report.commits > 0, townId);
    for (const snapshot of report.snapshots) assert.equal(snapshot.status, 'equal', townId);
  }

  step('a tampered ledger is refused');
  const ledger = join(civRoot, 'civilization-ledger.jsonl');
  const original = readFileSync(ledger, 'utf8');
  const lines = original.trimEnd().split('\n');
  writeFileSync(ledger, `${lines.slice(0, -1).join('\n')}\n`);
  appendFileSync(ledger, `${lines.at(-1).replace('"epoch":25', '"epoch":26')}\n`);
  const tampered = run('civ', 'verify', '--root', civRoot);
  assert.notEqual(tampered.status, 0);
  assert.match(tampered.stderr, /civ-ledger-corrupt/u);
  writeFileSync(ledger, original);
  assert.equal(json('civ', 'verify', '--root', civRoot).ok, true);
} finally {
  rmSync(civRoot, { recursive: true, force: true });
}
step('ok');
