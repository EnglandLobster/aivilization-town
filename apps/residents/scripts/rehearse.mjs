#!/usr/bin/env node
// Lives some days in the town of a real run without a model, and checks what residents are told.
//
//   pnpm --filter @aivilization/residents verify:rehearsal [--seeds a,b] [--hours 48] [--residents 40]
//        [--watch g2-r05] [--living] [--month]
//
// --living: everybody minds their living instead of trying things at random. --month: they do so for
// a day, the town goes on by itself to the 28th, and they live over the month's end and the first
// rents after it.
//
// Every finding names the seed, the resident, the instant and the call; the same flags repeat the
// run call for call, and --watch prints all that one resident read and did.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { findingText, rehearse, seenJson } from '../dist/index.js';
import { leaveSeen } from './seen.mjs';

const { values } = parseArgs({
  options: {
    seeds: { type: 'string', default: 'a,b' },
    hours: { type: 'string', default: '48' },
    residents: { type: 'string', default: '40' },
    watch: { type: 'string' },
    living: { type: 'boolean', default: false },
    month: { type: 'boolean', default: false },
    progress: { type: 'boolean', default: false },
  },
});
const print = (line) => process.stdout.write(`${line}\n`);
const seeds = values.seeds.split(',');
if (seeds.length > 1) {
  // A process each: the towns have nothing to do with each other. Beside each other only on CI's own
  // machines; the shared development machine has no room for several towns at once.
  const rest = process.argv
    .slice(2)
    .filter((arg, at, all) => !/^--seeds/.test(arg) && all[at - 1] !== '--seeds');
  const run = promisify(execFile);
  const live = (seed) =>
    run(
      process.execPath,
      [...process.execArgv, fileURLToPath(import.meta.url), '--seeds', seed, ...rest],
      { maxBuffer: 1 << 28 },
    ).catch((error) => {
      process.exitCode = 1;
      return error;
    });
  const ends = [];
  if (process.env.CI) ends.push(...(await Promise.all(seeds.map(live))));
  else for (const seed of seeds) ends.push(await live(seed));
  for (const { stdout, stderr } of ends) {
    process.stdout.write(stdout ?? '');
    process.stderr.write(stderr ?? '');
  }
} else {
  const seed = seeds[0];
  const report = await rehearse({
    seed,
    hours: values.month ? 32 * 24 : Number(values.hours),
    living: values.living || values.month,
    ...(values.month ? { asleep: [24, 28 * 24] } : {}),
    residents: Number(values.residents),
    ...(values.progress
      ? { onHour: (hour, wakes) => process.stderr.write(`hour ${hour}, ${wakes} wakes\n`) }
      : {}),
    ...(values.watch === undefined ? {} : { watch: values.watch, print }),
  });
  leaveSeen(values.month ? 'month' : `rehearsal-${seed}`, seenJson(report.seen));
  for (const finding of report.findings) print(`${findingText(finding)}\n`);
  if (report.support.length > 0) print(`outside help: ${report.support.join(', ')}`);
  const { followed, worked, overtaken } = report.advice;
  if (process.env.REHEARSAL_OVERTAKEN) print(JSON.stringify(overtaken, null, 1));
  print(
    `verify:rehearsal seed=${seed} hours=${report.hours}: ${report.findings.length} findings; ` +
      `${report.wakes} wakes, ${report.calls} calls (${report.refused} refused), advice carried out ${followed} ` +
      `(${worked} worked, ${Object.values(overtaken).reduce((a, b) => a + b, 0)} overtaken by events), clock moved in ${report.clockMovedWakes} wakes; ` +
      `${(report.elapsedMs / 1000).toFixed(1)}s`,
  );
  if (report.findings.length > 0) process.exitCode = 1;
}
