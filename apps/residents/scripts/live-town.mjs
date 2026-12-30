#!/usr/bin/env node
// One town, or several that trade with each other, lived by a real model for some days: prepared,
// started, stopped, gone on with, kept. Everything in one command, for three towns and a week:
//
//   node scripts/live-town.mjs start --dir DIR --towns 3 --seed SEED --backends FILE --until-day 7
//
//   node scripts/live-town.mjs prepare --dir DIR [--towns 1] [--count 40, in each] [--seed SEED]
//   node scripts/live-town.mjs start   --dir DIR --backends FILE (--until-day 1 | --hours 2)
//                                      (prepares first where nothing is yet)
//   node scripts/live-town.mjs status  --dir DIR
//   node scripts/live-town.mjs stop    --dir DIR      (running wakes finish first; start goes on)
//   node scripts/live-town.mjs release --dir DIR --backend NAME   (asks again one that was stopped)
//   node scripts/live-town.mjs archive --dir DIR --to FILE.tar.zst
//
// The town stops at the end of each day: its books and the replay from the first commit are checked,
// and of several towns the ledger between them; then its story is written and the next day begins. A
// day that does not check out is the last. `start` again goes on where it stopped.
//
// DIR holds `program/` (the CLI in one piece, without node_modules, and this script), `town/` (one
// town, or several under `town/towns/`), `run.log`, `days.jsonl` (what each check found) and
// `story/` (start at 目录.md; written new each day).
// FILE lists the model backends, one or several, each of its own model; each resident lives on one,
// so many on each as its `share` says beside the others' (9 and 1: nine in ten, and one):
//   [{ "name": "own", "endpoint": "http://HOST:PORT/v1", "keyFile": "/path/key", "model": "NAME",
//      "concurrency": 4, "share": 1, "contextWindowTokens": 131072, "compactTokens": 48000,
//      "hardLimitTokens": 64000, "maxTotalTokens": 50000000, "tokensPerMinute": 2600000,
//      "sessionHeader": "X-Session-Id",
//      "extraBody": { "chat_template_kwargs": { "enable_thinking": true } } }, …]
// `sessionHeader` (the header it keeps a conversation together by) and `extraBody` (what is added to
// each request) are sent to that one alone: say there what only its server understands.
// A rented model with a large window: "compactTokens": 100000, "hardLimitTokens": 130000.
// An address with several machines behind it names them: "machines": { "header": "x-backend",
//   "models": { "MACHINE": "the exact model name it answers with", … } }; any other pair ends its use.
// A gateway that chooses the provider, queues, limits and retries by itself says so: "routesItself":
// true. A request goes to it once, for 270 s; one it cannot answer now waits alone, as long as it says,
// and is asked again, while everybody else goes on. The others rest as a whole, as told below.
// `tokensPerMinute` (may be left out) is what it is asked for in any minute, cached tokens included:
// requests wait to stay under it. One that limits the rate all the same rests, its residents wait, and
// the line goes down a little, and slowly back; one that refuses the key or says its quota is spent is stopped and its residents
// go to the others, and where there is none the run ends. One that cannot be reached is waited for: its
// residents stay, the others go on. That stays so in later starts until it is released.
// A key stays in its file: only the path is passed on. A token limit is the town's over all its starts.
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
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    count: { type: 'string', default: '40' },
    towns: { type: 'string', default: '1' },
    seed: { type: 'string' },
    backends: { type: 'string' },
    backend: { type: 'string' },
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
/** By backend: what the town used there, and why it stopped, if it did. */
const used = () => {
  const file = join(town, 'llm-backends.json');
  return existsSync(file) ? json(file).backends : {};
};
/** What keeps a backend out of later starts too (`backends.ts`): it refused, or was not itself. */
const lastingStop = (one) =>
  one?.stopped !== undefined && !/^token-limit/u.test(one.stopped.why) ? one.stopped : undefined;
const REFUSED = { access: '不认密钥', quota: '额度用尽', rate: '限流' };
/** How a backend stands with its server: resting, limited lately, and the last refusals. */
const refusals = ({ limits, refusals: said = [] }) => [
  ...(limits?.restUntil > Date.now()
    ? [`  限流，歇到 ${new Date(limits.restUntil).toISOString()}`]
    : []),
  ...said
    .slice(-3)
    .map((one) => `  ${one.at} 被拒 ${one.status}（${REFUSED[one.kind]}）：${one.text}`),
];
/** The last start's answers by machine, and how often a resident's next answer came from another. */
const machines = (backend, from) => {
  const answers = lines(join(town, 'llm-answers.jsonl')).filter(
    (one) => one.backend === backend && one.machine && Date.parse(one.at) >= from,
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
    return `  ${machine}：答了 ${list.length} 次，${people} 位居民；缓存命中 ${(100 * cached).toFixed(1)}%；中位 ${second(0.5)} 秒，九成在 ${second(0.9)} 秒内`;
  });
  return by.size === 0 ? [] : [...told, `  居民中途换机器 ${moved} 次`];
};
/** What it is held to in a minute now, what it was asked for in the last one, and the waits for it. */
const pace = (backend, listed, { limits }, waitedMs, requests) => {
  if (listed === undefined) return [];
  const wan = (tokens) => `${(tokens / 1e4).toFixed(0)} 万`;
  const lately = lines(join(town, 'llm-answers.jsonl'))
    .filter((one) => one.backend === backend && Date.parse(one.at) > Date.now() - 60_000)
    .reduce((sum, one) => sum + one.promptTokens + one.completionTokens, 0);
  return [
    `  每分钟 token：最近一分钟 ${wan(lately)}，线 ${wan(listed)}${limits?.line ? `（${new Date(limits.line.at).toISOString()} 最近一次限流，那时定在 ${wan(limits.line.to)}，半小时没被拒就加一成）` : ''}；为它一共等了 ${(waitedMs / 60_000).toFixed(1)} 分钟，平均每次 ${(waitedMs / 1000 / Math.max(1, requests)).toFixed(1)} 秒`,
  ];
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
    记忆: policy.memory,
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
  const backends = json(resolve(need('backends')));
  const stopped = (one) => lastingStop(used()[one.name]);
  if (backends.every(stopped)) fail('清单里的后端都停用着');
  let there = 0;
  for (const one of backends) {
    accessSync(one.keyFile);
    if ((statSync(one.keyFile).mode & 0o077) !== 0)
      fail(`${one.name}: the key file must be readable by its owner only`);
    if (readFileSync(one.keyFile, 'utf8').trim() === '') fail(`${one.name}: the key file is empty`);
    const url = new URL(one.endpoint);
    // One that is stopped is not asked anything.
    if (stopped(one)) continue;
    if (await reachable(url)) there += 1;
    else
      process.stdout.write(`${one.name}: ${url.host} does not answer; its residents will wait\n`);
  }
  if (there === 0) fail('no backend answers');
  if ((values['until-day'] === undefined) === (values.hours === undefined))
    fail('give --until-day or --hours');
  if (!existsSync(town)) await prepare();
  const now = clock();
  const until =
    values.hours === undefined ? whole('until-day') * DAY_MS : now + whole('hours') * 3_600_000;
  if (until <= now) fail(`the town is already at ${(now / DAY_MS).toFixed(2)} days`);
  const { bavail, bsize } = statfsSync(dir);
  if (bavail * bsize < LEAST_FREE_BYTES) fail('less than 5 GB left on the disk');
  // The run reads the list as it was at its start; it names key files and holds no key.
  const list = join(dir, 'backends.json');
  writeFileSync(list, `${JSON.stringify(backends, null, 2)}\n`, { mode: 0o600 });
  const env = {
    NODE_OPTIONS: '--max-old-space-size=6144',
    AIVILIZATION_LLM_BACKENDS: list,
    AIVILIZATION_LLM_MAX_TOKENS: 8_192,
    AIVILIZATION_LLM_TIMEOUT_MS: 240_000,
    // One id per resident, compactions and restarts included: behind one address with several
    // machines it keeps them on the machine that holds their prefix.
    AIVILIZATION_LLM_SESSION_SCOPE: 'resident',
    AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: 0,
    AIVILIZATION_RESIDENT_TAIL_TOKENS: 5_000,
    AIVILIZATION_RESIDENT_FEEDBACK: 'on',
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
    `${JSON.stringify({ at: new Date().toISOString(), backends, until, clock: now, used: used() })}\n`,
  );
  process.stdout.write(
    `${unit} 开跑，到第 ${(until / DAY_MS).toFixed(2)} 天末；${backends
      .map(
        (one) =>
          `${one.name} ${stopped(one) ? `停用着（${stopped(one).why}）` : `分到 ${one.share} 份居民、并发 ${one.concurrency}、上限 ${one.maxTotalTokens}${one.tokensPerMinute ? `、每分钟 ${one.tokensPerMinute}` : ''}`}`,
      )
      .join('；')}\n`,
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
          /"status": "(stopped|until-reached|provider-[a-z]+)"(?:,\s*"reason": "([^"]*)")?/gu,
        ),
      ].at(-1)
    : undefined;
  const told = [
    `${running() ? '在跑' : '停着'}；镇上过了 ${(at / 3_600_000).toFixed(1)} 小时；最近一次结束：${last ? `${last[1]} ${last[2] ?? ''}` : '没有'}`,
  ];
  const now = used();
  const began = existsSync(starts)
    ? JSON.parse(readFileSync(starts, 'utf8').trim().split('\n').at(-1))
    : undefined;
  const from = began === undefined ? 0 : Date.parse(began.at);
  // Of the last start only: the wakes and the waits for an answer, by the host that answered.
  const hosts = new Map();
  let latest = from;
  const residents = (began === undefined ? [] : roots())
    .map((root) => join(root, 'agent'))
    .filter(existsSync)
    .flatMap((agents) => readdirSync(agents).map((id) => join(agents, id)));
  for (const resident of residents) {
    if (!statSync(resident).isDirectory()) continue;
    for (const file of readdirSync(resident)) {
      const path = join(resident, file);
      if (!/^turn-.*\.json$/u.test(file) || statSync(path).mtimeMs < from) continue;
      latest = Math.max(latest, statSync(path).mtimeMs);
      const turn = json(path);
      const host = hosts.get(turn.endpointHost) ?? { wakes: 0, took: [] };
      hosts.set(turn.endpointHost, host);
      host.wakes += 1;
      for (const one of turn.requestMeasurements ?? []) if (one.ok) host.took.push(one.elapsedMs);
    }
  }
  const hours = (latest - from) / 3_600_000;
  let tokens = 0;
  let requests = 0;
  const split = [];
  for (const [name, { usage, stopped, ...rest }] of Object.entries(now)) {
    const before = began?.used[name]?.usage;
    const since = (field) => (usage[field] ?? 0) - (before?.[field] ?? 0);
    tokens += total(usage) - (before === undefined ? 0 : total(before));
    requests += since('requests');
    split.push([name, since('answered')]);
    const limited = (rest.refusals ?? []).filter(
      (one) => one.kind === 'rate' && Date.parse(one.at) >= from,
    ).length;
    const { endpoint, maxTotalTokens, tokensPerMinute } =
      began?.backends.find((one) => one.name === name) ?? {};
    const { wakes, took } = hosts.get(endpoint && new URL(endpoint).host) ?? { wakes: 0, took: [] };
    took.sort((a, b) => a - b);
    const second = (share) => ((took[Math.floor(took.length * share)] ?? 0) / 1000).toFixed(1);
    told.push(
      `【${name}】${stopped === undefined ? '' : `已停用（${stopped.at}：${stopped.why}）；`}共请求 ${usage.requests}，总 token ${total(usage)}${maxTotalTokens ? `，上限 ${maxTotalTokens}` : ''}（输入 ${usage.promptTokens}，其中缓存 ${usage.cachedPromptTokens}；输出 ${usage.completionTokens}；没等到回答的按最多算 ${usage.unansweredTokens}）`,
      `  这一次：${wakes} 次醒来，${since('requests')} 次请求${hours > 0 ? `，每分钟 ${(since('requests') / (hours * 60)).toFixed(1)} 次` : ''}；缓存命中 ${((100 * since('cachedPromptTokens')) / Math.max(1, since('promptTokens'))).toFixed(1)}%；一次请求连排队 中位 ${second(0.5)} 秒，九成在 ${second(0.9)} 秒内；被限流 ${limited} 次`,
      ...pace(name, tokensPerMinute, rest, since('waitedMs'), since('requests')),
      ...machines(name, from),
      ...refusals(rest),
    );
  }
  const answered = split.reduce((sum, [, many]) => sum + many, 0);
  if (answered > 0)
    told.push(
      `这一次谁答的：${split.map(([name, many]) => `${name} ${many} 次，占 ${((100 * many) / answered).toFixed(1)}%`).join('；')}`,
    );
  if (began !== undefined && at > began.clock) {
    const days = (at - began.clock) / DAY_MS;
    told.push(
      `这一次合计：每分钟 ${(requests / (hours * 60)).toFixed(1)} 次请求`,
      ...[1, 3, 7].map(
        (many) =>
          `照这个速度 ${many} 天：${(((tokens / days) * many) / 1e6).toFixed(0)} 百万 token，${((hours / days) * many).toFixed(1)} 小时`,
      ),
    );
  }
  for (const one of lines(checks))
    told.push(
      `第 ${(one.clock / DAY_MS).toFixed(2)} 天末：查账、重放${several() ? '、镇间总账' : ''}${one.ok ? '都对' : '有错，见 run.log'}${one.story ? '' : '；故事没写成，见 run.log'}`,
    );
  process.stdout.write(`${told.join('\n')}\n`);
}

/** The operator says a stopped backend may be asked again. */
function release() {
  if (running()) fail('stop it first');
  const name = need('backend');
  const file = join(town, 'llm-backends.json');
  const kept = json(file);
  const { stopped, limits: _limits, ...rest } = kept.backends[name] ?? {};
  if (stopped === undefined) fail(`${name} is not stopped`);
  writeFileSync(
    file,
    `${JSON.stringify({ ...kept, backends: { ...kept.backends, [name]: rest } }, null, 2)}\n`,
    { mode: 0o600 },
  );
  process.stdout.write(`${name} 放开了（停用于 ${stopped.at}：${stopped.why}）\n`);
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
  release,
  status,
  stop: () => {
    systemctl('stop', '--no-block', unit);
    process.stdout.write('不再叫醒新的人，正在醒着的办完就停\n');
  },
  archive,
};
await (
  commands[positionals[0]] ?? (() => fail('prepare | start | status | stop | release | archive'))
)();
