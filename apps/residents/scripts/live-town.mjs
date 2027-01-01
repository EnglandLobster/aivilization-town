#!/usr/bin/env node
// One town, or several that trade with each other, lived by a real model for some days: prepared,
// started, stopped, gone on with, kept. Everything in one command, for three towns and a week:
//
//   node scripts/live-town.mjs start --dir DIR --towns 3 --seed SEED --env FILE --until-day 7
//
//   node scripts/live-town.mjs prepare --dir DIR [--towns 1] [--count 40, in each] [--seed SEED]
//   node scripts/live-town.mjs start   --dir DIR --env FILE (--until-day 1 | --hours 2)
//                                      (prepares first where nothing is yet)
//   node scripts/live-town.mjs status  --dir DIR
//   node scripts/live-town.mjs stop    --dir DIR      (running wakes finish first; start goes on)
//   node scripts/live-town.mjs archive --dir DIR --to FILE.tar.zst
//
// The town stops at the end of each day: its books and the replay from the first commit are checked,
// and of several towns the ledger between them; then its story is written and the next day begins. A
// day that does not check out is the last. `start` again goes on where it stopped.
//
// DIR holds `program/` (the CLI in one piece, without node_modules, and this script), `town/` (one
// town, or several under `town/towns/`), `run.log`, `days.jsonl` (what each check found) and
// `story/` (start at 目录.md; written new each day).
//
// FILE is the environment of the run, a line a setting: the model's address, name and limits as
// deploy/runtime.env.example has them. Everybody thinks through that one address. It chooses who
// answers, queues, limits and retries; a request it cannot answer now waits alone, as long as it says,
// and is asked again, while everybody else goes on. One that refuses the key, or lets a model answer
// that the file does not name, ends the run. The key stays in its own file, readable by its owner
// only (AIVILIZATION_LLM_API_KEY_FILE). The token limit is the town's over all its starts.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  accessSync,
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    count: { type: 'string', default: '40' },
    towns: { type: 'string', default: '1' },
    seed: { type: 'string' },
    env: { type: 'string' },
    'until-day': { type: 'string' },
    hours: { type: 'string' },
    'until-ms': { type: 'string' },
    to: { type: 'string' },
  },
});
const DAY_MS = 86_400_000;
const LEAST_FREE_BYTES = 5e9;
const fail = (text) => {
  process.stderr.write(`${text}\n`);
  process.exit(1);
};
const need = (name) => values[name] ?? fail(`--${name} is needed`);
const whole = (name) => {
  const value = Number(need(name));
  return Number.isSafeInteger(value) && value > 0
    ? value
    : fail(`--${name} must be a whole number above 0`);
};
const dir = resolve(need('dir'));
const town = join(dir, 'town');
const cli = join(dir, 'program', 'cli.js');
const log = join(dir, 'run.log');
const starts = join(dir, 'starts.jsonl');
const checks = join(dir, 'days.jsonl');
const script = join(dir, 'program', 'live-town.mjs');
const unit = `town-${basename(dir)}`;
const package_ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const lines = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
const several = () => existsSync(join(town, 'civilization.json'));
/** Each town's directory. */
const roots = () =>
  several()
    ? readdirSync(join(town, 'towns'))
        .sort()
        .map((id) => join(town, 'towns', id))
    : [town];
const systemctl = (...args) =>
  spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' }).stdout.trim();
const running = () =>
  ['active', 'deactivating', 'activating'].includes(systemctl('is-active', unit));
/** What the town used of the model, over all its starts. */
const used = () => {
  const file = join(town, 'llm-usage.json');
  return existsSync(file) ? json(file) : undefined;
};
/** The last start's answers by machine, and how often a resident's next answer came from another. */
const machines = (from) => {
  const answers = lines(join(town, 'llm-answers.jsonl')).filter(
    (one) => one.machine && Date.parse(one.at) >= from,
  );
  const by = new Map();
  const last = new Map();
  let moved = 0;
  for (const one of answers) {
    by.set(one.machine, [...(by.get(one.machine) ?? []), one]);
    if (one.session === undefined) continue;
    if (last.has(one.session) && last.get(one.session) !== one.machine) moved += 1;
    last.set(one.session, one.machine);
  }
  const sum = (list, field) => list.reduce((all, one) => all + one[field], 0);
  const told = [...by].sort().map(([machine, list]) => {
    const took = list.map((one) => one.elapsedMs).sort((a, b) => a - b);
    const second = (share) => (took[Math.floor(took.length * share)] / 1000).toFixed(1);
    const cached = sum(list, 'cachedPromptTokens') / Math.max(1, sum(list, 'promptTokens'));
    const people = new Set(list.map((one) => one.session)).size;
    return `  ${machine}：答了 ${list.length} 次，占 ${((100 * list.length) / answers.length).toFixed(1)}%，${people} 位居民；缓存命中 ${(100 * cached).toFixed(1)}%；中位 ${second(0.5)} 秒，九成在 ${second(0.9)} 秒内`;
  });
  return by.size === 0 ? [] : [...told, `  居民中途换机器 ${moved} 次`];
};
const total = (one) => one.promptTokens + one.completionTokens + one.unansweredTokens;
/** The last such record of a journal that may be long; undefined where there is none. */
const lastRecord = (path, is) => {
  if (!existsSync(path)) return undefined;
  const size = statSync(path).size;
  const file = openSync(path, 'r');
  try {
    for (let read = 65_536; ; read *= 8) {
      const from = Math.max(0, size - read);
      const tail = Buffer.alloc(size - from);
      readSync(file, tail, 0, tail.length, from);
      // The first line may have begun before what was read.
      const written = tail
        .toString('utf8')
        .split('\n')
        .slice(from === 0 ? 0 : 1);
      const last = written.findLast((line) => line !== '' && is(line));
      if (last !== undefined) return JSON.parse(last);
      if (from === 0) return undefined;
    }
  } finally {
    closeSync(file);
  }
};
/**
 * The town's clock, from its own books: whoever lived in it last, a run of this script or not. Of
 * several towns the last hour their ledger closed; before anything happened, the hour it opens at.
 */
const clock = () => {
  const last = several()
    ? lastRecord(join(town, 'civilization-ledger.jsonl'), (line) =>
        line.startsWith('{"kind":"epoch"'),
      )
    : lastRecord(join(town, 'journal.jsonl'), () => true);
  return last?.endsAt ?? last?.at ?? json(join(roots()[0], 'manifest.json')).initialWorld.clock.now;
};

/** Everything a resident's life here rests on; a town without one of these is not started. */
function whatIsMissing(root) {
  const { policy, townDefinition: definition, residents } = json(join(root, 'manifest.json'));
  const name = definition?.civ?.trade?.federation?.townNames?.[basename(root)];
  const has = {
    看得见身边的人并当面说话: policy.nearby,
    旁听: policy.overhearing,
    身体: policy.body,
    习惯: policy.routines,
    中途被打断: policy.interrupts,
    有人回话就醒: policy.interrupts?.replyWake,
    心情: policy.mood,
    想有人陪: policy.socialNeed,
    打算: policy.intentions,
    性情: policy.temperament,
    家庭: policy.household,
    评价: policy.attestedReviews,
    约定和打官司: definition?.gen2?.agreements,
    网购: definition?.gen2?.onlineTrade,
    集日: definition?.gen2?.marketCalendar,
    选举和政事: definition?.gen2?.governance,
    地和房: definition?.w3?.property,
    放地: definition?.w3?.landGrant,
    盖楼: definition?.w3?.constructionLedger,
    外来人会来: definition?.w3?.outsideCandidates,
  };
  process.stdout.write(
    `${name === undefined ? '' : `${name}：`}居民 ${residents.length} 人；开着：${Object.keys(has)
      .filter((one) => has[one])
      .join('、')}\n`,
  );
  return Object.keys(has).filter((one) => !has[one]);
}
const check = () => {
  const missing = [...new Set(roots().flatMap(whatIsMissing))];
  if (missing.length > 0) fail(`没有开：${missing.join('、')}`);
};

async function prepare() {
  if (existsSync(town)) fail(`${town} exists already`);
  const git = (...args) =>
    execFileSync('git', ['-C', package_, ...args], { encoding: 'utf8' }).trim();
  if (git('status', '--porcelain') !== '') fail('the working tree has changes: commit them first');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The one piece is made of what the packages were last built to: built now, it is this commit.
  // Started from anywhere: both builds put their files by the directory they run in.
  process.chdir(package_);
  execFileSync('pnpm', ['--filter', '@aivilization/residents...', 'build'], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const { build } = await import('tsup');
  await build({
    config: false,
    silent: true,
    entry: [join(package_, 'src/cli.ts')],
    format: 'esm',
    platform: 'node',
    target: 'node22',
    outDir: join(dir, 'program'),
    clean: true,
    noExternal: [/.*/],
  });
  const commit = git('rev-parse', 'HEAD');
  writeFileSync(
    join(dir, 'program', 'package.json'),
    `${JSON.stringify({ type: 'module', commit, node: process.version }, null, 2)}\n`,
  );
  copyFileSync(fileURLToPath(import.meta.url), script);
  const towns = whole('towns');
  execFileSync(
    process.execPath,
    [
      cli,
      ...(towns === 1 ? ['init'] : ['civ', 'init']),
      '--root',
      town,
      '--count',
      values.count,
      ...(towns === 1
        ? []
        : towns === 3
          ? ['--preset', 'civilization-2024-g2']
          : ['--town-count', String(towns)]),
      ...(values.seed ? ['--seed', values.seed] : []),
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  process.stdout.write(`程序 ${commit}\n`);
  check();
}

const reachable = ({ hostname, port, protocol }) =>
  new Promise((done) => {
    const socket = connect({
      host: hostname,
      port: Number(port || (protocol === 'https:' ? 443 : 80)),
    });
    socket.setTimeout(5_000);
    socket.once('connect', () => (socket.destroy(), done(true)));
    for (const end of ['error', 'timeout']) socket.once(end, () => (socket.destroy(), done(false)));
  });

async function start() {
  if (running()) fail(`${unit} is running`);
  if (existsSync(town)) check();
  const given = parseEnv(readFileSync(resolve(need('env')), 'utf8'));
  const {
    AIVILIZATION_LLM_ENDPOINT: endpoint,
    AIVILIZATION_LLM_API_KEY_FILE: keyFile,
    AIVILIZATION_LLM_MODEL: model,
  } = given;
  if (!endpoint || !keyFile || !model || given.AIVILIZATION_LLM_API_KEY)
    fail('the file names the address, the model and the file of the key, never the key');
  accessSync(keyFile);
  if ((statSync(keyFile).mode & 0o077) !== 0)
    fail('the key file must be readable by its owner only');
  if (readFileSync(keyFile, 'utf8').trim() === '') fail('the key file is empty');
  const url = new URL(endpoint);
  if (!(await reachable(url))) fail(`${url.host} does not answer`);
  if ((values['until-day'] === undefined) === (values.hours === undefined))
    fail('give --until-day or --hours');
  if (!existsSync(town)) await prepare();
  const now = clock();
  const until =
    values.hours === undefined ? whole('until-day') * DAY_MS : now + whole('hours') * 3_600_000;
  if (until <= now) fail(`the town is already at ${(now / DAY_MS).toFixed(2)} days`);
  const { bavail, bsize } = statfsSync(dir);
  if (bavail * bsize < LEAST_FREE_BYTES) fail('less than 5 GB left on the disk');
  const env = {
    NODE_OPTIONS: '--max-old-space-size=6144',
    AIVILIZATION_LLM_MAX_TOKENS: 8_192,
    AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: 0,
    AIVILIZATION_RESIDENT_TAIL_TOKENS: 5_000,
    AIVILIZATION_RESIDENT_FEEDBACK: 'on',
    ...given,
  };
  systemctl('reset-failed', unit);
  execFileSync('systemd-run', [
    '--user',
    '--quiet',
    '--collect',
    `--unit=${unit}`,
    `--working-directory=${dir}`,
    '--property=Nice=5',
    '--property=KillMode=mixed',
    // A stop waits for the wakes that are running, and for the check after them.
    '--property=TimeoutStopSec=1800',
    `--property=StandardOutput=append:${log}`,
    `--property=StandardError=append:${log}`,
    ...Object.entries(env).map(([name, value]) => `--setenv=${name}=${value}`),
    process.execPath,
    script,
    'days',
    `--dir=${dir}`,
    `--until-ms=${until}`,
  ]);
  appendFileSync(
    starts,
    `${JSON.stringify({ at: new Date().toISOString(), env: given, until, clock: now, used: used() })}\n`,
  );
  process.stdout.write(
    `${unit} 开跑，到第 ${(until / DAY_MS).toFixed(2)} 天末；模型 ${model}（${url.host}）\n`,
  );
}

/** What the unit runs: day after day to the instant given, each checked and told at its end. */
async function days() {
  const until = whole('until-ms');
  let stopping = false;
  let living;
  // The first signal lets the running wakes finish, a second one breaks them off (`run`).
  process.on('SIGTERM', () => {
    stopping = true;
    living?.kill('SIGTERM');
  });
  const run = (...args) =>
    new Promise((done) => {
      living = spawn(process.execPath, [cli, ...args, `--root=${town}`], { stdio: 'inherit' });
      if (stopping) living.kill('SIGTERM');
      living.on('exit', (code) => done(code));
    });
  while (!stopping && clock() < until) {
    const end = Math.min(until, (Math.floor(clock() / DAY_MS) + 1) * DAY_MS);
    await run(...(several() ? ['civ', 'run'] : ['run']), '--timeout=300000', `--until-ms=${end}`);
    const at = clock();
    const look = (...args) => {
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [cli, ...args, `--root=${town}`],
        { encoding: 'utf8', maxBuffer: 1 << 28 },
      );
      process.stdout.write(stdout + stderr);
      return status === 0;
    };
    const ok = look(...(several() ? ['civ', 'verify'] : ['audit']));
    rmSync(join(dir, 'story'), { recursive: true, force: true });
    const story = look('story', `--out=${join(dir, 'story')}`);
    appendFileSync(
      checks,
      `${JSON.stringify({ at: new Date().toISOString(), clock: at, ok, story })}\n`,
    );
    if (!ok) fail('the check at the end of the day failed: the town stays stopped');
    if (at < end) break;
    // A stop asked for during the check is heard here.
    await pause(0);
  }
}

function status() {
  const at = clock();
  const last = existsSync(log)
    ? [
        ...readFileSync(log, 'utf8').matchAll(
          /"status": "(stopped|until-reached|provider-[a-z]+)"(?:,\s*"(?:reason|error)": "((?:[^"\\]|\\.)*)")?/gu,
        ),
      ].at(-1)
    : undefined;
  const told = [
    `${running() ? '在跑' : '停着'}；镇上过了 ${(at / 3_600_000).toFixed(1)} 小时；最近一次结束：${last ? `${last[1]} ${last[2] ?? ''}` : '没有'}`,
  ];
  const usage = used();
  const began = lines(starts).at(-1);
  if (usage !== undefined && began !== undefined) {
    const from = Date.parse(began.at);
    // Of the last start only: the wakes and the waits for an answer.
    let wakes = 0;
    let latest = from;
    const took = [];
    const residents = roots()
      .map((root) => join(root, 'agent'))
      .filter(existsSync)
      .flatMap((agents) => readdirSync(agents).map((id) => join(agents, id)));
    for (const resident of residents) {
      if (!statSync(resident).isDirectory()) continue;
      for (const file of readdirSync(resident)) {
        const path = join(resident, file);
        if (!/^turn-.*\.json$/u.test(file) || statSync(path).mtimeMs < from) continue;
        latest = Math.max(latest, statSync(path).mtimeMs);
        wakes += 1;
        for (const one of json(path).requestMeasurements) if (one.ok) took.push(one.elapsedMs);
      }
    }
    took.sort((a, b) => a - b);
    const second = (share) => ((took[Math.floor(took.length * share)] ?? 0) / 1000).toFixed(1);
    const since = (field) => usage[field] - (began.used?.[field] ?? 0);
    const hours = (latest - from) / 3_600_000;
    const tokens = total(usage) - (began.used === undefined ? 0 : total(began.used));
    const limit = began.env.AIVILIZATION_LLM_MAX_TOTAL_TOKENS;
    told.push(
      `共请求 ${usage.requests}，总 token ${total(usage)}${limit ? `，上限 ${limit}` : ''}（输入 ${usage.promptTokens}，其中缓存 ${usage.cachedPromptTokens}；输出 ${usage.completionTokens}；没等到回答的按最多算 ${usage.unansweredTokens}）`,
      `这一次：${wakes} 次醒来，${since('requests')} 次请求，答了 ${since('answered')} 次${hours > 0 ? `，每分钟 ${(since('requests') / (hours * 60)).toFixed(1)} 次请求` : ''}；缓存命中 ${((100 * since('cachedPromptTokens')) / Math.max(1, since('promptTokens'))).toFixed(1)}%；等一次回答 中位 ${second(0.5)} 秒，九成在 ${second(0.9)} 秒内`,
      ...machines(from),
    );
    if (at > began.clock) {
      const days = (at - began.clock) / DAY_MS;
      told.push(
        ...[1, 3, 7].map(
          (many) =>
            `照这个速度 ${many} 天：${(((tokens / days) * many) / 1e6).toFixed(0)} 百万 token，${((hours / days) * many).toFixed(1)} 小时`,
        ),
      );
    }
  }
  for (const one of lines(checks))
    told.push(
      `第 ${(one.clock / DAY_MS).toFixed(2)} 天末：查账、重放${several() ? '、镇间总账' : ''}${one.ok ? '都对' : '有错，见 run.log'}${one.story ? '' : '；故事没写成，见 run.log'}`,
    );
  process.stdout.write(`${told.join('\n')}\n`);
}

function archive() {
  if (running()) fail('stop it first');
  const to = resolve(need('to'));
  if (existsSync(to)) fail(`${to} exists already`);
  // The books and the replay are checked before the copy is worth keeping.
  execFileSync(
    process.execPath,
    [cli, ...(several() ? ['civ', 'verify'] : ['audit']), '--root', town],
    { stdio: 'inherit' },
  );
  // report.json repeats the journal and is written again by every run.
  execFileSync('tar', ['--zstd', '--exclude=report.json*', '-cf', to, '-C', dir, '.'], {
    stdio: 'inherit',
  });
  process.stdout.write(`${to} ${(statSync(to).size / 1e6).toFixed(1)} MB\n`);
}

const commands = {
  prepare,
  start,
  days,
  status,
  stop: () => {
    systemctl('stop', '--no-block', unit);
    process.stdout.write('不再叫醒新的人，正在醒着的办完就停\n');
  },
  archive,
};
await (commands[positionals[0]] ?? (() => fail('prepare | start | status | stop | archive')))();
