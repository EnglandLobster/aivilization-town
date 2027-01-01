#!/usr/bin/env node
// Plays every core loop of town life through the residents' own tools and checks what changed.
//
//   pnpm --filter @aivilization/residents verify:loops [--seed S] [--loop ID,ID] [--side-by-side N] [--show]
//
// --show prints every call and the receipt the resident read.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runVerifyLoops, seenJson, VERIFY_LOOP_DEFINITIONS } from '../dist/index.js';
import { leaveSeen } from './seen.mjs';

const argv = process.argv.slice(2);
const readFlag = (prefix) => {
  const inline = argv.find((a) => a.startsWith(`${prefix}=`));
  if (inline !== undefined) return inline.slice(prefix.length + 1);
  const idx = argv.indexOf(prefix);
  return idx >= 0 ? argv[idx + 1] : undefined;
};

const seed = readFlag('--seed') ?? 'verify-loops-v1';
const asked = readFlag('--loop')
  ?.split(',')
  .map((one) => one.trim())
  .filter(Boolean);

// The loops have nothing to do with each other: on CI's own machine each is played by itself, so
// many at a time, the longest first. The shared development machine has no room for so many towns
// at once; `--side-by-side N` plays them like that here.
const sideBySide = Number(
  readFlag('--side-by-side') ?? (process.env.CI && asked === undefined ? 4 : 1),
);
const LONGEST = [
  ...['shop-of-the-town', 'town-project-loan', 'building', 'house-loan-unpaid', 'moving-in'],
  ...['letting', 'firm-bank-loan', 'paid-once'],
];
if (sideBySide > 1) {
  const run = promisify(execFile);
  const all = asked ?? VERIFY_LOOP_DEFINITIONS.map(({ id }) => id);
  const waiting = [
    ...LONGEST.filter((id) => all.includes(id)),
    ...all.filter((id) => !LONGEST.includes(id)),
  ];
  const began = Date.now();
  let failed = 0;
  const playNext = async () => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      const args = [fileURLToPath(import.meta.url), '--loop', id, '--seed', seed, '--leave-seen'];
      const { stdout, stderr } = await run(process.execPath, [...process.execArgv, ...args], {
        maxBuffer: 1 << 28,
      }).catch((error) => {
        failed += 1;
        return error;
      });
      process.stdout.write(stdout ?? '');
      process.stderr.write(stderr ?? '');
    }
  };
  await Promise.all(Array.from({ length: sideBySide }, playNext));
  process.stdout.write(
    `verify:loops: ${all.length - failed} of ${all.length} passed in ${Math.round((Date.now() - began) / 1000)} s\n`,
  );
  process.exit(failed > 0 ? 1 : 0);
}

const report = await runVerifyLoops({
  seed,
  ...(asked === undefined ? {} : { loopIds: asked }),
  ...(argv.includes('--show')
    ? {
        onCall: (tool, args, receipt) =>
          process.stdout.write(`\n> ${tool} ${JSON.stringify(args)}\n${receipt}\n`),
      }
    : {}),
});

if (asked === undefined) leaveSeen('loops', seenJson(report.seen));
else if (argv.includes('--leave-seen')) leaveSeen(`loops-${asked[0]}`, seenJson(report.seen));
for (const result of report.results) {
  const mark = result.ok ? 'PASS' : 'FAIL';
  process.stdout.write(
    `[${mark}] ${result.id} (${result.domain}) — ${result.steps} calls, ${result.durationMs}ms${result.error ? ` — ${result.error}` : ''}\n`,
  );
}
if (!argv.includes('--leave-seen'))
  process.stdout.write(
    `verify:loops: ${report.passed}/${report.total} passed (moneyConservation=${report.moneyConservationOk ? 'ok' : 'FAIL'})\n`,
  );

if (report.failed > 0 || !report.moneyConservationOk) {
  process.exitCode = 1;
}
