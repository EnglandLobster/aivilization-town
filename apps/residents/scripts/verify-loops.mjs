#!/usr/bin/env node
// Plays every core loop of town life through the residents' own tools and checks what changed.
//
//   pnpm --filter @aivilization/residents verify:loops [--shard=i/n] [--seed S] [--loop ID] [--show]
//
// --show prints every call and the receipt the resident read.
import assert from 'node:assert/strict';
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

const shardRaw = readFlag('--shard');
const seed = readFlag('--seed') ?? 'verify-loops-v1';
const loopId = readFlag('--loop');

// The loops have nothing to do with each other: on CI's own machine they are played side by side.
// The shared development machine has no room for several towns at once.
const SIDE_BY_SIDE = 4;
if (process.env.CI && argv.length === 0) {
  const run = promisify(execFile);
  const parts = Array.from({ length: SIDE_BY_SIDE }, (_, index) =>
    run(
      process.execPath,
      [...process.execArgv, fileURLToPath(import.meta.url), `--shard=${index + 1}/${SIDE_BY_SIDE}`],
      { maxBuffer: 1 << 28 },
    ).catch((error) => {
      process.exitCode = 1;
      return error;
    }),
  );
  for (const { stdout, stderr } of await Promise.all(parts)) {
    process.stdout.write(stdout ?? '');
    process.stderr.write(stderr ?? '');
  }
  process.exit();
}

let loopIds;
if (loopId !== undefined) {
  loopIds = loopId
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
} else if (shardRaw !== undefined) {
  const m = /^(\d+)\/(\d+)$/u.exec(shardRaw);
  assert.ok(m !== null, `invalid --shard value: ${shardRaw} (expected i/n)`);
  const shardIndex = Number(m[1]);
  const shardCount = Number(m[2]);
  assert.ok(
    shardIndex >= 1 && shardIndex <= shardCount,
    `invalid --shard range: ${shardIndex}/${shardCount}`,
  );
  loopIds = VERIFY_LOOP_DEFINITIONS.filter((_, idx) => idx % shardCount === shardIndex - 1).map(
    (loop) => loop.id,
  );
}

const report = await runVerifyLoops({
  seed,
  ...(loopIds === undefined ? {} : { loopIds }),
  ...(argv.includes('--show')
    ? {
        onCall: (tool, args, receipt) =>
          process.stdout.write(`\n> ${tool} ${JSON.stringify(args)}\n${receipt}\n`),
      }
    : {}),
});

if (loopId === undefined)
  leaveSeen(shardRaw === undefined ? 'loops' : `loops-${loopIds[0]}`, seenJson(report.seen));
for (const result of report.results) {
  const mark = result.ok ? 'PASS' : 'FAIL';
  process.stdout.write(
    `[${mark}] ${result.id} (${result.domain}) — ${result.steps} calls, ${result.durationMs}ms${result.error ? ` — ${result.error}` : ''}\n`,
  );
}
process.stdout.write(
  `verify:loops: ${report.passed}/${report.total} passed (moneyConservation=${report.moneyConservationOk ? 'ok' : 'FAIL'})\n`,
);

if (report.failed > 0 || !report.moneyConservationOk) {
  process.exitCode = 1;
}
