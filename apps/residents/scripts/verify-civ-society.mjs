// W5 `verify:civ-society` (RFC W5 §6 S13, §11; block Ⅱ). Engineering acceptance only: scripted
// fixtures and the compiled CLI, no model and no live civilization is claimed.
//
// 1. The block Ⅱ moats on the golden federation (vitest): settle, sojourn and return, a full quota
//    sends a traveller home with every cent, gazettes arrive one day late, CV4 at every epoch,
//    exactly-once delivery, each town replays alone, and the observatory writes nothing.
// 2. The real `civilization-2024-v5` preset (compiled packages): CF1–CF6 pass on its three members
//    and each founds as an ordinary town with the four civilization keys.
// 3. The compiled `civ observe` over a civilization directory of the three founded towns prints a
//    `civilization-observatory-v1` document and leaves every file's SHA-256 unchanged.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import {
  COUNTY_V2_COMMERCE,
  OpenSocietyRuntime,
  TOWN_FEATURES,
  createOpenSocietyManifest,
} from '@aivilization/worker';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = join(here, '..', '..', '..');
const cli = join(here, '..', 'dist', 'cli.js');

// The residents package depends on the worker, not on content or world: read them through the
// worker's own dependencies (the compiled packages the worker runs with).
const viaWorker = (specifier, file) =>
  import(pathToFileURL(join(repo, 'apps', 'worker', 'node_modules', specifier, file)).href);
const { civilization2024V5 } = await viaWorker(
  '@aivilization/content',
  'dist/civilization2024V5/index.js',
);
const { civilizationFoundingFailures } = await viaWorker('@aivilization/world', 'dist/index.js');

const step = (name) => process.stdout.write(`verify:civ-society: ${name}\n`);

// 1. The moats.
step('golden federation moats (vitest)');
const tests = spawnSync(
  'pnpm',
  [
    '--filter',
    '@aivilization/worker',
    'exec',
    'vitest',
    'run',
    'src/civilization/migration.test.ts',
    'src/civilization/observatory.test.ts',
  ],
  { cwd: repo, stdio: 'inherit', env: { ...process.env, VITEST_MAX_WORKERS: '1' } },
);
assert.equal(tests.status, 0, 'block Ⅱ moats failed');

// 2. The real preset.
step('civilization-2024-v5: CF1–CF6 and founding');
const civ = civilization2024V5();
assert.deepEqual(civilizationFoundingFailures(civ.definition, Object.values(civ.towns)), []);
const civRoot = mkdtempSync(join(tmpdir(), 'verify-civ-society-'));
try {
  for (const [townId, definition] of Object.entries(civ.towns)) {
    const manifest = createOpenSocietyManifest({
      definition,
      simulationId: `verify-civ-society-${townId}`,
      ...TOWN_FEATURES,
      ...COUNTY_V2_COMMERCE,
    });
    assert.deepEqual(manifest.enabledW5Features, [
      'civilization-federation-v1',
      'inter-town-trade-v1',
      'inter-town-migration-v1',
      'town-gazette-v1',
    ]);
    const root = join(civRoot, 'towns', townId);
    mkdirSync(root, { recursive: true });
    const runtime = new OpenSocietyRuntime(root, manifest);
    assert.ok(runtime.advanceTime(3_600_000, 'verify-civ-society-hour').ok);
    runtime.close();
  }

  // 3. The compiled observer writes nothing.
  step('compiled civ observe is read-only');
  const hashes = () => {
    const out = {};
    const walk = (dir) => {
      for (const name of readdirSync(dir).sort()) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else
          out[relative(civRoot, path)] = createHash('sha256')
            .update(readFileSync(path))
            .digest('hex');
      }
    };
    walk(civRoot);
    return out;
  };
  const before = hashes();
  const observed = spawnSync(
    process.execPath,
    [cli, 'civ', 'observe', '--scorecard', '--root', civRoot],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(observed.status, 0, observed.stderr);
  const document = JSON.parse(observed.stdout);
  assert.equal(document.version, 'civilization-observatory-v1');
  assert.deepEqual(
    document.towns.map((town) => town.townId),
    ['beiling', 'dongdu', 'qingshui'],
  );
  for (const town of document.towns) assert.equal(town.untranslated, 0, town.townId);
  assert.equal(document.lamps.CV5, 'ok');
  assert.deepEqual(hashes(), before);
} finally {
  rmSync(civRoot, { recursive: true, force: true });
}
step('ok');
