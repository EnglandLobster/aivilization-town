#!/usr/bin/env node
// One town lived by a real model for some days: prepared, started, stopped, gone on with, kept.
//
//   node scripts/live-town.mjs prepare --dir DIR [--count 40] [--seed SEED]
//   node scripts/live-town.mjs start   --dir DIR --endpoint URL --key-file FILE --concurrency 4
//                                      --max-total-tokens 50000000 (--until-day 1 | --hours 2)
//                                      [--model NAME] [--thinking on|off]
//   node scripts/live-town.mjs status  --dir DIR
//   node scripts/live-town.mjs stop    --dir DIR      (running wakes finish first; start goes on)
//   node scripts/live-town.mjs archive --dir DIR --to FILE.tar.zst
//
// DIR holds `program/` (the CLI in one piece, without node_modules), `town/` and `run.log`. The key
// stays in its file: only the path is passed on. The token limit is the town's over all its starts.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  accessSync,
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statfsSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string' },
    count: { type: 'string', default: '40' },
    seed: { type: 'string' },
    endpoint: { type: 'string' },
    'key-file': { type: 'string' },
    concurrency: { type: 'string' },
    'max-total-tokens': { type: 'string' },
    'until-day': { type: 'string' },
    hours: { type: 'string' },
    model: { type: 'string', default: 'qwen4-35b-a3b-ud-iq4_xs' },
    thinking: { type: 'string', default: 'on' },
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
const unit = `town-${basename(dir)}`;
const package_ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const systemctl = (...args) =>
  spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' }).stdout.trim();
const running = () =>
  ['active', 'deactivating', 'activating'].includes(systemctl('is-active', unit));
const usage = () => {
  const file = join(town, 'llm-usage.json');
  return existsSync(file)
    ? json(file)
    : {
        requests: 0,
        promptTokens: 0,
        cachedPromptTokens: 0,
        completionTokens: 0,
        unansweredTokens: 0,
      };
};
/** The town's clock as the log last told it; before the first run, the hour it opens at. */
const clock = () =>
  Number(
    (existsSync(log)
      ? [...readFileSync(log, 'utf8').matchAll(/"simulationTime": (\d+)/gu)].at(-1)?.[1]
      : undefined) ?? json(join(town, 'manifest.json')).initialWorld.clock.now,
  );

/** Everything a resident's life here rests on; a town without one of these is not started. */
function whatIsMissing() {
  const { policy, townDefinition: definition, residents } = json(join(town, 'manifest.json'));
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
    破产: definition?.w3?.insolvency,
    外来人会来: definition?.w3?.outsideCandidates,
  };
  process.stdout.write(
    `居民 ${residents.length} 人；开着：${Object.keys(has)
      .filter((one) => has[one])
      .join('、')}\n`,
  );
  return Object.keys(has).filter((one) => !has[one]);
}
const check = () => {
  const missing = whatIsMissing();
  if (missing.length > 0) fail(`没有开：${missing.join('、')}`);
};

async function prepare() {
  if (existsSync(town)) fail(`${town} exists already`);
  const git = (...args) =>
    execFileSync('git', ['-C', package_, ...args], { encoding: 'utf8' }).trim();
  if (git('status', '--porcelain') !== '') fail('the working tree has changes: commit them first');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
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
  execFileSync(
    process.execPath,
    [
      cli,
      'init',
      '--root',
      town,
      '--count',
      values.count,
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
  check();
  const url = new URL(need('endpoint'));
  if (url.pathname === '/') url.pathname = '/v1';
  const keyFile = resolve(need('key-file'));
  accessSync(keyFile);
  if ((statSync(keyFile).mode & 0o077) !== 0)
    fail('the key file must be readable by its owner only');
  if (readFileSync(keyFile, 'utf8').trim() === '') fail('the key file is empty');
  if ((values['until-day'] === undefined) === (values.hours === undefined))
    fail('give --until-day or --hours');
  if (!['on', 'off'].includes(values.thinking)) fail('--thinking is on or off');
  const concurrency = whole('concurrency');
  const limit = whole('max-total-tokens');
  const now = clock();
  const until =
    values.hours === undefined ? whole('until-day') * DAY_MS : now + whole('hours') * 3_600_000;
  if (until <= now) fail(`the town is already at ${(now / DAY_MS).toFixed(2)} days`);
  const { bavail, bsize } = statfsSync(dir);
  if (bavail * bsize < LEAST_FREE_BYTES) fail('less than 5 GB left on the disk');
  if (!(await reachable(url))) fail(`${url.host} does not answer`);
  const env = {
    NODE_OPTIONS: '--max-old-space-size=6144',
    AIVILIZATION_LLM_ENDPOINT: url.href,
    AIVILIZATION_LLM_API_KEY_FILE: keyFile,
    AIVILIZATION_LLM_MODEL: values.model,
    AIVILIZATION_LLM_SERVED_MODEL: values.model,
    AIVILIZATION_LLM_MAX_TOTAL_TOKENS: limit,
    AIVILIZATION_LLM_MAX_CONCURRENCY: concurrency,
    AIVILIZATION_LLM_MIN_CONCURRENCY: 1,
    AIVILIZATION_LLM_MAX_TOKENS: 8_192,
    AIVILIZATION_LLM_TIMEOUT_MS: 240_000,
    AIVILIZATION_LLM_SESSION_HEADER: 'X-Session-Id',
    AIVILIZATION_LLM_EXTRA_BODY: JSON.stringify({
      chat_template_kwargs: { enable_thinking: values.thinking === 'on' },
      strata_prefix: { messages: 1 },
    }),
    // The local tier: a server with a 128K context.
    AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: 131_072,
    AIVILIZATION_RESIDENT_COMPACT_TOKENS: 48_000,
    AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: 64_000,
    AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: 0,
    AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS: 12_000,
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
    // A stop waits for the wakes that are running.
    '--property=TimeoutStopSec=900',
    `--property=StandardOutput=append:${log}`,
    `--property=StandardError=append:${log}`,
    ...Object.entries(env).map(([name, value]) => `--setenv=${name}=${value}`),
    process.execPath,
    cli,
    'run',
    `--root=${town}`,
    '--mode=free',
    `--concurrency=${concurrency}`,
    '--timeout=300000',
    `--until-ms=${until}`,
  ]);
  appendFileSync(
    starts,
    `${JSON.stringify({ at: new Date().toISOString(), host: url.host, model: values.model, thinking: values.thinking, concurrency, limit, until, clock: now, usage: usage() })}\n`,
  );
  process.stdout.write(
    `${unit} 开跑，到第 ${(until / DAY_MS).toFixed(2)} 天末，总量上限 ${limit}\n`,
  );
}

function status() {
  const now = usage();
  const total = now.promptTokens + now.completionTokens + now.unansweredTokens;
  const at = clock();
  const last = existsSync(log)
    ? [
        ...readFileSync(log, 'utf8').matchAll(
          /"status": "(stopped|until-reached|provider-[a-z]+)"(?:,\s*"reason": "([^"]*)")?/gu,
        ),
      ].at(-1)
    : undefined;
  const lines = [
    `${running() ? '在跑' : '停着'}；镇上过了 ${(at / 3_600_000).toFixed(1)} 小时；最近一次结束：${last ? `${last[1]} ${last[2] ?? ''}` : '没有'}`,
    `请求 ${now.requests}，总 token ${total}（输入 ${now.promptTokens}，其中缓存 ${now.cachedPromptTokens}；输出 ${now.completionTokens}；没等到回答的按最多算 ${now.unansweredTokens}）`,
  ];
  const began = existsSync(starts)
    ? JSON.parse(readFileSync(starts, 'utf8').trim().split('\n').at(-1))
    : undefined;
  if (began !== undefined && at > began.clock) {
    // Of the last start only: how fast, how much, how well cached, and the wait for an answer.
    const from = Date.parse(began.at);
    const took = [];
    let wakes = 0;
    let latest = from;
    const agents = join(town, 'agent');
    for (const id of existsSync(agents) ? readdirSync(agents) : []) {
      if (!statSync(join(agents, id)).isDirectory()) continue;
      for (const file of readdirSync(join(agents, id))) {
        const path = join(agents, id, file);
        if (!/^turn-.*\.json$/u.test(file) || statSync(path).mtimeMs < from) continue;
        wakes += 1;
        latest = Math.max(latest, statSync(path).mtimeMs);
        for (const one of json(path).requestMeasurements ?? [])
          if (one.ok) took.push(one.elapsedMs);
      }
    }
    took.sort((a, b) => a - b);
    const second = (share) => ((took[Math.floor(took.length * share)] ?? 0) / 1000).toFixed(1);
    const days = (at - began.clock) / DAY_MS;
    const hours = (latest - from) / 3_600_000;
    const used = (name) => now[name] - began.usage[name];
    const tokens = used('promptTokens') + used('completionTokens') + used('unansweredTokens');
    lines.push(
      `这一次：${wakes} 次醒来，${used('requests')} 次请求，每分钟 ${(used('requests') / (hours * 60)).toFixed(1)} 次；缓存命中 ${((100 * used('cachedPromptTokens')) / Math.max(1, used('promptTokens'))).toFixed(1)}%；一次请求连排队 中位 ${second(0.5)} 秒，九成在 ${second(0.9)} 秒内`,
      ...[1, 3, 7].map(
        (many) =>
          `照这个速度 ${many} 天：${(((tokens / days) * many) / 1e6).toFixed(0)} 百万 token，${((hours / days) * many).toFixed(1)} 小时`,
      ),
    );
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

function archive() {
  if (running()) fail('stop it first');
  const to = resolve(need('to'));
  if (existsSync(to)) fail(`${to} exists already`);
  // The books and the replay are checked before the copy is worth keeping.
  execFileSync(process.execPath, [cli, 'verify-journal', '--root', town], { stdio: 'inherit' });
  // report.json repeats the journal and is written again by every run.
  execFileSync('tar', ['--zstd', '--exclude=town/report.json*', '-cf', to, '-C', dir, '.'], {
    stdio: 'inherit',
  });
  process.stdout.write(`${to} ${(statSync(to).size / 1e6).toFixed(1)} MB\n`);
}

const commands = {
  prepare,
  start,
  status,
  stop: () => {
    systemctl('stop', '--no-block', unit);
    process.stdout.write('不再叫醒新的人，正在醒着的办完就停\n');
  },
  archive,
};
await (commands[positionals[0]] ?? (() => fail('prepare | start | status | stop | archive')))();
