#!/usr/bin/env node
// Lives some days in the town of a real run without a model, and checks what residents are told.
//
//   pnpm --filter @aivilization/residents verify:rehearsal [--seeds a,b] [--hours 48] [--residents 40]
//        [--watch g2-r05] [--living] [--month] [--towns 3] [--at CIV_DIR]
//   … verify:rehearsal --books DIR     (a town, or several, as a run left them)
//
// --living: everybody minds their living instead of trying things at random. --month: they do so for
// a day, the town goes on by itself to the 28th, and they live over the month's end and the first
// rents after it. --towns: several towns side by side, each looked over like one alone, that trade
// with each other and between which people move. --at: they live on in a directory of `civ init`, up
// to --hours from the founding, and it stays as they leave it: a run with a model can go on from there.
//
// --books plays nothing: it reckons what fell due by the day, the month and the term in a town that is
// not running, what of it happened, for how much, whether people read of it, and where the money went.
//
// Every finding names the seed, the resident, the instant and the call; the same flags repeat the
// run call for call, and --watch prints all that one resident read and did.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import {
  findingText,
  monthOf,
  monthText,
  rehearse,
  rehearseTowns,
  seenJson,
} from '../dist/index.js';
import { leaveSeen } from './seen.mjs';

const { values } = parseArgs({
  options: {
    seeds: { type: 'string', default: 'a,b' },
    hours: { type: 'string', default: '48' },
    residents: { type: 'string', default: '40' },
    towns: { type: 'string', default: '1' },
    at: { type: 'string' },
    books: { type: 'string' },
    watch: { type: 'string' },
    living: { type: 'boolean', default: false },
    month: { type: 'boolean', default: false },
    progress: { type: 'boolean', default: false },
  },
});
const print = (line) => process.stdout.write(`${line}\n`);
const seeds = (values.at === undefined ? values.seeds : values.seeds.split(',', 1)[0]).split(',');
if (values.books !== undefined) {
  const several = join(values.books, 'towns');
  const roots = existsSync(several)
    ? readdirSync(several).map((town) => join(several, town))
    : [values.books];
  for (const root of roots) print(`\n== ${basename(root)}\n${monthText(monthOf(root))}`);
} else if (seeds.length > 1) {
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
  const options = {
    seed,
    hours: values.month ? 32 * 24 : Number(values.hours),
    living: values.living || values.month,
    ...(values.month ? { asleep: [24, 28 * 24] } : {}),
    residents: Number(values.residents),
    ...(values.progress
      ? { onHour: (hour, wakes) => process.stderr.write(`hour ${hour}, ${wakes} wakes\n`) }
      : {}),
    ...(values.watch === undefined ? {} : { watch: values.watch, print }),
  };
  const say = (report, town = '') => {
    leaveSeen(
      values.month ? 'month' : `rehearsal-${seed}${town.trim() && `-${town.trim()}`}`,
      seenJson(report.seen),
    );
    for (const finding of report.findings) print(`${findingText(finding)}\n`);
    if (report.support.length > 0) print(`outside help: ${report.support.join(', ')}`);
    const { followed, worked, overtaken } = report.advice;
    if (process.env.REHEARSAL_OVERTAKEN) print(JSON.stringify(overtaken, null, 1));
    print(
      `verify:rehearsal${town} seed=${seed} hours=${report.hours}: ${report.findings.length} findings; ` +
        `${report.wakes} wakes, ${report.calls} calls (${report.refused} refused), advice carried out ${followed} ` +
        `(${worked} worked, ${Object.values(overtaken).reduce((a, b) => a + b, 0)} overtaken by events), ${report.goneOn} wakes went on at the next instant (${report.tooLate} answered too late), ` +
        `${report.slips.made} calls came out wrong (${report.slips.asked} refused, ${report.slips.compared} compared with what was meant); ` +
        `${(report.elapsedMs / 1000).toFixed(1)}s`,
    );
    if (report.findings.length > 0) process.exitCode = 1;
  };
  if (Number(values.towns) > 1) {
    const { towns, trade, moves, debts, ledgerFaults } = await rehearseTowns({
      ...options,
      towns: Number(values.towns),
      ...(values.at === undefined ? {} : { at: values.at }),
    });
    for (const [town, report] of Object.entries(towns)) say(report, ` ${town}`);
    for (const [town, books] of Object.entries(trade)) print(`${town} ${JSON.stringify(books)}`);
    for (const move of moves) print(move);
    for (const debt of debts) print(`debt of who moved, ${debt}`);
    for (const fault of ledgerFaults) print(`ledger between the towns: ${fault}`);
    if (ledgerFaults.length > 0) process.exitCode = 1;
  } else say(await rehearse(options));
}
