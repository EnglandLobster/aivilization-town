#!/usr/bin/env node
/**
 * Run the `scale-bench-v2` grid in separate processes, one measured town per size, and fit the
 * measured points for the N = 10,000 extrapolation.
 *
 * Each point is a fresh `bench-scale.mjs` process (fresh heap, fresh journal) with the same
 * profile, simulated duration and social load; only `--count` changes. The 3,000-resident run is a
 * single controlled run and is reported separately, never folded into the fit. Memory is capped per
 * child (`--max-old-space-size`) and the whole loop runs under `nice -n 19`, so a shared machine is
 * not dragged down.
 *
 *   node scripts/bench-scale-grid.mjs --out-dir /tmp/w0-bench [--counts 10,100,300,1000]
 *     [--single 3000] [--days 1] [--profile town-v2] [--no-life] [--extrapolate 10000]
 *     [--heap-mb 6144] [--group-commit] [--seeded-ids] [--force]
 *
 * The grid JSON is `scale-bench-v2-grid`; its `extrapolation` block is labelled `extrapolated` and
 * its `fits` carry the power-law exponent and log-scale r², so the report can say how far the
 * fitted curve actually explains the measured points.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { OPEN_SOCIETY_MAX_RESIDENTS } from '@aivilization/worker';
import { buildGridFit, SCALE_BENCH_SCHEMA_VERSION } from './scaleBenchLedger.mjs';

const scriptPath = fileURLToPath(new URL('./bench-scale.mjs', import.meta.url));
const parseList = (text) =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      if (!/^\d+$/.test(part) || Number(part) < 1) throw new Error(`invalid count: ${part}`);
      return Number(part);
    });

const options = {
  counts: parseList('10,100,300,1000'),
  single: 3000,
  days: 1,
  profile: 'town-v2',
  life: true,
  extrapolate: 10_000,
  heapMb: 6144,
  outDir: '.local/scale-bench-w0',
  capacity: undefined,
  groupCommit: false,
  seededIds: false,
  force: false,
};
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index];
  const next = () => {
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${arg} needs a value`);
    index += 1;
    return value;
  };
  switch (arg) {
    case '--counts':
      options.counts = parseList(next());
      break;
    case '--single':
      options.single = Number(next());
      break;
    case '--days':
      options.days = Number(next());
      break;
    case '--profile':
      options.profile = next();
      break;
    case '--no-life':
      options.life = false;
      break;
    case '--extrapolate':
      options.extrapolate = Number(next());
      break;
    case '--heap-mb':
      options.heapMb = Number(next());
      break;
    case '--out-dir':
      options.outDir = next();
      break;
    case '--capacity':
      options.capacity = Number(next());
      break;
    case '--group-commit':
      options.groupCommit = true;
      break;
    case '--seeded-ids':
      options.seededIds = true;
      break;
    case '--force':
      options.force = true;
      break;
    default:
      throw new Error(`unknown argument: ${arg}`);
  }
}
if (options.life && options.profile !== 'town-v2') {
  // `--life` is a bundle on top of the profile; this warning only records the combination.
  process.stderr.write(
    `warning: --life on profile ${options.profile}; the Town G comparison uses --profile town-v2\n`,
  );
}

const outDir = resolve(options.outDir);
mkdirSync(join(outDir, 'runs'), { recursive: true });
if (options.single > (options.capacity ?? OPEN_SOCIETY_MAX_RESIDENTS))
  throw new Error(
    `single run ${options.single} exceeds the town capacity=${options.capacity ?? OPEN_SOCIETY_MAX_RESIDENTS}; ` +
      'the manifest refuses it at founding (report the ceiling instead of bypassing it)',
  );
const runOne = (count, { single = false } = {}) => {
  const file = join(outDir, 'runs', `n${count}${single ? '-single' : ''}.json`);
  if (existsSync(file) && !options.force) {
    process.stderr.write(`reusing ${file}\n`);
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  const args = [
    scriptPath,
    '--count',
    String(count),
    '--days',
    String(options.days),
    '--profile',
    options.profile,
    ...(options.life ? ['--life'] : []),
    ...(options.capacity === undefined ? [] : ['--capacity', String(options.capacity)]),
    ...(options.groupCommit ? ['--group-commit'] : []),
    ...(options.seededIds ? ['--seeded-ids'] : []),
    '--out',
    file,
    '--label',
    `n${count}${single ? '-single' : ''}`,
  ];
  process.stderr.write(`running ${args.slice(3).join(' ')} …\n`);
  const started = performance.now();
  const result = spawnSync('nice', ['-n', '19', process.execPath, ...args], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, NODE_OPTIONS: `--max-old-space-size=${options.heapMb}` },
    timeout: 6 * 60 * 60 * 1000,
  });
  if (result.status !== 0)
    throw new Error(`bench-scale n=${count} exited ${result.status ?? result.signal}`);
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  const report = JSON.parse(readFileSync(file, 'utf8'));
  if (report.schemaVersion !== SCALE_BENCH_SCHEMA_VERSION)
    throw new Error(`n=${count}: unexpected schema ${report.schemaVersion}`);
  report.gridWallSeconds = seconds;
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  process.stderr.write(
    `n=${count} done in ${seconds}s (engine ${report.compute.engineSeconds}s)\n`,
  );
  return report;
};

const runs = options.counts.map((count) => runOne(count));
const singleRuns = options.single > 0 ? [runOne(options.single, { single: true })] : [];
// Each report names its own size under `run.count`; the fit takes a flat `count`.
const measured = runs.map((report) => ({ ...report, count: report.run.count }));
const grid = {
  ...buildGridFit(measured, options.extrapolate),
  runInput: {
    profile: options.profile,
    life: options.life,
    groupCommit: options.groupCommit,
    seededIds: options.seededIds,
    days: options.days,
    socialLoad: {
      messagesPerResidentDay: 2,
      faceToFacePerResidentDay: options.life ? 2 : 0,
      marketOrdersPerResidentDay: 0.5,
    },
    heapMb: options.heapMb,
    command: 'node scripts/bench-scale-grid.mjs',
  },
  limits: {
    manifestMaxResidents: options.capacity ?? OPEN_SOCIETY_MAX_RESIDENTS,
    requestedSingle: options.single,
    note:
      options.single === (options.capacity ?? OPEN_SOCIETY_MAX_RESIDENTS)
        ? 'the single controlled run sits at the definition ceiling, not above it'
        : undefined,
  },
  runs,
  singleRuns,
};
const gridFile = join(outDir, 'scale-bench-v2-grid.json');
mkdirSync(dirname(gridFile), { recursive: true });
writeFileSync(gridFile, `${JSON.stringify(grid, null, 2)}\n`);
process.stderr.write(`grid written to ${gridFile}\n`);
console.log(
  JSON.stringify(
    {
      gridFile,
      measuredCounts: grid.measuredCounts,
      singleCounts: singleRuns.map(({ run }) => run.count),
      fits: grid.fits,
      extrapolation: grid.extrapolation,
    },
    null,
    2,
  ),
);
