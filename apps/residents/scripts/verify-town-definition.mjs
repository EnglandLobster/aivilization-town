// Run after `pnpm --filter @aivilization/residents... build`.
// Compiled-CLI engineering acceptance for founding a town from a definition file
// (town-definition refactor, step 8): every step below is a separate process of the built
// residents CLI, so each one opens the town from its files and closes it again. Scripted calls,
// no model: mechanism evidence only, not run evidence.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { OpenSocietyRuntime } from '@aivilization/worker';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const example = fileURLToPath(new URL('../examples/toy-noodle-town.json', import.meta.url));
const definition = JSON.parse(readFileSync(example, 'utf8'));
const temp = mkdtempSync(join(tmpdir(), 'resident-town-definition-'));
const town = join(temp, 'town');
const checks = [];

function residents(args) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr.trim() };
}
function ok(args) {
  const result = residents(args);
  assert.equal(result.code, 0, `${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}
function refused(args, error) {
  const result = residents(args);
  assert.equal(result.code, 1, `${args.join(' ')} should be refused`);
  assert.ok(
    result.stderr.includes(error),
    `${args.join(' ')}: expected ${error}, got ${result.stderr}`,
  );
  return result.stderr;
}
const json = (text) => JSON.parse(text);
function call(actor, capability, args) {
  const result = json(
    ok(['call', capability, '--root', town, '--actor', actor, '--args', JSON.stringify(args)]),
  );
  assert.equal(result.ok, true, `${capability}: ${result.error}`);
  return result.data;
}
function advance(ms) {
  assert.equal(json(ok(['advance', '--root', town, '--delta', String(ms)])).ok, true);
}
/** Opens the town in this process (after the CLI closed it) to read its state. */
function inspect(read) {
  const runtime = new OpenSocietyRuntime(town);
  try {
    return read(runtime);
  } finally {
    runtime.close();
  }
}

try {
  // The file validates and exports the reference a town will record.
  const reference = ok(['definition', 'check', example]).trim();
  assert.match(reference, /^example-toy-noodle-town-v1@[0-9a-f]{64}$/);
  // v0 exports as JSON and checks back to its own reference: the starting point for a new town.
  const v0File = join(temp, 'v0.json');
  writeFileSync(v0File, ok(['definition', 'show', 'v0']));
  assert.equal(
    ok(['definition', 'check', v0File]).trim(),
    ok(['definition', 'show', 'v0', '--digest']).trim(),
  );
  checks.push('definition-check', 'v0-export-round-trip');

  // Distinct errors for a missing file, invalid JSON and an invalid definition; nothing founded.
  const broken = join(temp, 'broken.json');
  writeFileSync(broken, '{"version":');
  const invalid = join(temp, 'invalid.json');
  writeFileSync(invalid, JSON.stringify({ ...definition, id: '' }));
  const elsewhere = join(temp, 'refused');
  refused(
    ['init', '--root', elsewhere, '--definition', join(temp, 'none.json')],
    'town-definition-file-not-found:',
  );
  refused(
    ['init', '--root', elsewhere, '--definition', broken],
    'town-definition-file-invalid-json:',
  );
  refused(['init', '--root', elsewhere, '--definition', invalid], 'town-definition-file-rejected:');
  assert.ok(refused(['definition', 'check', invalid], 'invalid-town-definition:id'));
  // Flags that contradict the definition are refused, never ignored.
  for (const [flags, error] of [
    [['--count', '7'], 'explicit-population-count-mismatch'],
    [['--districts', '2'], 'town-districts-require-replicated-layout'],
    [['--residence-capacity', '10'], 'town-residence-capacity-requires-replicated-layout'],
    [['--initialization', 'newcomers'], 'explicit-population-cannot-found-as-newcomers'],
    [
      ['--immigration-max-per-day', '1', '--immigration-max-population', '9'],
      'immigration-requires-a-newcomer-generator',
    ],
  ])
    refused(['init', '--root', elsewhere, '--definition', example, ...flags], error);
  refused(
    ['report', '--root', elsewhere, '--definition', example],
    'town-shape-options-require-init',
  );
  assert.equal(residents(['definition', 'show', '--root', elsewhere]).code, 1);
  checks.push('distinct-file-errors', 'contradicting-flags-refused');

  // Found the town from the file.
  const founded = json(ok(['init', '--root', town, '--definition', example]));
  assert.deepEqual(founded.residents, ['wang-cook', 'li-farmer', 'zhao-helper']);
  assert.equal(founded.townDefinition, reference);
  const manifest = json(readFileSync(join(town, 'manifest.json'), 'utf8'));
  assert.equal(manifest.provenance.townDefinition, reference);
  assert.deepEqual(manifest.townDefinition, definition);
  assert.equal(ok(['definition', 'show', '--root', town, '--digest']).trim(), reference);
  assert.deepEqual(json(ok(['definition', 'show', '--root', town])), definition);
  checks.push('init-from-definition', 'definition-show-town');

  // A few scripted steps, each its own process: walk across areas, public work, eat, a day.
  call('zhao-helper', 'world.move', { targetLocationId: 'west-market' });
  advance(21 * 60_000);
  const before = inspect((r) => r.state.world.agents['li-farmer'].balance);
  call('li-farmer', 'world.work', { occupationName: 'Farmer', laborSeconds: 3600 });
  advance(3_600_000);
  const farmerEarned = inspect((r) => r.state.world.agents['li-farmer'].balance) - before;
  assert.ok(farmerEarned > 0, 'the Farmer was paid the toy wage');
  call('wang-cook', 'world.eat', { commodityName: 'Noodles', quantity: 1 });
  advance(86_400_000);
  const state = inspect((r) => {
    assert.deepEqual(r.townDefinition, definition);
    assert.equal(r.manifest.provenance.townDefinition, reference);
    const agents = r.state.world.agents;
    assert.equal(agents['zhao-helper'].locationId, 'west-market');
    assert.equal(agents['wang-cook'].inventory.Noodles, 1);
    return {
      revision: r.state.revision,
      simulationTime: r.state.world.clock.now,
      farmerEarned,
    };
  });
  // Reopened from its files, the full replay from genesis agrees with the town.
  const replay = json(ok(['verify-journal', '--root', town]));
  assert.equal(replay.commits, state.revision);
  assert.equal(replay.openedFromSnapshot, 0);
  checks.push('scripted-steps', 'reopen-records-definition', 'replay-from-genesis');

  // A tampered recorded definition is refused on open and on export. On open the journal's
  // genesis (the manifest's digest) refuses it before the definition's own digest check, which
  // guards a manifest handed to founding (toyTownDefinition.test.ts) and `definition show`.
  const original = readFileSync(join(town, 'manifest.json'), 'utf8');
  const tampered = json(original);
  tampered.townDefinition.founding.endowment.treasury = 9_999_999;
  writeFileSync(join(town, 'manifest.json'), JSON.stringify(tampered, null, 2));
  const openRefusal = refused(['report', '--root', town], 'invalid-open-society-journal-hash');
  refused(['verify-journal', '--root', town], 'invalid-open-society-journal-hash');
  refused(['definition', 'show', '--root', town], 'town-definition-digest-mismatch');
  writeFileSync(join(town, 'manifest.json'), original);
  assert.equal(ok(['definition', 'show', '--root', town, '--digest']).trim(), reference);
  checks.push('tampered-definition-refused');

  process.stdout.write(
    `${JSON.stringify({ passed: true, reference, ...state, verifyJournal: replay, openRefusal, checks }, null, 2)}\n`,
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
