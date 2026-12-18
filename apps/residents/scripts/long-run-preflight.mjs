#!/usr/bin/env node
/**
 * Offline long-run preflight: drives generations of the town(s) with the deterministic heuristic
 * brain (no model, no network) for N simulated days, samples daily growth/conservation curves, and
 * verifies replay, money conservation, balance-of-payments reconciliation and inventory invariants.
 *
 *   pnpm --filter @aivilization/residents preflight:long-run -- [--scenario single|triple|all] [--days 35]
 *
 * Defaults mirror the upcoming live runs:
 *   single: 1×150 county-g2, seed open-residents-v1, concurrency 26, hot cohort 36,
 *           32k/32k/16k/42k/5k compaction.
 *   triple: civilization-2024-g2-v2, seed civ-g2-default, 3×100, concurrency 12/town,
 *           shared pool 38, hot cohort 14, 32k/24k/12k/42k/8k compaction.
 *
 * This is a scripted-resident preflight, not evidence of mature model-driven society behavior.
 * It is deliberately not part of remote CI.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as worker from '@aivilization/worker';
import * as residents from '../dist/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..', '..');
const CLI = resolve(HERE, '..', 'dist', 'cli.js');
const SELF = fileURLToPath(import.meta.url);
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_AVAILABLE_MIB = 8192;

const PRESETS = {
  single: {
    profile: 'county-g2',
    count: 150,
    defaultSeed: 'open-residents-v1',
    concurrency: 26,
    pool: 26,
    hotCohortSize: 36,
    compactTokens: 32000,
    hardLimitTokens: 42000,
    softCompactTokens: 32000,
    softCompactLowTokens: 16000,
    tailTokens: 5000,
    timeoutMs: 300000,
  },
  triple: {
    preset: 'civilization-2024-g2-v2',
    defaultSeed: 'civ-g2-default',
    concurrency: 12,
    pool: 38,
    hotCohortSize: 14,
    compactTokens: 32000,
    hardLimitTokens: 42000,
    softCompactTokens: 24000,
    softCompactLowTokens: 12000,
    tailTokens: 8000,
    timeoutMs: 300000,
  },
};

const SCRIPT_CHECK_NAMES = [
  'run-completed',
  'simulated-days-reached',
  'money-conservation-every-sample',
  'inventory-invariants-every-sample',
  'journal-replay-matches-live',
  'journal-snapshots-valid',
  'reopen-digest-matches-live',
  'balance-of-payments-reconciled',
  'no-provider-errors',
  'no-request-rejections',
  'no-unreadable-traces',
];

const EVENT_FIELDS = [
  'worldEvents',
  'informationEvents',
  'householdEvents',
  'cognitiveEvents',
  'reviewEvents',
  'sharedRecordsEvents',
  'coordinationEvents',
  'collaborationEvents',
  'communicationEvents',
  'collectiveEvents',
  'agreementEvents',
  'activityEvents',
];

const LAST_CONTEXT_FIELDS = [
  'personCards',
  'identity',
  'standing',
  'self',
  'memories',
  'peerFacts',
  'perception',
  'lifeInbox',
  'placeMenu',
];

const USAGE = `Usage: node apps/residents/scripts/long-run-preflight.mjs [options]

Options:
  --scenario single|triple|all   Scenario(s) to run (default: all)
  --days N                       Simulated days per scenario (default: 35)
  --out-dir DIR                  Output directory (default: .local/long-run-preflight)
  --keep-data                    Keep raw town/civilization data after a passing scenario
  --resume                       Continue an existing scenario data root and daily samples to --days
  --rss-abort-mb N               Abort a child above this RSS (default: 12288)
  --max-wall-seconds N           Per-scenario wall limit (default: 7200 single, 14400 triple)
  --stall-seconds N              Abort when child heartbeat is stale during init/run (default: 240)
  --work-stall-seconds N         Abort when a running child makes no progress (default: 300)
  --seed-single STRING           Single-town seed (default: open-residents-v1)
  --seed-triple STRING           Civilization seed (default: civ-g2-default)
  --help                         Show this help
`;

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function parseNonNegativeInt(text, name) {
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error(`${name} must be a non-negative integer`);
  return value;
}

function parsePositiveInt(text, name) {
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive integer`);
  return value;
}

function parseArgs(argv) {
  const options = {
    scenario: 'all',
    days: 35,
    outDir: join(REPO_ROOT, '.local', 'long-run-preflight'),
    keepData: false,
    resume: false,
    rssAbortMb: 12288,
    maxWallSeconds: undefined,
    stallSeconds: 240,
    workStallSeconds: 300,
    seedSingle: PRESETS.single.defaultSeed,
    seedTriple: PRESETS.triple.defaultSeed,
    child: undefined,
    childRoot: undefined,
    childOut: undefined,
    childSeed: undefined,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => {
      const value = argv[++index];
      if (value === undefined) throw new Error(`missing value for ${arg}`);
      return value;
    };
    switch (arg) {
      case '--scenario':
        options.scenario = next();
        if (!['single', 'triple', 'all'].includes(options.scenario))
          throw new Error('--scenario must be single, triple or all');
        break;
      case '--days':
        options.days = parsePositiveInt(next(), '--days');
        break;
      case '--out-dir':
        options.outDir = resolve(next());
        break;
      case '--keep-data':
        options.keepData = true;
        break;
      case '--resume':
        options.resume = true;
        break;
      case '--rss-abort-mb':
        options.rssAbortMb = parsePositiveInt(next(), '--rss-abort-mb');
        break;
      case '--max-wall-seconds':
        options.maxWallSeconds = parsePositiveInt(next(), '--max-wall-seconds');
        break;
      case '--stall-seconds':
        options.stallSeconds = parsePositiveInt(next(), '--stall-seconds');
        break;
      case '--work-stall-seconds':
        options.workStallSeconds = parsePositiveInt(next(), '--work-stall-seconds');
        break;
      case '--seed-single':
        options.seedSingle = next();
        break;
      case '--seed-triple':
        options.seedTriple = next();
        break;
      case '--child':
        options.child = next();
        if (!['single', 'triple'].includes(options.child))
          throw new Error('child scenario must be single or triple');
        break;
      case '--root':
        options.childRoot = resolve(next());
        break;
      case '--out':
        options.childOut = resolve(next());
        break;
      case '--seed':
        options.childSeed = next();
        break;
      case '--help':
      case '-h':
        process.stdout.write(USAGE);
        process.exit(0);
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function readAvailableMiB() {
  try {
    const text = readFileSync('/proc/meminfo', 'utf8');
    const match = /MemAvailable:\s+(\d+)\s+kB/.exec(text);
    return match === null ? null : Math.round(Number(match[1]) / 1024);
  } catch {
    return null;
  }
}

function readRssMiB(pid) {
  try {
    const text = readFileSync(`/proc/${pid}/status`, 'utf8');
    const match = /VmRSS:\s+(\d+)\s+kB/.exec(text);
    return match === null ? null : Math.round(Number(match[1]) / 1024);
  } catch {
    return null;
  }
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes)) return String(bytes);
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function dirStats(path) {
  let bytes = 0;
  let files = 0;
  if (!existsSync(path)) return { bytes, files };
  const stack = [path];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() || entry.isSymbolicLink()) {
        try {
          bytes += statSync(full).size;
          files++;
        } catch {
          // A file may rotate or vanish between readdir and stat; skip it.
        }
      }
    }
  }
  return { bytes, files };
}

function fileBytes(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function countOf(value) {
  if (value === null || value === undefined) return 0;
  if (Array.isArray(value)) return value.length;
  if (value instanceof Map || value instanceof Set) return value.size;
  if (typeof value === 'object') return Object.keys(value).length;
  return 0;
}

function jsonChars(value) {
  if (value === undefined) return 0;
  if (typeof value === 'string') return value.length;
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

function increment(map, key, amount = 1) {
  map[key] = (map[key] ?? 0) + amount;
}

function addCounters(into, from) {
  for (const [key, value] of Object.entries(from ?? {})) increment(into, key, value);
}

function mergeCounterMaps(list) {
  const merged = {};
  for (const item of list) addCounters(merged, item);
  return merged;
}

function emptyTraceAcc() {
  return {
    turnFiles: 0,
    traceBytes: 0,
    statuses: {},
    ends: {},
    opened: {},
    compactions: 0,
    compactionReasons: {},
    softCompactionBatches: 0,
    softCompactedToolResults: 0,
    elapsedMsTotal: 0,
    elapsedMsMax: 0,
    stepsTotal: 0,
    promptTokens: 0,
    cachedPromptTokens: 0,
    completionTokens: 0,
    townCommands: 0,
    maxSizeTokens: 0,
    memoryPolicies: {},
    filesUnreadable: 0,
  };
}

function mergeTraceAcc(list) {
  const merged = emptyTraceAcc();
  for (const item of list) {
    merged.turnFiles += item.turnFiles ?? 0;
    merged.traceBytes += item.traceBytes ?? 0;
    addCounters(merged.statuses, item.statuses);
    addCounters(merged.ends, item.ends);
    addCounters(merged.opened, item.opened);
    merged.compactions += item.compactions ?? 0;
    addCounters(merged.compactionReasons, item.compactionReasons);
    merged.softCompactionBatches += item.softCompactionBatches ?? 0;
    merged.softCompactedToolResults += item.softCompactedToolResults ?? 0;
    merged.elapsedMsTotal += item.elapsedMsTotal ?? 0;
    merged.elapsedMsMax = Math.max(merged.elapsedMsMax, item.elapsedMsMax ?? 0);
    merged.stepsTotal += item.stepsTotal ?? 0;
    merged.promptTokens += item.promptTokens ?? 0;
    merged.cachedPromptTokens += item.cachedPromptTokens ?? 0;
    merged.completionTokens += item.completionTokens ?? 0;
    merged.townCommands += item.townCommands ?? 0;
    merged.maxSizeTokens = Math.max(merged.maxSizeTokens, item.maxSizeTokens ?? 0);
    addCounters(merged.memoryPolicies, item.memoryPolicies);
    merged.filesUnreadable += item.filesUnreadable ?? 0;
  }
  return merged;
}

function emptyOppAcc() {
  return {
    started: 0,
    finished: 0,
    finishedStatus: {},
    requeued: 0,
    requestRejected: {},
    isolated: {},
    idle: 0,
    providerUnavailable: 0,
    providerOutage: 0,
    providerRejected: 0,
  };
}

function mergeOppAcc(list) {
  const merged = emptyOppAcc();
  for (const item of list) {
    merged.started += item.started ?? 0;
    merged.finished += item.finished ?? 0;
    addCounters(merged.finishedStatus, item.finishedStatus);
    merged.requeued += item.requeued ?? 0;
    addCounters(merged.requestRejected, item.requestRejected);
    addCounters(merged.isolated, item.isolated);
    merged.idle += item.idle ?? 0;
    merged.providerUnavailable += item.providerUnavailable ?? 0;
    merged.providerOutage += item.providerOutage ?? 0;
    merged.providerRejected += item.providerRejected ?? 0;
  }
  return merged;
}

function mergeResidentStats(list) {
  const summed = {};
  const maxima = {};
  let count = 0;
  let compactNextCount = 0;
  for (const item of list) {
    if (item === undefined) continue;
    count += item.count ?? 0;
    compactNextCount += item.compactNextCount ?? 0;
    for (const [key, value] of Object.entries(item.sum ?? {})) increment(summed, key, value);
    for (const [key, value] of Object.entries(item.max ?? {}))
      maxima[key] = Math.max(maxima[key] ?? 0, value ?? 0);
  }
  const avg = {};
  for (const [key, value] of Object.entries(summed)) avg[key] = count === 0 ? 0 : value / count;
  return { count, compactNextCount, sum: summed, avg, max: maxima };
}

function inventoryIssues(inventory, path, issues) {
  if (inventory === undefined || inventory === null) return;
  if (typeof inventory !== 'object' || Array.isArray(inventory)) {
    issues.push(`${path}:not-object`);
    return;
  }
  for (const [commodity, quantity] of Object.entries(inventory)) {
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0)
      issues.push(`${path}.${commodity}=${String(quantity)}`);
  }
}

function collectInventoryViolations(state) {
  const issues = [];
  const world = state.world;
  for (const [id, agent] of Object.entries(world.agents ?? {}))
    inventoryIssues(agent.inventory, `agent.${id}.inventory`, issues);
  for (const [id, enterprise] of Object.entries(world.enterprises ?? {}))
    inventoryIssues(enterprise.inventory, `enterprise.${id}.inventory`, issues);
  inventoryIssues(world.publicInventory, 'world.publicInventory', issues);
  const materials = world.materials;
  if (materials) {
    for (const [id, stock] of Object.entries(materials.stocks ?? {}))
      inventoryIssues(stock.inventory, `stock.${id}.inventory`, issues);
    for (const [id, reservation] of Object.entries(materials.reservations?.records ?? {})) {
      for (const field of ['original', 'held', 'allocated', 'returned'])
        inventoryIssues(reservation[field], `reservation.${id}.${field}`, issues);
    }
    const processV2 = materials.processV2;
    if (processV2) {
      for (const [id, session] of Object.entries(processV2.sessions ?? {})) {
        inventoryIssues(session.inputsHeld, `process.${id}.inputsHeld`, issues);
        inventoryIssues(session.outputs, `process.${id}.outputs`, issues);
        inventoryIssues(session.byproducts, `process.${id}.byproducts`, issues);
        if (
          typeof session.slots !== 'number' ||
          !Number.isFinite(session.slots) ||
          session.slots < 0
        )
          issues.push(`process.${id}.slots=${String(session.slots)}`);
        for (const [batchId, wear] of Object.entries(session.wearByBatch ?? {})) {
          if (typeof wear !== 'number' || !Number.isFinite(wear) || wear < 0)
            issues.push(`process.${id}.wear.${batchId}=${String(wear)}`);
        }
      }
      for (const [id, batch] of Object.entries(processV2.durableBatches ?? {})) {
        if (
          typeof batch.quantity !== 'number' ||
          !Number.isFinite(batch.quantity) ||
          batch.quantity < 0
        )
          issues.push(`durable.${id}.quantity=${String(batch.quantity)}`);
        for (const field of ['durability', 'durabilityMax']) {
          if (
            typeof batch[field] !== 'number' ||
            !Number.isFinite(batch[field]) ||
            batch[field] < 0
          )
            issues.push(`durable.${id}.${field}=${String(batch[field])}`);
        }
      }
      for (const [id, batch] of Object.entries(processV2.perishableBatches ?? {})) {
        if (
          typeof batch.quantity !== 'number' ||
          !Number.isFinite(batch.quantity) ||
          batch.quantity < 0
        )
          issues.push(`perishable.${id}.quantity=${String(batch.quantity)}`);
      }
      for (const [id, entry] of Object.entries(processV2.byproductLedger ?? {})) {
        if (
          typeof entry.quantity !== 'number' ||
          !Number.isFinite(entry.quantity) ||
          entry.quantity < 0
        )
          issues.push(`byproduct.${id}.quantity=${String(entry.quantity)}`);
      }
    }
  }
  return { count: issues.length, samples: issues.slice(0, 20) };
}

function moneyCheck(state) {
  const world = state.world;
  const nonFinite = [];
  const balances = [
    ['moneySupply', world.moneySupply],
    ['treasury', world.treasury],
    ['bank', world.bank?.balance],
    ['bank.public', world.publicBank?.balance],
  ];
  for (const [name, value] of balances) {
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value)))
      nonFinite.push(`${name}=${String(value)}`);
  }
  for (const [id, agent] of Object.entries(world.agents ?? {})) {
    if (typeof agent.balance !== 'number' || !Number.isFinite(agent.balance))
      nonFinite.push(`agent.${id}.balance=${String(agent.balance)}`);
  }
  for (const [id, enterprise] of Object.entries(world.enterprises ?? {})) {
    if (typeof enterprise.balance !== 'number' || !Number.isFinite(enterprise.balance))
      nonFinite.push(`enterprise.${id}.balance=${String(enterprise.balance)}`);
  }
  try {
    const payload = worker.createEconomicCompositionPayload({
      projection: world,
      recordedAt: world.clock?.now ?? 0,
    });
    const composition = payload.composition;
    const keys = [
      'agents',
      'enterprises',
      'treasury',
      'bank',
      'collectives',
      'estates',
      'publicServices',
    ];
    let domesticSum = 0;
    for (const key of keys) {
      const value = composition[key] ?? 0;
      if (typeof value !== 'number' || !Number.isFinite(value))
        nonFinite.push(`composition.${key}=${String(value)}`);
      domesticSum += typeof value === 'number' && Number.isFinite(value) ? value : 0;
    }
    const moneySupply = world.moneySupply;
    const ok =
      nonFinite.length === 0 &&
      typeof moneySupply === 'number' &&
      Number.isFinite(moneySupply) &&
      domesticSum === moneySupply;
    return {
      ok,
      moneySupply,
      domesticSum,
      ...(ok ? {} : { difference: domesticSum - moneySupply }),
      composition,
      nonFinite: nonFinite.slice(0, 20),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      nonFinite: nonFinite.slice(0, 20),
    };
  }
}

function stateSummary(runtime) {
  const state = runtime.state;
  const world = state.world;
  const enterprises = Object.values(world.enterprises ?? {});
  const agreements = state.agreements ?? {};
  return {
    revision: state.revision,
    worldSequence: state.worldSequence,
    population: countOf(world.agents),
    manifestResidents: runtime.manifest.residents?.length ?? 0,
    moneySupply: world.moneySupply,
    treasury: world.treasury ?? null,
    enterprises: {
      total: enterprises.length,
      active: enterprises.filter((enterprise) => enterprise.status === 'active').length,
      insolvent: enterprises.filter((enterprise) => enterprise.status === 'insolvent').length,
    },
    messages: countOf(state.information?.messages),
    documents: countOf(state.information?.documents),
    spaces: countOf(state.information?.spaces),
    agreements: countOf(agreements.agreements),
    openAgreements: countOf(agreements.openAgreements),
    obligations: countOf(agreements.obligations),
    openObligations: countOf(agreements.openObligations),
    cases: countOf(agreements.cases),
    openCases: countOf(agreements.openCases),
    collectives: countOf(state.collectives?.collectives ?? state.collectives),
    households: countOf(state.households?.households ?? state.household?.households),
    activity: countOf(state.activity?.activities ?? state.activity),
    townStatsBulletins: countOf(state.townStats?.bulletins),
    periodStartAt: state.townStats?.periodStartAt ?? null,
  };
}

function residentStats(root) {
  const agentRoot = join(root, 'agent');
  const summed = {};
  const maxima = {};
  let count = 0;
  let compactNextCount = 0;
  if (!existsSync(agentRoot)) return { count, compactNextCount, sum: {}, avg: {}, max: {} };
  const add = (name, value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    increment(summed, name, value);
    maxima[name] = Math.max(maxima[name] ?? 0, value);
  };
  let entries;
  try {
    entries = readdirSync(agentRoot, { withFileTypes: true });
  } catch {
    return { count, compactNextCount, sum: {}, avg: {}, max: {} };
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = join(agentRoot, entry.name);
    const conversationPath = join(directory, 'conversation.json');
    if (!existsSync(conversationPath)) continue;
    let conversation;
    try {
      conversation = JSON.parse(readFileSync(conversationPath, 'utf8'));
    } catch {
      continue;
    }
    count++;
    add('conversationBytes', fileBytes(conversationPath));
    add('messages', Array.isArray(conversation.messages) ? conversation.messages.length : 0);
    add('sizeTokens', typeof conversation.sizeTokens === 'number' ? conversation.sizeTokens : 0);
    add('wakes', typeof conversation.wakes === 'number' ? conversation.wakes : 0);
    if (conversation.compactNext === true) compactNextCount++;
    const context = conversation.lastContext ?? {};
    add('lastContextChars', jsonChars(context));
    for (const field of LAST_CONTEXT_FIELDS) add(`${field}Chars`, jsonChars(context[field]));
    let systemMessageChars = 0;
    if (Array.isArray(conversation.messages)) {
      for (const message of conversation.messages) {
        if (message?.role === 'system') {
          systemMessageChars =
            typeof message.content === 'string'
              ? message.content.length
              : jsonChars(message.content);
          break;
        }
      }
    }
    add('systemMessageChars', systemMessageChars);
    const memoryPath = join(directory, 'memory.jsonl');
    if (existsSync(memoryPath)) {
      add('memoryBytes', fileBytes(memoryPath));
      let lines = 0;
      try {
        const text = readFileSync(memoryPath, 'utf8');
        if (text.length > 0) lines = text.split('\n').filter((line) => line.length > 0).length;
      } catch {
        // ignore a concurrently replaced file
      }
      add('memoryLines', lines);
    }
  }
  const avg = {};
  for (const [key, value] of Object.entries(summed)) avg[key] = count === 0 ? 0 : value / count;
  return { count, compactNextCount, sum: summed, avg, max: maxima };
}

function townDisk(root) {
  const whole = dirStats(root);
  const journalActiveBytes = fileBytes(join(root, 'journal.jsonl'));
  const segments = dirStats(join(root, 'journal-segments'));
  const snapshots = dirStats(join(root, 'journal-snapshots'));
  const agent = dirStats(join(root, 'agent'));
  const historyBytes =
    fileBytes(join(root, 'resident-history.jsonl')) +
    fileBytes(join(root, 'resident-history-index.bin'));
  const reportBytes = fileBytes(join(root, 'report.json')) + fileBytes(join(root, 'report.md'));
  return {
    rootBytes: whole.bytes,
    rootFiles: whole.files,
    journalBytes: journalActiveBytes + segments.bytes,
    journalActiveBytes,
    journalSegments: segments.files,
    journalSegmentBytes: segments.bytes,
    journalSnapshots: snapshots.files,
    journalSnapshotBytes: snapshots.bytes,
    journalIndexBytes: fileBytes(join(root, 'journal-index.bin')),
    residentHistoryBytes: historyBytes,
    agentBytes: agent.bytes,
    agentFiles: agent.files,
    reportBytes,
  };
}

function scanCommits(townState) {
  const runtime = townState.runtime;
  const revision = runtime.state.revision;
  const from = townState.lastSampledRevision + 1;
  const newCommits = Math.max(0, revision - townState.lastSampledRevision);
  if (revision >= from) {
    const families = townState.eventAcc.families;
    const types = townState.eventAcc.types;
    for (let sequence = from; sequence <= revision; sequence += 2048) {
      const count = Math.min(2048, revision - sequence + 1);
      for (const commit of runtime.journal.readCommits(sequence, count)) {
        for (const field of EVENT_FIELDS) {
          const list = commit[field];
          if (!Array.isArray(list) || list.length === 0) continue;
          increment(families, field, list.length);
          for (const item of list) {
            let type = 'unknown';
            if (item !== null && typeof item === 'object') {
              if (typeof item.type === 'string') type = item.type;
              else if (typeof item.kind === 'string') type = item.kind;
            }
            const key = field === 'worldEvents' ? type : `${field}.${type}`;
            increment(types, key);
          }
        }
      }
    }
  }
  townState.lastSampledRevision = revision;
  return newCommits;
}

function scanTraces(townState) {
  const agentRoot = join(townState.root, 'agent');
  if (!existsSync(agentRoot)) return;
  let directories;
  try {
    directories = readdirSync(agentRoot, { withFileTypes: true });
  } catch {
    return;
  }
  const seen = townState.seenTraces;
  const acc = townState.traceAcc;
  for (const directoryEntry of directories) {
    if (!directoryEntry.isDirectory()) continue;
    const directory = join(agentRoot, directoryEntry.name);
    let files;
    try {
      files = readdirSync(directory);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.startsWith('turn-') || !file.endsWith('.json')) continue;
      const full = join(directory, file);
      if (seen.has(full)) continue;
      seen.add(full);
      let trace;
      try {
        acc.traceBytes += statSync(full).size;
        trace = JSON.parse(readFileSync(full, 'utf8'));
      } catch {
        acc.filesUnreadable++;
        continue;
      }
      acc.turnFiles++;
      increment(acc.statuses, trace.status ?? 'unknown');
      increment(acc.ends, trace.end ?? 'unknown');
      const conversation = trace.conversation ?? {};
      increment(acc.opened, conversation.opened ?? 'continued');
      if (conversation.compaction) {
        acc.compactions++;
        increment(acc.compactionReasons, conversation.compaction.reason ?? 'unknown');
      }
      if (
        typeof conversation.softCompactedToolResults === 'number' &&
        conversation.softCompactedToolResults > 0
      ) {
        acc.softCompactionBatches++;
        acc.softCompactedToolResults += conversation.softCompactedToolResults;
      }
      if (typeof conversation.sizeTokens === 'number')
        acc.maxSizeTokens = Math.max(acc.maxSizeTokens, conversation.sizeTokens);
      if (typeof trace.elapsedMs === 'number') {
        acc.elapsedMsTotal += trace.elapsedMs;
        acc.elapsedMsMax = Math.max(acc.elapsedMsMax, trace.elapsedMs);
      }
      if (Array.isArray(trace.steps)) acc.stepsTotal += trace.steps.length;
      const usage = trace.usage ?? {};
      for (const field of [
        'promptTokens',
        'cachedPromptTokens',
        'completionTokens',
        'townCommands',
      ]) {
        if (typeof usage[field] === 'number') acc[field] += usage[field];
      }
      if (trace.memory?.policy) increment(acc.memoryPolicies, trace.memory.policy);
    }
  }
}

function recordOpportunityEvent(townState, event) {
  const acc = townState.opportunityAcc;
  switch (event.kind) {
    case 'started':
      acc.started++;
      townState.lifetime.started++;
      break;
    case 'finished':
      acc.finished++;
      townState.lifetime.finished++;
      increment(acc.finishedStatus, event.status ?? 'unknown');
      if (event.requeued) acc.requeued++;
      if (event.requestRejected !== undefined) {
        const key =
          typeof event.requestRejected === 'string'
            ? event.requestRejected
            : JSON.stringify(event.requestRejected);
        increment(acc.requestRejected, key);
      }
      break;
    case 'resident-isolated':
      increment(acc.isolated, event.reason ?? 'unknown');
      break;
    case 'idle':
      acc.idle++;
      break;
    case 'provider-unavailable':
      acc.providerUnavailable++;
      break;
    case 'provider-outage':
      acc.providerOutage++;
      break;
    case 'provider-rejected':
      acc.providerRejected++;
      break;
    default:
      break;
  }
}

function collectTownMetrics(townState, phase) {
  const runtime = townState.runtime;
  const newCommits = scanCommits(townState);
  scanTraces(townState);
  const events = {
    commits: newCommits,
    families: { ...townState.eventAcc.families },
    types: { ...townState.eventAcc.types },
  };
  townState.eventAcc = { families: {}, types: {} };
  const traces = { ...townState.traceAcc };
  townState.traceAcc = emptyTraceAcc();
  const opportunities = { ...townState.opportunityAcc };
  townState.opportunityAcc = emptyOppAcc();
  const inventoryViolations = collectInventoryViolations(runtime.state);
  const disk = townDisk(townState.root);
  return {
    townId: townState.townId,
    simulatedNow: runtime.state.world.clock?.now ?? 0,
    ...disk,
    state: stateSummary(runtime),
    money: moneyCheck(runtime.state),
    inventoryViolations,
    residents: residentStats(townState.root),
    events,
    traces,
    opportunities,
  };
}

function civMetrics(civContext) {
  if (civContext === undefined) return undefined;
  const ledger = civContext.ledger;
  const records = ledger.records();
  return {
    definitionId: civContext.manifest.definitionId,
    towns: Object.keys(civContext.manifest.towns).sort(),
    epochMs: civContext.manifest.epochMs,
    ledgerRecords: records.length,
    ledgerHead: ledger.head(),
    ledgerBytes: fileBytes(civContext.paths.ledger),
    manifestBytes: fileBytes(civContext.paths.manifest),
    rootBytes: dirStats(civContext.root).bytes,
  };
}

function buildSample(ctx, phase, day, townStates) {
  const towns = {};
  for (const townState of townStates)
    towns[townState.townId] = collectTownMetrics(townState, phase);
  const values = Object.values(towns);
  const sumField = (field) => values.reduce((total, item) => total + (item[field] ?? 0), 0);
  const aggregate = {
    townCount: values.length,
    rootBytes: sumField('rootBytes'),
    rootFiles: sumField('rootFiles'),
    journalBytes: sumField('journalBytes'),
    journalActiveBytes: sumField('journalActiveBytes'),
    journalSegments: sumField('journalSegments'),
    journalSegmentBytes: sumField('journalSegmentBytes'),
    journalSnapshots: sumField('journalSnapshots'),
    journalSnapshotBytes: sumField('journalSnapshotBytes'),
    residentHistoryBytes: sumField('residentHistoryBytes'),
    agentBytes: sumField('agentBytes'),
    agentFiles: sumField('agentFiles'),
    reportBytes: sumField('reportBytes'),
    revision: values.reduce((total, item) => total + (item.state.revision ?? 0), 0),
    worldSequence: values.reduce((total, item) => total + (item.state.worldSequence ?? 0), 0),
    population: values.reduce((total, item) => total + (item.state.population ?? 0), 0),
    moneySupply: values.reduce((total, item) => total + (item.state.moneySupply ?? 0), 0),
    messages: values.reduce((total, item) => total + (item.state.messages ?? 0), 0),
    documents: values.reduce((total, item) => total + (item.state.documents ?? 0), 0),
    moneyOk: values.every((item) => item.money?.ok === true),
    inventoryViolationCount: values.reduce(
      (total, item) => total + (item.inventoryViolations?.count ?? 0),
      0,
    ),
    residents: mergeResidentStats(values.map((item) => item.residents)),
    events: {
      families: mergeCounterMaps(values.map((item) => item.events?.families)),
      types: mergeCounterMaps(values.map((item) => item.events?.types)),
    },
    traces: mergeTraceAcc(values.map((item) => item.traces)),
    opportunities: mergeOppAcc(values.map((item) => item.opportunities)),
  };
  const civilization = civMetrics(ctx.civContext);
  if (civilization !== undefined) {
    aggregate.civilization = civilization;
    aggregate.civRootBytes = civilization.rootBytes;
    aggregate.ledgerBytes = civilization.ledgerBytes;
  }
  const sample = {
    schemaVersion: 'long-run-preflight-sample-v1',
    scenario: ctx.scenario,
    sampleIndex: ctx.samples.length,
    phase,
    day,
    simulatedNow: values[0]?.simulatedNow ?? 0,
    wallElapsedMs: (ctx.wallOffsetMs ?? 0) + (Date.now() - ctx.startWall),
    sampledAt: new Date().toISOString(),
    towns,
    aggregate,
  };
  return sample;
}

function appendSample(ctx, sample) {
  ctx.samples.push(sample);
  appendFileSync(ctx.dailyPath, `${JSON.stringify(sample)}\n`);
}

function compactFinalSummary(sample) {
  if (sample === undefined) return undefined;
  const towns = {};
  for (const [townId, town] of Object.entries(sample.towns)) {
    towns[townId] = {
      simulatedNow: town.simulatedNow,
      rootBytes: town.rootBytes,
      journalBytes: town.journalBytes,
      agentBytes: town.agentBytes,
      residentHistoryBytes: town.residentHistoryBytes,
      reportBytes: town.reportBytes,
      state: town.state,
      money: {
        ok: town.money?.ok,
        moneySupply: town.money?.moneySupply,
        domesticSum: town.money?.domesticSum,
      },
      inventoryViolationCount: town.inventoryViolations?.count ?? 0,
      residents: town.residents,
      traces: town.traces,
      opportunities: town.opportunities,
    };
  }
  return {
    day: sample.day,
    phase: sample.phase,
    simulatedNow: sample.simulatedNow,
    aggregate: sample.aggregate,
    towns,
  };
}

function verifyTownOffline(root, live) {
  const result = {};
  try {
    const journal = worker.verifyOpenSocietyJournal(root);
    result.journal = journal;
  } catch (error) {
    result.journalError = error instanceof Error ? error.message : String(error);
  }
  try {
    const reopened = new worker.OpenSocietyRuntime(root);
    try {
      result.reopened = {
        stateDigest: worker.digest(reopened.state),
        revision: reopened.state.revision,
        worldSequence: reopened.state.worldSequence,
        simulatedNow: reopened.state.world.clock?.now ?? 0,
      };
    } finally {
      reopened.close();
    }
  } catch (error) {
    result.reopenError = error instanceof Error ? error.message : String(error);
  }
  try {
    const bop = worker.balanceOfPaymentsOfTown(root);
    const reconciliation = bop.reconciliation ?? {};
    const unclassified = bop.unclassified ?? {};
    const monetaryAuthority = bop.monetaryAuthority ?? {};
    const totals = bop.totals ?? {};
    const eq = (left, right) =>
      typeof left === 'number' && typeof right === 'number' && left === right;
    const checks = {
      reconciled: reconciliation.reconciled === true,
      residualZero: reconciliation.residual === 0,
      unclassifiedZero: (unclassified.count ?? 0) === 0 && (unclassified.amount ?? 0) === 0,
      monetaryAuthorityNetZero:
        (monetaryAuthority.net ?? 0) === 0 && (reconciliation.monetaryAuthorityNet ?? 0) === 0,
      boundaryEqualsMoneySupplyChange: eq(
        reconciliation.boundaryNet,
        reconciliation.moneySupplyChange,
      ),
      totalsPlusAuthorityEqualsChange: eq(
        (totals.net ?? 0) + (monetaryAuthority.net ?? 0),
        reconciliation.moneySupplyChange,
      ),
    };
    result.bop = {
      ok: Object.values(checks).every(Boolean),
      checks,
      window: bop.window,
      contract: bop.contract,
      evidence: bop.evidence,
      reconciliation,
      unclassified: { count: unclassified.count ?? 0, amount: unclassified.amount ?? 0 },
      monetaryAuthority: { net: monetaryAuthority.net ?? 0 },
      totals: { net: totals.net ?? 0, credits: totals.credits ?? 0, debits: totals.debits ?? 0 },
    };
  } catch (error) {
    result.bopError = error instanceof Error ? error.message : String(error);
  }
  const journalOk =
    result.journal !== undefined &&
    result.journal.stateDigest === live.stateDigest &&
    result.journal.commits === live.revision;
  const snapshotsOk =
    result.journal !== undefined &&
    Array.isArray(result.journal.snapshots) &&
    result.journal.snapshots.every((snapshot) => snapshot.status === 'equal');
  const reopenOk =
    result.reopened !== undefined &&
    result.reopened.stateDigest === live.stateDigest &&
    result.reopened.revision === live.revision &&
    result.reopened.worldSequence === live.worldSequence;
  result.checks = {
    journalReplayMatchesLive: journalOk,
    journalSnapshotsValid: snapshotsOk,
    reopenDigestMatchesLive: reopenOk,
    bopReconciled: result.bop?.ok === true,
  };
  return result;
}

function allOpportunitiesFromSamples(samples) {
  return mergeOppAcc(samples.map((sample) => sample.aggregate?.opportunities));
}

function allTracesFromSamples(samples) {
  return mergeTraceAcc(samples.map((sample) => sample.aggregate?.traces));
}

function makeCheck(name, ok, detail) {
  return { name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) };
}

function buildCommonChecks({ samples, traces, opportunities, days, firstSample, lastSample }) {
  const checks = [];
  const nonEmpty = samples.length > 0;
  const simulatedElapsed =
    nonEmpty && firstSample !== undefined && lastSample !== undefined
      ? lastSample.simulatedNow - firstSample.simulatedNow
      : 0;
  checks.push(
    makeCheck('simulated-days-reached', simulatedElapsed >= days * DAY_MS, {
      elapsedMs: simulatedElapsed,
      expectedMs: days * DAY_MS,
    }),
  );
  checks.push(
    makeCheck(
      'money-conservation-every-sample',
      nonEmpty && samples.every((sample) => sample.aggregate?.moneyOk === true),
      {
        samples: samples.length,
        failingDays: samples
          .filter((sample) => sample.aggregate?.moneyOk !== true)
          .map((sample) => sample.day),
      },
    ),
  );
  checks.push(
    makeCheck(
      'inventory-invariants-every-sample',
      nonEmpty && samples.every((sample) => (sample.aggregate?.inventoryViolationCount ?? 0) === 0),
      {
        samples: samples.length,
        totalViolations: samples.reduce(
          (total, sample) => total + (sample.aggregate?.inventoryViolationCount ?? 0),
          0,
        ),
        firstViolations: samples
          .flatMap((sample) =>
            Object.values(sample.towns ?? {}).flatMap(
              (town) => town.inventoryViolations?.samples ?? [],
            ),
          )
          .slice(0, 20),
      },
    ),
  );
  const providerErrors = opportunities.finishedStatus?.['provider-error'] ?? 0;
  checks.push(makeCheck('no-provider-errors', providerErrors === 0, { providerErrors }));
  const requestRejections = Object.values(opportunities.requestRejected ?? {}).reduce(
    (total, value) => total + value,
    0,
  );
  checks.push(makeCheck('no-request-rejections', requestRejections === 0, { requestRejections }));
  checks.push(
    makeCheck('no-unreadable-traces', (traces.filesUnreadable ?? 0) === 0, {
      filesUnreadable: traces.filesUnreadable ?? 0,
    }),
  );
  return { checks, simulatedElapsed, nonEmpty };
}

function buildConfigSummary(scenario, seed, days) {
  const preset = PRESETS[scenario];
  return {
    scenario,
    seed,
    days,
    brain: 'heuristic-v1',
    brainSeed: 'preflight-v1',
    driver: 'agent',
    profile: scenario === 'single' ? preset.profile : undefined,
    count: scenario === 'single' ? preset.count : undefined,
    preset: scenario === 'triple' ? preset.preset : undefined,
    concurrency: preset.concurrency,
    poolConcurrency: preset.pool,
    hotCohortSize: preset.hotCohortSize,
    wakeLocality: 'mru',
    timeoutMs: preset.timeoutMs,
    promptPolicy: 'continuing-v1',
    memoryPolicy: 'resident-memory-v2',
    contextWindowTokens: 131072,
    compactTokens: preset.compactTokens,
    hardLimitTokens: preset.hardLimitTokens,
    softCompactTokens: preset.softCompactTokens,
    softCompactLowTokens: preset.softCompactLowTokens,
    tailTokens: preset.tailTokens,
    wakeLookaheadMinutes: 120,
  };
}

function createChildContext(options) {
  const scenario = options.child;
  const scenarioOut = options.childOut;
  const root = options.childRoot;
  const days = options.days;
  const seed = options.childSeed ?? PRESETS[scenario].defaultSeed;
  mkdirSync(scenarioOut, { recursive: true });
  const dailyPath = join(scenarioOut, 'daily.jsonl');
  let samples = [];
  if (options.resume === true) {
    if (!existsSync(dailyPath)) throw new Error(`resume-daily-missing:${dailyPath}`);
    samples = readFileSync(dailyPath, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
    if (samples.length === 0) throw new Error(`resume-daily-empty:${dailyPath}`);
  } else {
    writeFileSync(dailyPath, '');
  }
  const lastPriorWallMs =
    options.resume === true && samples.length > 0
      ? (samples[samples.length - 1].wallElapsedMs ?? 0)
      : 0;
  const ctx = {
    scenario,
    outDir: scenarioOut,
    root,
    days,
    seed,
    resume: options.resume === true,
    wallOffsetMs: lastPriorWallMs,
    startWall: Date.now(),
    dailyPath,
    progressPath: join(scenarioOut, 'progress.json'),
    resultPath: join(scenarioOut, 'result.json'),
    samples,
    townStates: [],
    civContext: undefined,
    phase: 'init',
    lastProgressWrite: 0,
    extraProgress: {},
    stopReason: undefined,
    lastWallProgress: Date.now(),
  };
  ctx.writeProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - ctx.lastProgressWrite < 1000) return;
    ctx.lastProgressWrite = now;
    const towns = ctx.townStates ?? [];
    let revision = 0;
    let worldSequence = 0;
    let simulatedNow = 0;
    let turnsStarted = 0;
    let turnsFinished = 0;
    let maxDay = 0;
    for (const townState of towns) {
      try {
        revision += townState.runtime.state.revision ?? 0;
        worldSequence += townState.runtime.state.worldSequence ?? 0;
        simulatedNow = Math.max(simulatedNow, townState.runtime.state.world.clock?.now ?? 0);
        turnsStarted += townState.lifetime?.started ?? 0;
        turnsFinished += townState.lifetime?.finished ?? 0;
        maxDay = Math.max(
          maxDay,
          Math.floor((townState.runtime.state.world.clock?.now ?? 0) / DAY_MS),
        );
      } catch {
        // runtime closed while reporting
      }
    }
    let epoch;
    let ledgerHead;
    if (ctx.civContext !== undefined) {
      try {
        epoch = ctx.extraProgress.epoch;
        ledgerHead = ctx.civContext.ledger.head();
      } catch {
        // ignore
      }
    }
    const progress = {
      schemaVersion: 'long-run-preflight-progress-v1',
      scenario: ctx.scenario,
      pid: process.pid,
      updatedAt: now,
      phase: ctx.phase,
      day: maxDay,
      simulatedNow,
      wallElapsedMs: now - ctx.startWall,
      revision,
      worldSequence,
      turnsStarted,
      turnsFinished,
      samples: ctx.samples.length,
      ...(ctx.stopReason === undefined ? {} : { stopReason: ctx.stopReason }),
      ...(epoch === undefined ? {} : { epoch }),
      ...(ledgerHead === undefined ? {} : { ledgerHead }),
      ...ctx.extraProgress,
    };
    try {
      const temporary = `${ctx.progressPath}.tmp`;
      writeFileSync(temporary, JSON.stringify(progress));
      renameSync(temporary, ctx.progressPath);
    } catch {
      // best-effort heartbeat
    }
  };
  ctx.writeProgress(true);
  return ctx;
}

function markExistingTracesSeen(root, seen) {
  const agentRoot = join(root, 'agent');
  if (!existsSync(agentRoot)) return;
  let residents;
  try {
    residents = readdirSync(agentRoot, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of residents) {
    if (!entry.isDirectory()) continue;
    const directory = join(agentRoot, entry.name);
    let files;
    try {
      files = readdirSync(directory);
    } catch {
      continue;
    }
    for (const file of files)
      if (file.startsWith('turn-') && file.endsWith('.json')) seen.add(join(directory, file));
  }
}

function createTownState({ townId, root, runtime, server, credentials, config, resumeLastSample }) {
  const seenTraces = new Set();
  if (resumeLastSample !== undefined) markExistingTracesSeen(root, seenTraces);
  const lastRevision = resumeLastSample?.towns?.[townId]?.state?.revision;
  return {
    townId,
    root,
    runtime,
    server,
    credentials,
    config,
    lastSampledRevision: typeof lastRevision === 'number' ? lastRevision : 0,
    eventAcc: { families: {}, types: {} },
    seenTraces,
    traceAcc: emptyTraceAcc(),
    opportunityAcc: emptyOppAcc(),
    lifetime: { started: 0, finished: 0 },
    lastDay: Math.floor((runtime.state.world.clock?.now ?? 0) / DAY_MS),
  };
}

async function closeTownState(townState) {
  if (townState.server !== undefined) {
    try {
      await townState.server.close();
    } catch {
      // ignore close errors during teardown
    }
    townState.server = undefined;
  }
  if (townState.runtime !== undefined) {
    try {
      townState.runtime.close();
    } catch {
      // ignore close errors during teardown
    }
    townState.runtime = undefined;
  }
}

function captureLive(townState) {
  const state = townState.runtime.state;
  return {
    townId: townState.townId,
    stateDigest: worker.digest(state),
    revision: state.revision,
    worldSequence: state.worldSequence,
    simulatedNow: state.world.clock?.now ?? 0,
    money: moneyCheck(state),
    inventoryViolations: collectInventoryViolations(state),
  };
}

function reportMarkdown(report, config) {
  return (
    `# Resident experiment\n\nMode: free\n\nModel: ${config.model} (driver ${config.kind})\n\nSimulation time: ${report.simulationTime}\n\nJournal commits: ${report.revision}\n\n` +
    report.turns
      .map(
        (turn) =>
          `## ${turn.actorId} / ${turn.id}\n\n${turn.status}; ${turn.calls} capability calls.\n\n${turn.summary}\n`,
      )
      .join('\n') +
    `\nDetailed authority evidence: report.json and journal.jsonl. Provider evidence: ${config.kind}/<resident>/<turn>.json. Verification mode is prompted integration testing, not evidence of spontaneous emergence.\n`
  );
}

async function runSingleChild(ctx, controller) {
  const { scenario, root, days, seed } = ctx;
  const preset = PRESETS.single;
  if (!ctx.resume) {
    ctx.phase = 'init';
    ctx.writeProgress(true);
    const init = spawnSync(
      process.execPath,
      [
        CLI,
        'init',
        '--root',
        root,
        '--profile',
        preset.profile,
        '--count',
        String(preset.count),
        '--seed',
        seed,
        '--wake-lookahead-minutes',
        '120',
      ],
      { stdio: 'inherit', env: process.env },
    );
    if (init.status !== 0)
      throw new Error(`init-failed:${String(init.status)}:${String(init.signal)}`);
  } else if (!existsSync(join(root, 'manifest.json'))) {
    throw new Error(`resume-town-missing:${root}`);
  }
  ctx.phase = 'run';
  const runtime = new worker.OpenSocietyRuntime(root);
  let server;
  let townState;
  let runOutcome;
  let live;
  let runtimeClosed = false;
  const checks = [];
  try {
    const credentials = residents.loadResidentCredentials(root, worker.residentIds(runtime.state));
    const resolved = residents.resolveResidentDriver({
      brain: 'heuristic-v1',
      brainSeed: 'preflight-v1',
    });
    const config = residents.withTownMemoryDefault(resolved, runtime.manifest);
    const wakeLocality = residents.resolveWakeLocalityConfig({
      env: process.env.AIVILIZATION_WAKE_LOCALITY,
      hotCohortSizeEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE,
      runMode: 'free',
      concurrency: preset.concurrency,
    });
    server = await residents.startResidentServer(runtime, credentials);
    const resumeLastSample = ctx.resume ? ctx.samples[ctx.samples.length - 1] : undefined;
    townState = createTownState({
      townId: 'town',
      root,
      runtime,
      server,
      credentials,
      config,
      resumeLastSample,
    });
    ctx.townStates = [townState];
    ctx.writeProgress(true);
    const initialSimulatedNow = ctx.samples[0]?.simulatedNow ?? runtime.state.world.clock.now;
    const initial = buildSample(ctx, ctx.resume ? 'resume' : 'initial', townState.lastDay, [
      townState,
    ]);
    appendSample(ctx, initial);
    ctx.writeProgress(true);
    // Resume continues toward the same absolute simulated deadline (initial sample + N days).
    const untilMs = initialSimulatedNow + days * DAY_MS;
    runOutcome = await residents.runResidentOpportunities({
      runtime,
      endpoint: server.url,
      token: (actorId) => credentials.issue(actorId),
      directory: (actorId) => residents.residentDriverDirectory(root, config.kind, actorId),
      createDriver: residents.residentDriverFactory(config),
      concurrency: preset.concurrency,
      untilMs,
      timeoutMs: preset.timeoutMs,
      failure: {
        kind: 'hand-back',
        outage: { ...residents.DEFAULT_PROVIDER_OUTAGE_POLICY },
      },
      ...(wakeLocality.mode === 'mru' ? { wakeLocality } : {}),
      signal: controller.signal,
      onEvent: (event) => {
        recordOpportunityEvent(townState, event);
        ctx.writeProgress();
      },
      onNewDay: async (day) => {
        if (config.kind === 'agent' && runtime.townDefinition.w3?.migrantLabor !== undefined) {
          const outcomes = await residents.runMigrantLightSessions({
            runtime,
            client: config.client,
            model: config.model,
            day,
            signal: controller.signal,
          });
          if (outcomes.length > 0)
            process.stdout.write(`${JSON.stringify({ migrantSessions: day, outcomes })}\n`);
        }
        townState.lastDay = day;
        const sample = buildSample(ctx, 'daily', day, [townState]);
        appendSample(ctx, sample);
        ctx.writeProgress(true);
      },
    });
    ctx.writeProgress(true);
    if (runOutcome.status !== 'until-reached') {
      if (ctx.stopReason !== undefined) throw new Error(`stopped:${ctx.stopReason}`);
      throw new Error(`unexpected-run-outcome:${runOutcome.status}`);
    }
    ctx.phase = 'report';
    ctx.writeProgress(true);
    await server.close();
    server = undefined;
    townState.server = undefined;
    const report = residents.residentReport(runtime);
    residents.writeResidentReportJson(join(root, 'report.json'), report, { mode: 0o600 });
    writeFileSync(join(root, 'report.md'), reportMarkdown(report, config), { mode: 0o600 });
    const finalSample = buildSample(ctx, 'final', townState.lastDay, [townState]);
    appendSample(ctx, finalSample);
    live = captureLive(townState);
    ctx.writeProgress(true);
    runtime.close();
    runtimeClosed = true;
    townState.runtime = undefined;
    ctx.phase = 'verify';
    ctx.writeProgress(true);
    const verification = verifyTownOffline(root, live);
    const traces = allTracesFromSamples(ctx.samples);
    const opportunities = allOpportunitiesFromSamples(ctx.samples);
    const firstSample = ctx.samples[0];
    const lastSample = ctx.samples[ctx.samples.length - 1];
    const common = buildCommonChecks({
      samples: ctx.samples,
      traces,
      opportunities,
      days,
      firstSample,
      lastSample,
    });
    checks.push(
      makeCheck('run-completed', runOutcome.status === 'until-reached', {
        status: runOutcome.status,
      }),
    );
    checks.push(...common.checks);
    checks.push(
      makeCheck(
        'journal-replay-matches-live',
        verification.checks?.journalReplayMatchesLive === true,
        {
          liveDigest: live.stateDigest,
          journalStateDigest: verification.journal?.stateDigest,
          commits: verification.journal?.commits,
          liveRevision: live.revision,
          journalError: verification.journalError,
        },
      ),
    );
    checks.push(
      makeCheck('journal-snapshots-valid', verification.checks?.journalSnapshotsValid === true, {
        snapshots: verification.journal?.snapshots,
        journalError: verification.journalError,
      }),
    );
    checks.push(
      makeCheck(
        'reopen-digest-matches-live',
        verification.checks?.reopenDigestMatchesLive === true,
        {
          liveDigest: live.stateDigest,
          reopened: verification.reopened,
          reopenError: verification.reopenError,
        },
      ),
    );
    checks.push(
      makeCheck('balance-of-payments-reconciled', verification.checks?.bopReconciled === true, {
        checks: verification.bop?.checks,
        reconciliation: verification.bop?.reconciliation,
        unclassified: verification.bop?.unclassified,
        bopError: verification.bopError,
      }),
    );
    const checksOrdered = [...checks];
    const ok = checksOrdered.every((check) => check.ok);
    return {
      schemaVersion: 'long-run-preflight-result-v1',
      scenario,
      ok,
      seed,
      days,
      root,
      ...(ctx.resume ? { resumed: true } : {}),
      startedAtWall: new Date(ctx.startWall).toISOString(),
      finishedAtWall: new Date().toISOString(),
      wallSeconds: (Date.now() - ctx.startWall) / 1000,
      totalActiveWallSeconds: ((ctx.wallOffsetMs ?? 0) + (Date.now() - ctx.startWall)) / 1000,
      config: buildConfigSummary(scenario, seed, days),
      initialSimulatedNow: firstSample?.simulatedNow ?? null,
      finalSimulatedNow: lastSample?.simulatedNow ?? null,
      samples: {
        count: ctx.samples.length,
        dailyPath: ctx.dailyPath,
        firstDay: firstSample?.day,
        lastDay: lastSample?.day,
        lastPhase: lastSample?.phase,
      },
      checks: checksOrdered,
      verification,
      live: {
        stateDigest: live.stateDigest,
        revision: live.revision,
        worldSequence: live.worldSequence,
        simulatedNow: live.simulatedNow,
      },
      final: compactFinalSummary(lastSample),
      runOutcome: {
        status: runOutcome.status,
        started: runOutcome.started,
        acted: runOutcome.acted,
      },
    };
  } finally {
    if (server !== undefined) {
      try {
        await server.close();
      } catch {
        // ignore
      }
    }
    if (townState?.runtime !== undefined) {
      try {
        townState.runtime.close();
      } catch {
        // ignore
      }
    } else if (!runtimeClosed) {
      try {
        runtime.close();
      } catch {
        // ignore
      }
    }
  }
}

async function runTripleChild(ctx, controller) {
  const { scenario, root, days, seed } = ctx;
  const preset = PRESETS.triple;
  if (!ctx.resume) {
    ctx.phase = 'init';
    ctx.writeProgress(true);
    const init = spawnSync(
      process.execPath,
      [
        CLI,
        'civ',
        'init',
        '--root',
        root,
        '--preset',
        preset.preset,
        '--seed',
        seed,
        '--wake-lookahead-minutes',
        '120',
      ],
      { stdio: 'inherit', env: process.env },
    );
    if (init.status !== 0)
      throw new Error(`civ-init-failed:${String(init.status)}:${String(init.signal)}`);
  } else if (!existsSync(join(root, 'civilization.json'))) {
    throw new Error(`resume-civ-missing:${root}`);
  }
  ctx.phase = 'run';
  const civ = worker.readCivilizationManifest(root);
  const paths = worker.civilizationPaths(root);
  const ledger = worker.openCivLedger({
    genesisHash: worker.civLedgerGenesisHash(civ.definitionDigest),
    path: paths.ledger,
  });
  ctx.civContext = { root, manifest: civ, paths, ledger };
  const townIds = Object.keys(civ.towns).sort();
  const resolved = residents.resolveResidentDriver({
    brain: 'heuristic-v1',
    brainSeed: 'preflight-v1',
  });
  const wakeLocality = residents.resolveWakeLocalityConfig({
    env: process.env.AIVILIZATION_WAKE_LOCALITY,
    hotCohortSizeEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE,
    runMode: 'free',
    concurrency: preset.concurrency,
  });
  const townStates = [];
  const handles = [];
  try {
    for (const townId of townIds) {
      const townRoot = join(root, civ.towns[townId] ?? `towns/${townId}`);
      const runtime = new worker.OpenSocietyRuntime(townRoot);
      let server;
      try {
        const credentials = residents.loadResidentCredentials(
          townRoot,
          worker.residentIds(runtime.state),
        );
        const config = residents.withTownMemoryDefault(resolved, runtime.manifest);
        server = await residents.startResidentServer(runtime, credentials);
        const townState = createTownState({
          townId,
          root: townRoot,
          runtime,
          server,
          credentials,
          config,
          resumeLastSample: ctx.resume ? ctx.samples[ctx.samples.length - 1] : undefined,
        });
        townState.scheduler =
          wakeLocality.mode === 'mru'
            ? new residents.WakeLocalityScheduler(wakeLocality)
            : undefined;
        const onReceived = (envelope) => {
          try {
            const journey = residents.journeyOfEnvelope(envelope);
            if (journey === undefined) return;
            const [commit] = runtime.journal.readCommits(runtime.state.revision, 1);
            const arrived = (commit?.worldEvents ?? []).some(
              (event) => event.type === 'ResidentArrivedFromTown',
            );
            if (!arrived) return;
            process.stdout.write(
              `${JSON.stringify(
                residents.migrationHandoff({
                  journey,
                  fromRoot: join(root, civ.towns[journey.fromTown] ?? `towns/${journey.fromTown}`),
                  toRoot: townRoot,
                }),
              )}\n`,
            );
          } catch (error) {
            process.stderr.write(`migration-handoff-failed:${String(error)}\n`);
          }
        };
        const drive = async (town, untilMs) => {
          const outcome = await residents.runResidentOpportunities({
            runtime: town,
            endpoint: server.url,
            token: (actorId) => credentials.issue(actorId),
            directory: (actorId) =>
              residents.residentDriverDirectory(townRoot, config.kind, actorId),
            createDriver: residents.residentDriverFactory(config),
            concurrency: preset.concurrency,
            untilMs,
            timeoutMs: preset.timeoutMs,
            failure: {
              kind: 'hand-back',
              outage: { ...residents.DEFAULT_PROVIDER_OUTAGE_POLICY },
            },
            ...(townState.scheduler === undefined
              ? {}
              : { wakeLocalityScheduler: townState.scheduler }),
            signal: controller.signal,
            onEvent: (event) => {
              recordOpportunityEvent(townState, event);
              ctx.writeProgress();
            },
          });
          if (outcome.status !== 'until-reached' && outcome.status !== 'idle')
            throw new Error(`civ:town-run-${outcome.status}:${townId}`);
        };
        handles.push(worker.openSocietyTownHandle({ townId, runtime, drive, onReceived }));
        townStates.push(townState);
      } catch (error) {
        if (server !== undefined) {
          try {
            await server.close();
          } catch {
            // ignore
          }
        }
        try {
          runtime.close();
        } catch {
          // ignore
        }
        throw error;
      }
    }
    ctx.townStates = townStates;
    ctx.writeProgress(true);
    const initialSimulatedNow = ctx.samples[0]?.simulatedNow ?? civ.foundedAt;
    const initialSample = buildSample(
      ctx,
      ctx.resume ? 'resume' : 'initial',
      townStates[0].lastDay,
      townStates,
    );
    appendSample(ctx, initialSample);
    let lastSampledDay = ctx.resume
      ? Math.max(ctx.samples[ctx.samples.length - 2]?.day ?? 0, townStates[0].lastDay)
      : townStates[0].lastDay;
    ctx.writeProgress(true);
    let state = worker.recoverCivCoordinator(ledger.records(), townIds);
    const initialEpoch = state.epoch;
    const clock = { startsAt: civ.foundedAt, epochMs: civ.epochMs };
    // Resume continues toward the same absolute simulated deadline (first sample + N days).
    const until = initialSimulatedNow + Math.round(days * DAY_MS);
    const targetEpoch = Math.floor((until - civ.foundedAt) / civ.epochMs);
    while (clock.startsAt + (state.epoch + 1) * clock.epochMs <= until) {
      if (controller.signal.aborted) break;
      const step = await worker.runCivEpoch({ clock, towns: handles, ledger, state });
      state = step.state;
      ctx.extraProgress = { epoch: state.epoch };
      const simulatedNow = Math.max(
        ...townStates.map((townState) => townState.runtime.state.world.clock?.now ?? 0),
      );
      const day = Math.floor(simulatedNow / DAY_MS);
      process.stdout.write(
        `${JSON.stringify({
          scenario: 'triple',
          epoch: state.epoch,
          targetEpoch,
          simulatedNow,
          day,
          head: ledger.head(),
          wallElapsedMs: Date.now() - ctx.startWall,
        })}\n`,
      );
      if (day > lastSampledDay) {
        for (const townState of townStates) townState.lastDay = day;
        const sample = buildSample(ctx, 'daily', day, townStates);
        appendSample(ctx, sample);
        lastSampledDay = day;
        ctx.writeProgress(true);
      } else {
        ctx.writeProgress();
      }
    }
    if (controller.signal.aborted) throw new Error(`stopped:${ctx.stopReason ?? 'aborted'}`);
    if (state.epoch < targetEpoch) throw new Error(`epoch-short:${state.epoch}:${targetEpoch}`);
    for (const townState of townStates) townState.lastDay = lastSampledDay;
    const finalSample = buildSample(ctx, 'final', lastSampledDay, townStates);
    appendSample(ctx, finalSample);
    const lives = {};
    for (const townState of townStates) lives[townState.townId] = captureLive(townState);
    ctx.writeProgress(true);
    for (const townState of townStates) await closeTownState(townState);
    townStates.length = 0;
    ctx.phase = 'verify';
    ctx.writeProgress(true);
    let freshLedger;
    let ledgerError;
    try {
      freshLedger = worker.openCivLedger({
        genesisHash: worker.civLedgerGenesisHash(civ.definitionDigest),
        path: paths.ledger,
      });
    } catch (error) {
      ledgerError = error instanceof Error ? error.message : String(error);
    }
    const freshRecords = freshLedger?.records() ?? [];
    const ledgerHeadBefore = ledger.head();
    const ledgerHeadFresh = freshLedger?.head();
    const ledgerOk =
      freshLedger !== undefined &&
      ledgerHeadFresh === ledgerHeadBefore &&
      freshRecords.length === ledger.records().length;
    const townOutboxes = {};
    for (const townId of townIds) {
      if (existsSync(paths.town(townId)))
        townOutboxes[townId] = worker.townOutboxFromJournal(paths.town(townId));
    }
    let failures = [];
    let civHistoryError;
    try {
      failures = worker.civHistoryFailures({
        epochMs: civ.epochMs,
        records: freshLedger?.records() ?? ledger.records(),
        townOutboxes,
      });
    } catch (error) {
      civHistoryError = error instanceof Error ? error.message : String(error);
    }
    const townVerification = {};
    for (const townId of townIds) {
      const townRoot = paths.town(townId);
      const live = lives[townId];
      const verification = verifyTownOffline(townRoot, live);
      townVerification[townId] = { live, ...verification };
    }
    const traces = allTracesFromSamples(ctx.samples);
    const opportunities = allOpportunitiesFromSamples(ctx.samples);
    const firstSample = ctx.samples[0];
    const lastSample = ctx.samples[ctx.samples.length - 1];
    const common = buildCommonChecks({
      samples: ctx.samples,
      traces,
      opportunities,
      days,
      firstSample,
      lastSample,
    });
    const checks = [];
    checks.push(
      makeCheck('run-completed', state.epoch >= targetEpoch, {
        epoch: state.epoch,
        initialEpoch,
        targetEpoch,
      }),
    );
    checks.push(...common.checks);
    checks.push(
      makeCheck(
        'journal-replay-matches-live',
        townIds.every(
          (townId) => townVerification[townId].checks?.journalReplayMatchesLive === true,
        ),
        Object.fromEntries(
          townIds.map((townId) => [
            townId,
            {
              ok: townVerification[townId].checks?.journalReplayMatchesLive === true,
              journalError: townVerification[townId].journalError,
              commits: townVerification[townId].journal?.commits,
            },
          ]),
        ),
      ),
    );
    checks.push(
      makeCheck(
        'journal-snapshots-valid',
        townIds.every((townId) => townVerification[townId].checks?.journalSnapshotsValid === true),
        Object.fromEntries(
          townIds.map((townId) => [townId, townVerification[townId].journal?.snapshots]),
        ),
      ),
    );
    checks.push(
      makeCheck(
        'reopen-digest-matches-live',
        townIds.every(
          (townId) => townVerification[townId].checks?.reopenDigestMatchesLive === true,
        ),
        Object.fromEntries(
          townIds.map((townId) => [
            townId,
            {
              ok: townVerification[townId].checks?.reopenDigestMatchesLive === true,
              reopenError: townVerification[townId].reopenError,
            },
          ]),
        ),
      ),
    );
    checks.push(
      makeCheck(
        'balance-of-payments-reconciled',
        townIds.every((townId) => townVerification[townId].checks?.bopReconciled === true),
        Object.fromEntries(
          townIds.map((townId) => [
            townId,
            {
              checks: townVerification[townId].bop?.checks,
              reconciliation: townVerification[townId].bop?.reconciliation,
              unclassified: townVerification[townId].bop?.unclassified,
              bopError: townVerification[townId].bopError,
            },
          ]),
        ),
      ),
    );
    checks.push(
      makeCheck('civilization-ledger-chain', ledgerOk, {
        recordsBefore: ledger.records().length,
        recordsFresh: freshRecords.length,
        headBefore: ledgerHeadBefore,
        headFresh: ledgerHeadFresh,
        error: ledgerError,
      }),
    );
    checks.push(
      makeCheck('civilization-history-failures-zero', failures.length === 0, {
        failureCount: failures.length,
        failures: failures.slice(0, 20),
        error: civHistoryError,
      }),
    );
    const ok = checks.every((check) => check.ok);
    return {
      schemaVersion: 'long-run-preflight-result-v1',
      scenario,
      ok,
      seed,
      days,
      root,
      ...(ctx.resume ? { resumed: true } : {}),
      startedAtWall: new Date(ctx.startWall).toISOString(),
      finishedAtWall: new Date().toISOString(),
      wallSeconds: (Date.now() - ctx.startWall) / 1000,
      totalActiveWallSeconds: ((ctx.wallOffsetMs ?? 0) + (Date.now() - ctx.startWall)) / 1000,
      config: buildConfigSummary(scenario, seed, days),
      initialSimulatedNow: firstSample?.simulatedNow ?? null,
      finalSimulatedNow: lastSample?.simulatedNow ?? null,
      samples: {
        count: ctx.samples.length,
        dailyPath: ctx.dailyPath,
        firstDay: firstSample?.day,
        lastDay: lastSample?.day,
        lastPhase: lastSample?.phase,
      },
      checks,
      civilization: {
        definitionId: civ.definitionId,
        towns: townIds,
        epochMs: civ.epochMs,
        foundedAt: civ.foundedAt,
        initialEpoch,
        finalEpoch: state.epoch,
        targetEpoch,
        ledgerRecords: freshLedger?.records().length ?? ledger.records().length,
        ledgerHead: ledgerHeadFresh ?? ledgerHeadBefore,
      },
      verification: {
        civilizationLedger: {
          ok: ledgerOk,
          recordsBefore: ledger.records().length,
          recordsFresh: freshRecords.length,
          headBefore: ledgerHeadBefore,
          headFresh: ledgerHeadFresh,
          error: ledgerError,
        },
        civHistoryFailures: failures,
        towns: townVerification,
      },
      final: compactFinalSummary(lastSample),
    };
  } finally {
    for (const townState of townStates) await closeTownState(townState);
  }
}

async function mainChild(options) {
  const ctx = createChildContext(options);
  const controller = new AbortController();
  const stop = () => {
    if (ctx.stopReason === undefined) ctx.stopReason = 'SIGINT/SIGTERM';
    controller.abort('preflight-stopped');
    ctx.writeProgress(true);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const timer = setInterval(() => {
    ctx.extraProgress = { ...ctx.extraProgress, timerTick: Date.now() };
    ctx.writeProgress();
  }, 2000);
  timer.unref?.();
  let result;
  try {
    result =
      ctx.scenario === 'single'
        ? await runSingleChild(ctx, controller)
        : await runTripleChild(ctx, controller);
  } catch (error) {
    result = {
      schemaVersion: 'long-run-preflight-result-v1',
      scenario: ctx.scenario,
      ok: false,
      seed: ctx.seed,
      days: ctx.days,
      root: ctx.root,
      startedAtWall: new Date(ctx.startWall).toISOString(),
      finishedAtWall: new Date().toISOString(),
      wallSeconds: (Date.now() - ctx.startWall) / 1000,
      config: buildConfigSummary(ctx.scenario, ctx.seed, ctx.days),
      samples: {
        count: ctx.samples.length,
        dailyPath: ctx.dailyPath,
        firstDay: ctx.samples[0]?.day,
        lastDay: ctx.samples[ctx.samples.length - 1]?.day,
      },
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      stopReason: ctx.stopReason,
      checks: [],
      final: compactFinalSummary(ctx.samples[ctx.samples.length - 1]),
    };
  } finally {
    clearInterval(timer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
  ctx.phase = result.ok ? 'done' : 'failed';
  ctx.writeProgress(true);
  writeFileSync(ctx.resultPath, JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
  return result;
}

function buildChildEnv(scenario) {
  const preset = PRESETS[scenario];
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('AIVILIZATION_LLM_') ||
      key.startsWith('AIVILIZATION_RESIDENT_') ||
      key.startsWith('AIVILIZATION_WAKE_LOCALITY') ||
      key === 'AIVILIZATION_TOWN_REFERENCE' ||
      key === 'HTTP_PROXY' ||
      key === 'HTTPS_PROXY' ||
      key === 'ALL_PROXY' ||
      key === 'http_proxy' ||
      key === 'https_proxy' ||
      key === 'all_proxy' ||
      key === 'NO_PROXY' ||
      key === 'no_proxy'
    )
      delete env[key];
  }
  env.AIVILIZATION_LLM_MAX_CONCURRENCY = String(preset.pool);
  env.AIVILIZATION_RESIDENT_PROMPT_POLICY = 'continuing-v1';
  env.AIVILIZATION_RESIDENT_MEMORY = 'resident-memory-v2';
  env.AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS = '131072';
  env.AIVILIZATION_RESIDENT_COMPACT_TOKENS = String(preset.compactTokens);
  env.AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS = String(preset.hardLimitTokens);
  env.AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS = String(preset.softCompactTokens);
  env.AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS = String(preset.softCompactLowTokens);
  env.AIVILIZATION_RESIDENT_TAIL_TOKENS = String(preset.tailTokens);
  env.AIVILIZATION_WAKE_LOCALITY = 'mru';
  env.AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE = String(preset.hotCohortSize);
  const maxOldSpace = '--max-old-space-size=12288';
  env.NODE_OPTIONS = env.NODE_OPTIONS?.includes('--max-old-space-size')
    ? env.NODE_OPTIONS
    : `${env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ` : ''}${maxOldSpace}`;
  return env;
}

function readJsonIfExists(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function tailOfFile(path, maxChars = 4000) {
  try {
    const text = readFileSync(path, 'utf8');
    return text.length <= maxChars ? text : text.slice(-maxChars);
  } catch {
    return '';
  }
}

async function runScenarioParent(scenario, options) {
  const preset = PRESETS[scenario];
  const scenarioOut = join(options.outDir, scenario);
  mkdirSync(options.outDir, { recursive: true });
  const dataRoot = join(scenarioOut, scenario === 'single' ? 'town' : 'civ');
  const resultPath = join(scenarioOut, 'result.json');
  const progressPath = join(scenarioOut, 'progress.json');
  const logPath = join(scenarioOut, 'child.log');
  if (options.resume) {
    if (!existsSync(dataRoot) || !existsSync(join(scenarioOut, 'daily.jsonl'))) {
      const result = {
        schemaVersion: 'long-run-preflight-result-v1',
        scenario,
        ok: false,
        seed: scenario === 'single' ? options.seedSingle : options.seedTriple,
        days: options.days,
        root: dataRoot,
        error: 'resume-data-missing',
        checks: [],
      };
      writeFileSync(resultPath, JSON.stringify(result, null, 2));
      process.stdout.write(`[${scenario}] cannot resume: missing ${dataRoot} or daily.jsonl\n`);
      return result;
    }
    if (existsSync(resultPath)) copyFileSync(resultPath, join(scenarioOut, 'result.prev.json'));
    if (existsSync(progressPath))
      copyFileSync(progressPath, join(scenarioOut, 'progress.prev.json'));
  } else {
    rmSync(scenarioOut, { recursive: true, force: true });
    mkdirSync(scenarioOut, { recursive: true });
  }
  const seed = scenario === 'single' ? options.seedSingle : options.seedTriple;
  const available = readAvailableMiB();
  if (available !== null && available < MIN_AVAILABLE_MIB) {
    const result = {
      schemaVersion: 'long-run-preflight-result-v1',
      scenario,
      ok: false,
      seed,
      days: options.days,
      root: dataRoot,
      error: 'not-enough-memory-before-start',
      availableMiB: available,
      requiredMiB: MIN_AVAILABLE_MIB,
      checks: [],
    };
    writeFileSync(resultPath, JSON.stringify(result, null, 2));
    process.stdout.write(
      `[${scenario}] skipped: only ${available} MiB available (need >= ${MIN_AVAILABLE_MIB} MiB)\n`,
    );
    return result;
  }
  let freeDiskBytes;
  try {
    const stats = statfsSync(options.outDir);
    freeDiskBytes = stats.bavail * stats.bsize;
  } catch {
    freeDiskBytes = null;
  }
  const env = buildChildEnv(scenario);
  const logFd = openSync(logPath, 'a');
  const startedWall = Date.now();
  const child = spawn(
    process.execPath,
    [
      SELF,
      '--child',
      scenario,
      '--root',
      dataRoot,
      '--out',
      scenarioOut,
      '--days',
      String(options.days),
      '--seed',
      seed,
      ...(options.resume ? ['--resume'] : []),
    ],
    { env, stdio: ['ignore', logFd, logFd] },
  );
  closeSync(logFd);
  let exitInfo = null;
  child.on('exit', (code, signal) => {
    exitInfo = { code, signal };
  });
  child.on('error', (error) => {
    exitInfo = { code: null, signal: null, error: error.message };
  });
  let peakRssMb = 0;
  let minAvailableMb = available;
  let abortReason;
  let lastProgress;
  let lastSignature = '';
  let lastChangeAt = Date.now();
  let noProgressSince = Date.now();
  let lastReportAt = Date.now();
  const maxWallMs = (options.maxWallSeconds ?? (scenario === 'single' ? 7200 : 14400)) * 1000;
  const killChild = async (reason) => {
    if (abortReason !== undefined) return;
    abortReason = reason;
    process.stdout.write(`[${scenario}] aborting child: ${reason}\n`);
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
    const graceUntil = Date.now() + 5000;
    while (exitInfo === null && Date.now() < graceUntil) await sleep(200);
    if (exitInfo === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      const forceUntil = Date.now() + 3000;
      while (exitInfo === null && Date.now() < forceUntil) await sleep(100);
    }
  };
  while (exitInfo === null) {
    await sleep(1000);
    if (exitInfo !== null) break;
    const now = Date.now();
    const rss = readRssMiB(child.pid);
    if (rss !== null) peakRssMb = Math.max(peakRssMb, rss);
    if (now - lastReportAt >= 30000) {
      lastReportAt = now;
      const avail = readAvailableMiB();
      if (avail !== null)
        minAvailableMb = minAvailableMb === null ? avail : Math.min(minAvailableMb, avail);
      const progress = lastProgress;
      process.stdout.write(
        `[${scenario}] ${((now - startedWall) / 1000).toFixed(0)}s phase=${progress?.phase ?? 'starting'} day=${progress?.day ?? '?'} rev=${progress?.revision ?? 0} turns=${progress?.turnsFinished ?? 0}/${progress?.turnsStarted ?? 0} rss=${peakRssMb}MiB avail=${avail ?? '?'}MiB\n`,
      );
    }
    const progress = readJsonIfExists(progressPath);
    if (progress !== undefined) {
      lastProgress = progress;
      const signature = [
        progress.phase,
        progress.epoch ?? '',
        progress.day ?? '',
        progress.revision ?? '',
        progress.worldSequence ?? '',
        progress.simulatedNow ?? '',
        progress.turnsStarted ?? '',
        progress.turnsFinished ?? '',
      ].join('|');
      if (signature !== lastSignature) {
        lastSignature = signature;
        lastChangeAt = now;
      }
      const updatedAt =
        typeof progress.updatedAt === 'number' ? progress.updatedAt : noProgressSince;
      if (
        (progress.phase === 'init' || progress.phase === 'run') &&
        now - updatedAt > options.stallSeconds * 1000
      ) {
        await killChild(`heartbeat-stale-${Math.round((now - updatedAt) / 1000)}s`);
        break;
      }
      if (progress.phase === 'run' && now - lastChangeAt > options.workStallSeconds * 1000) {
        await killChild(`work-stall-${Math.round((now - lastChangeAt) / 1000)}s`);
        break;
      }
    } else if (now - noProgressSince > options.stallSeconds * 1000) {
      await killChild('no-progress-file');
      break;
    }
    if (rss !== null && rss > options.rssAbortMb) {
      await killChild(`rss-abort-${rss}MiB>${options.rssAbortMb}MiB`);
      break;
    }
    if (now - startedWall > maxWallMs) {
      await killChild(`timeout-${Math.round((now - startedWall) / 1000)}s`);
      break;
    }
    const avail = readAvailableMiB();
    if (avail !== null) {
      minAvailableMb = minAvailableMb === null ? avail : Math.min(minAvailableMb, avail);
      if (avail < 512) {
        await killChild(`host-memory-low-${avail}MiB`);
        break;
      }
    }
  }
  if (exitInfo === null) {
    const waitedUntil = Date.now() + 3000;
    while (exitInfo === null && Date.now() < waitedUntil) await sleep(100);
  }
  const result = readJsonIfExists(resultPath) ?? {
    schemaVersion: 'long-run-preflight-result-v1',
    scenario,
    ok: false,
    seed,
    days: options.days,
    root: dataRoot,
    error: 'child-no-result',
    checks: [],
  };
  result.parent = {
    exitCode: exitInfo?.code ?? null,
    signal: exitInfo?.signal ?? null,
    spawnError: exitInfo?.error,
    wallSeconds: (Date.now() - startedWall) / 1000,
    peakRssMb,
    minAvailableMiB: minAvailableMb,
    freeDiskBytesAtStart: freeDiskBytes,
    abortReason: abortReason ?? null,
    logPath,
    resultPath,
    dailyPath: join(scenarioOut, 'daily.jsonl'),
    dataRoot,
    resumed: options.resume,
  };
  if (abortReason !== undefined) {
    result.ok = false;
    result.parentFailure = abortReason;
  }
  if (
    exitInfo?.code !== 0 &&
    result.ok === false &&
    result.error === undefined &&
    abortReason === undefined
  ) {
    result.error = `child-exit-${String(exitInfo?.code)}:${String(exitInfo?.signal)}`;
  }
  const succeeded = result.ok === true && exitInfo?.code === 0 && abortReason === undefined;
  if (succeeded && !options.keepData) {
    rmSync(dataRoot, { recursive: true, force: true });
    result.parent.dataRemoved = true;
    result.parent.keptData = false;
  } else {
    result.parent.dataRemoved = false;
    result.parent.keptData = existsSync(dataRoot);
  }
  if (!succeeded) {
    result.parent.logTail = tailOfFile(logPath);
  }
  writeFileSync(resultPath, JSON.stringify(result, null, 2));
  const lastSample = result.final;
  const checksPassed = result.checks.filter((check) => check.ok).length;
  process.stdout.write(
    `[${scenario}] ${succeeded ? 'PASS' : 'FAIL'} wall=${result.parent.wallSeconds.toFixed(1)}s peakRss=${peakRssMb}MiB checks=${checksPassed}/${result.checks.length}` +
      (lastSample?.aggregate === undefined
        ? ''
        : ` disk=${fmtBytes(lastSample.aggregate.civRootBytes ?? lastSample.aggregate.rootBytes)} journal=${fmtBytes(lastSample.aggregate.journalBytes)} agent=${fmtBytes(lastSample.aggregate.agentBytes)} day=${lastSample.day}`) +
      `\n`,
  );
  if (!succeeded) {
    if (result.error !== undefined)
      process.stdout.write(`[${scenario}] error: ${String(result.error).split('\n')[0]}\n`);
    const failedChecks = result.checks.filter((check) => !check.ok).map((check) => check.name);
    if (failedChecks.length > 0)
      process.stdout.write(`[${scenario}] failed checks: ${failedChecks.join(', ')}\n`);
    process.stdout.write(`[${scenario}] log: ${logPath}\n`);
  }
  return result;
}

function compactParentSummary(result) {
  return {
    scenario: result.scenario,
    ok: result.ok === true,
    wallSeconds: result.parent?.wallSeconds ?? result.wallSeconds,
    peakRssMb: result.parent?.peakRssMb,
    minAvailableMiB: result.parent?.minAvailableMiB,
    checks: (result.checks ?? []).map((check) => ({
      name: check.name,
      ok: check.ok,
      ...(check.ok ? {} : { detail: check.detail }),
    })),
    error: result.error,
    parentFailure: result.parentFailure,
    abortReason: result.parent?.abortReason,
    resultPath: result.parent?.resultPath,
    dailyPath: result.parent?.dailyPath,
    logPath: result.parent?.logPath,
    final: result.final?.aggregate,
    samples: result.samples,
    config: result.config,
  };
}

async function parentMain(options) {
  const scenarios = options.scenario === 'all' ? ['single', 'triple'] : [options.scenario];
  const startedAt = Date.now();
  const results = {};
  for (const scenario of scenarios) {
    const available = readAvailableMiB();
    process.stdout.write(
      `[${scenario}] start days=${options.days} out=${join(options.outDir, scenario)} available=${available ?? '?'}MiB\n`,
    );
    results[scenario] = await runScenarioParent(scenario, options);
  }
  const summary = {
    schemaVersion: 'long-run-preflight-summary-v1',
    generatedAt: new Date().toISOString(),
    wallSeconds: (Date.now() - startedAt) / 1000,
    options: {
      scenario: options.scenario,
      days: options.days,
      outDir: options.outDir,
      keepData: options.keepData,
      resume: options.resume,
      rssAbortMb: options.rssAbortMb,
      maxWallSeconds: options.maxWallSeconds,
      stallSeconds: options.stallSeconds,
      workStallSeconds: options.workStallSeconds,
      seedSingle: options.seedSingle,
      seedTriple: options.seedTriple,
    },
    scenarios: Object.fromEntries(
      Object.entries(results).map(([scenario, result]) => [scenario, compactParentSummary(result)]),
    ),
  };
  writeFileSync(join(options.outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  process.stdout.write(
    `Summary: ${join(options.outDir, 'summary.json')}\n${JSON.stringify(
      Object.fromEntries(
        Object.entries(results).map(([scenario, result]) => [
          scenario,
          {
            ok: result.ok,
            wallSeconds: Math.round(result.parent?.wallSeconds ?? 0),
            peakRssMb: result.parent?.peakRssMb,
            failed: (result.checks ?? []).filter((check) => !check.ok).map((check) => check.name),
          },
        ]),
      ),
      null,
      2,
    )}\n`,
  );
  if (Object.values(results).some((result) => result.ok !== true)) process.exitCode = 1;
}

const options = parseArgs(process.argv.slice(2));
if (options.child !== undefined) {
  if (options.childRoot === undefined || options.childOut === undefined)
    throw new Error('child mode needs --root and --out');
  await mainChild(options);
} else {
  await parentMain(options);
}
