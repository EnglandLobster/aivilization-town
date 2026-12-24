#!/usr/bin/env node
// Lives many short lives of a town at random, with life getting in the way, and holds the town to a
// few laws. Run it by hand before a long run with a model; it is not part of CI.
//
//   pnpm --filter @aivilization/residents verify:chaos [--seed a] [--lives 40] [--length 150]
//        [--only a-7] [--minutes 1] [--workers 3] [--play FILE]
//
// Every other life is of three towns that trade. A broken law is lived again with fewer and fewer
// steps (at most --minutes for each) and left in .local/chaos; --play lives such a file again and
// prints every call. --only: that one life of the seed.
import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { faultText, livedAgain, livedAtRandom, lifeText, shortened } from '../dist/index.js';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: 'a' },
    lives: { type: 'string', default: '40' },
    length: { type: 'string', default: '150' },
    residents: { type: 'string', default: '40' },
    minutes: { type: 'string', default: '1' },
    workers: { type: 'string', default: '3' },
    only: { type: 'string' },
    play: { type: 'string' },
  },
});
const print = (line) => process.stdout.write(`${line}\n`);

/** A worker does one thing at a time and hands back what came of it. */
if (process.send !== undefined) {
  process.on('disconnect', () => process.exit());
  process.on('message', async ({ live, shorten, minutes }) => {
    process.send(
      live === undefined
        ? await shortened(shorten, Date.now() + minutes * 60_000)
        : await livedAtRandom(live),
    );
  });
} else if (values.play !== undefined) {
  const { life } = JSON.parse(readFileSync(values.play, 'utf8'));
  const faults = await livedAgain(life, (when, move, answer) => {
    const { town, who, call } = move;
    print(
      `\n${when} ${call === undefined ? JSON.stringify(move) : `${town} ${who} ${call.name} ${JSON.stringify(call.args)}`}`,
    );
    if (answer !== undefined) print(answer.text);
  });
  for (const fault of faults) print(`\n${faultText(fault)}`);
  if (faults.length > 0) process.exitCode = 1;
} else await search();

async function search() {
  const started = Date.now();
  const seconds = () => `${((Date.now() - started) / 1000).toFixed(0)}s`;
  const minutes = Number(values.minutes);
  const lives = Array.from({ length: Number(values.lives) }, (_, at) => ({
    seed: `${values.seed}-${at}`,
    residents: Number(values.residents),
    towns: at % 2 === 1 ? 3 : 1,
    length: Number(values.length),
  })).filter(({ seed }) => values.only === undefined || values.only === seed);

  // The shortest life in which each law was broken, whoever found it first.
  const broken = new Map();
  const size = ({ life }) => life.steps.length * life.towns;
  let steps = 0;
  await share(
    lives.map((live) => ({ live })),
    ({ live }, { broken: found, lived }) => {
      steps += lived;
      for (const one of found) {
        const key = `${one.fault.law}|${one.fault.key}`;
        const known = broken.get(key);
        const times = (known?.times ?? 0) + 1;
        const best = known === undefined || size(one) < size(known.one) ? one : known.one;
        broken.set(key, { times, one: best });
        if (known === undefined) process.stderr.write(`  ${key}\n`);
      }
      process.stderr.write(`${live.seed}: ${lived} steps, ${found.length} broken, ${seconds()}\n`);
    },
  );
  const out = fileURLToPath(new URL('../../../.local/chaos', import.meta.url));
  mkdirSync(out, { recursive: true });
  const found = [...broken.values()].sort((a, b) => b.times - a.times);
  await share(
    minutes === 0 ? [] : found.map((each) => ({ shorten: each.one, minutes, each })),
    ({ each }, { broken: short, whole }) => {
      each.one = short;
      each.whole = whole;
    },
  );
  for (const [at, { one, times, whole }] of found.entries()) {
    const file = join(out, `${values.seed}-${at + 1}.json`);
    writeFileSync(file, `${JSON.stringify(one, null, 1)}\n`);
    print(`\n${faultText(one.fault)}\n  ${times} 局碰到${whole ? '' : '，没有缩到最短'}`);
    if (minutes > 0) print(lifeText(one.life).replace(/^/gmu, '    '));
    print(`  再走一遍：--play ${file}`);
  }
  print(
    `\nverify:chaos seed=${values.seed}: ${found.length} faults in ${lives.length} lives, ${steps} steps; ${seconds()}`,
  );
  if (found.length > 0) process.exitCode = 1;
}

/** Has the workers do every task, each the next one as it gets free. */
async function share(tasks, done) {
  const queue = [...tasks];
  const count = Math.min(Number(values.workers), queue.length);
  // A life is thrown away when it is over: it need not reach a disk.
  const env = { ...process.env, ...(existsSync('/dev/shm') ? { TMPDIR: '/dev/shm' } : {}) };
  await Promise.all(
    Array.from({ length: count }, () => {
      const worker = fork(fileURLToPath(import.meta.url), {
        env,
        execArgv: ['--max-old-space-size=1500'],
      });
      return new Promise((resolve, reject) => {
        let task;
        const next = () => {
          task = queue.shift();
          if (task === undefined) return worker.disconnect();
          const { each: _each, ...order } = task;
          worker.send(order);
        };
        worker.on('message', (result) => {
          done(task, result);
          next();
        });
        worker.on('error', reject);
        worker.on('exit', (code) =>
          task === undefined ? resolve() : reject(new Error(`worker ended with ${code}`)),
        );
        next();
      });
    }),
  );
}
