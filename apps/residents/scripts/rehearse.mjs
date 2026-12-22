#!/usr/bin/env node
// Lives some days in the town of a real run without a model, and checks what residents are told.
//
//   pnpm --filter @aivilization/residents verify:rehearsal [--seeds a,b] [--hours 30] [--residents 40]
//        [--watch g2-r05]
//
// Every finding names the seed, the resident, the instant and the call; the same flags repeat the
// run call for call, and --watch prints all that one resident read and did.
import { parseArgs } from 'node:util';
import { findingText, rehearse } from '../dist/index.js';

const { values } = parseArgs({
  options: {
    seeds: { type: 'string', default: 'a,b' },
    hours: { type: 'string', default: '30' },
    residents: { type: 'string', default: '40' },
    watch: { type: 'string' },
    progress: { type: 'boolean', default: false },
  },
});
const print = (line) => process.stdout.write(`${line}\n`);
for (const seed of values.seeds.split(',')) {
  const report = await rehearse({
    seed,
    hours: Number(values.hours),
    residents: Number(values.residents),
    ...(values.progress
      ? { onHour: (hour, wakes) => process.stderr.write(`hour ${hour}, ${wakes} wakes\n`) }
      : {}),
    ...(values.watch === undefined ? {} : { watch: values.watch, print }),
  });
  for (const finding of report.findings) print(`${findingText(finding)}\n`);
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
