#!/usr/bin/env node
/**
 * `brain-call-mix-v2` — read-only structural statistics of resident model calls in one town.
 *
 * v2 keeps every v1 field, its definitions and its numbers unchanged, and adds the stage 2
 * (`RFC §3/§5`) human-life and society block: face-to-face talk versus remote direct messages,
 * clinic charges/revenue, illness/recovery events, attested reviews by fact kind, follow edges,
 * household registrations/settlements/succession, and the classification of the stage 2 tools
 * (`nearby.*`, `follow.*`, `reviews.*`, `household.*`, `cityApps.*`). A town that never enabled a
 * stage 2 mechanism reports `0` rather than guessing: the block is read from committed journal
 * events and commits only, never from a live projection or a rebuilt runtime.
 *
 * This script never opens `OpenSocietyRuntime`, never takes the writer lock and never imports
 * `dist`. It reads the on-disk journal, manifest and provider traces as bytes. The town directory
 * is treated as evidence: nothing under it is written, moved or repaired.
 *
 * Inputs (all optional except the directory and manifest):
 * - `journal-segments/*.jsonl` and `journal.jsonl`: every record is deduplicated by `sequence`,
 *   its `hash` is recomputed from the record body (stable JSON, SHA-256) and the
 *   `previousHash -> hash` chain is checked. A gap, a duplicate with a different hash or a
 *   broken link exits non-zero.
 * - `manifest.json`: provenance/version registry, run profile, day length and observed span.
 * - `agent/<id>/turn-*.json`: native driver traces (`usage.completions`, assistant `toolCalls`,
 *   tool result messages with `capability`, `ok`, `arguments`, `output`).
 * - `opencode/<id>/<turn>.json`: OpenCode driver traces (`events` with `tool_use` / `step_finish`).
 *
 * The classification is heuristic. The report header says so and points at
 * `PAPER_ALIGNMENT_MATRIX` for the evidence grade. Use it to compare runs, not to prove that a
 * call was a decision in the language-model sense.
 *
 * Usage:
 *   node scripts/brain-call-mix.mjs <town-dir> [--markdown] [--json] [--out <path>]
 *
 *   default          Markdown to stdout
 *   --markdown       Markdown to stdout
 *   --json           JSON to stdout
 *   --json --markdown
 *                    one JSON envelope `{ analysis, markdown }` to stdout
 *   --out <path>     write the selected text to <path> as well as stdout
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BRAIN_CALL_MIX_RULE_VERSION = 'brain-call-mix-v2';
export const BRAIN_CALL_MIX_SCHEMA_VERSION = 'brain-call-mix-v2';
/** The frozen stage 1 report shape v2 extends; every v1 field keeps its v1 meaning. */
export const BRAIN_CALL_MIX_STAGE1_SCHEMA_VERSION = 'brain-call-mix-v1';
/** Roadmap observation line for face-to-face speech (`RFC §5`: ≥ 20%), not a pass/fail test. */
export const STAGE2_IN_PERSON_OBSERVATION_THRESHOLD = 0.2;

/**
 * Request labels, highest first. A model request is labelled by the highest call class it made.
 * All `errand-*` labels are one tier for the strict share; the order below only decides the single
 * label shown in the class table when a request mixes errand kinds.
 */
export const REQUEST_CLASS_PRIORITY = [
  'decision',
  'delegate',
  'errand-move',
  'errand-fetch',
  'errand-revision',
  'errand-routine',
  'lookup',
  'notes',
  'wait',
  'none',
];

const ERRAND_CLASSES = new Set([
  'errand-move',
  'errand-fetch',
  'errand-revision',
  'errand-routine',
]);

const WAKE_REASON_PREFIX = (reason) => {
  if (typeof reason !== 'string' || reason.trim() === '') return 'unknown';
  return reason.split(':')[0].trim() || 'unknown';
};

// ---------------------------------------------------------------------------------------------
// Call classification (versioned by BRAIN_CALL_MIX_RULE_VERSION)
// ---------------------------------------------------------------------------------------------

/** A write that picks a value, an object, a counterparty or a public position. */
const DECISION_CAPABILITIES = new Set([
  'messages.send',
  'world.trade',
  'world.give',
  'world.apply_job',
  'world.apply_exam',
  'offers.publish',
  'orders.create',
  'orders.pay',
  'orders.confirm',
  'orders.accept',
  'orders.review',
  'orders.reply',
  'files.create',
  'files.update',
  'files.delete',
  'records.append',
  'registers.create',
  'spaces.create',
  'production.create',
  'production.cancel',
  'stocks.create',
  'parcels.send',
  'governance.elect',
  'governance.vote',
  'governance.act',
  'governance.stand',
  'governance.close',
  'governance.execute',
  'governance.propose',
  'governance.withdraw_candidacy',
]);

/** Reads that only observe state. `notes` and `wait` win over this set when both match. */
const LOOKUP_CAPABILITIES = new Set([
  'world.observe',
  'files.read',
  'files.index',
  'files.history',
  'governance.offices',
  'governance.employment',
  'governance.read',
  'governance.status',
  'governance.list',
  'governance.votes',
  'governance.housing',
  'offers.list',
  'offers.read',
  'orders.read',
  'orders.reviews',
  'history.list',
  'sources.list',
  'production.read',
  'production.products',
  'stocks.read',
  'parcels.list',
  'courts.cases',
  'messages.read',
  'messages.list',
  'spaces.list',
  'registers.list',
  'registers.read',
  'records.list',
  'records.read',
]);

/** Own notebook and archive, not a world choice and not a world read. */
const NOTES_CAPABILITIES = new Set([
  'cognition.list',
  'cognition.read',
  'cognition.update',
  'cognition.archive',
  'memory.search',
  'memory.read',
  'memory.write',
]);

const WAIT_CAPABILITIES = new Set(['schedule.wait', 'schedule.remind']);
const DELEGATE_CAPABILITIES = new Set(['schedule.plan', 'schedule.plan_cancel']);
const MOVE_CAPABILITIES = new Set(['world.move', 'transit.ride', 'transit.cancel']);
const FETCH_CAPABILITIES = new Set([
  'stocks.withdraw',
  'stocks.deposit',
  'parcels.collect',
  'world.claim_wage',
]);
/** Eating, sleeping and stopping a body activity are maintenance whatever the arguments. */
const ROUTINE_ALWAYS_CAPABILITIES = new Set([
  'world.eat',
  'world.sleep',
  'world.consume',
  'world.stop_rest',
  'world.stop_work',
  'world.stop_study',
  'world.wash',
  'world.rest',
]);
/** Choosing a job/course/source once is a decision; repeating the same key arguments is inertia. */
const ROUTINE_REPEAT_CAPABILITIES = new Set([
  'world.work',
  'world.study',
  'world.exercise',
  'production.gather',
  'production.start',
]);

const READ_OPERATIONS = new Set([
  // resident-harness-v2 reads (`town mine`, `city query`, `production recipes`).
  'mine',
  'query',
  'recipes',
  'observe',
  'read',
  'list',
  'index',
  'status',
  'offices',
  'employment',
  'votes',
  'departures',
  'search',
  'cases',
  'products',
  'compare',
  'history',
  'registry',
  'storefront',
  'reviews',
  'settings',
  'rules',
  'market',
  'locations',
  'location',
  'enterprises',
  'sources',
  'schedules',
  'turns',
  'spaces',
  'housing',
  'preview',
  'inspect',
  'find',
  'summary',
]);

const ROUTINE_KEY_FIELDS = [
  'occupationName',
  'courseId',
  'sourceId',
  'enterpriseId',
  'activity',
  'activityName',
  'recipeId',
  'productId',
  'itemId',
  'id',
  'name',
  'kind',
];

const VOLATILE_ARGUMENT_FIELDS = new Set([
  'expectedRevision',
  'requestId',
  'clientRequestId',
  'limit',
  'offset',
  'laborSeconds',
  'durationSeconds',
  'seconds',
  'hours',
  'at',
  'simulationTime',
  'maxItems',
  'reason',
]);

const TOWN_GROUP_ALIASES = {
  business: 'world',
  life: 'world',
  travel: 'world',
  education: 'world',
  market: 'world',
  // Stage 2 command-tree spellings; each maps to the one facade group used by the tools.
  apps: 'cityApps',
  cityapp: 'cityApps',
  cityapps: 'cityApps',
  city_app: 'cityApps',
  city_apps: 'cityApps',
};

/**
 * Stage 2 capability groups (RFC §3 T6). A call in one of these groups is always `known`, even
 * when the action name is new, so no stage 2 tool inflates `unknownCapabilities`. Reads are the
 * actions that only observe; everything else in the group is a write/choice and stays a decision.
 */
const STAGE2_GROUP_READ_ACTIONS = {
  nearby: new Set([
    'look',
    'view',
    'list',
    'people',
    'here',
    'places',
    'nearby',
    'read',
    'status',
    'see',
    'around',
  ]),
  follow: new Set([
    'list',
    'read',
    'feed',
    'timeline',
    'followers',
    'following',
    'count',
    'updates',
    'preview',
    'find',
    'status',
  ]),
  reviews: new Set([
    'list',
    'read',
    'get',
    'by_fact',
    'byfact',
    'by_subject',
    'bysubject',
    'summary',
    'count',
    'facts',
    'preview',
    'status',
  ]),
  household: new Set([
    'list',
    'read',
    'status',
    'preview',
    'find',
    'members',
    'agreements',
    'agreement',
    'get',
  ]),
  cityApps: new Set([
    'query',
    'read',
    'list',
    'search',
    'status',
    'preview',
    'find',
    'summary',
    'inspect',
    'count',
  ]),
};

const STAGE2_GROUPS = new Set(Object.keys(STAGE2_GROUP_READ_ACTIONS));
const STAGE2_POLICY_KEYS = [
  'nearby',
  'mood',
  'cityLedgers',
  'attestedReviews',
  'follow',
  'household',
];
const FACT_REF_KINDS = ['order', 'employment', 'medical', 'office-act', 'ruling', 'registry'];
const FACT_REF_KIND_SET = new Set(FACT_REF_KINDS);

/** Canonical stage 2 group of a capability name, or `null` for every other capability. */
export function stage2GroupOf(capability) {
  if (typeof capability !== 'string') return null;
  const lower = capability.trim().toLowerCase();
  if (lower === '') return null;
  const rawGroup = lower.includes('.') ? lower.slice(0, lower.indexOf('.')) : lower;
  const group = rawGroup.replaceAll('-', '_');
  if (group === 'cityapps' || group === 'city_apps' || group === 'city_app' || group === 'apps')
    return 'cityApps';
  if (STAGE2_GROUPS.has(group)) return group;
  return null;
}

function stage2ActionKind(group, capability) {
  const lower = capability.toLowerCase();
  const action = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : lower;
  if (STAGE2_GROUP_READ_ACTIONS[group].has(action)) return 'lookup';
  if (READ_OPERATIONS.has(action)) return 'lookup';
  return 'decision';
}

const TOOL_NAME_ALIASES = {
  city_observe: 'world.observe',
  life_eat: 'world.eat',
  life_sleep: 'world.sleep',
  life_consume: 'world.consume',
  life_rest: 'world.rest',
  travel_go: 'world.move',
  business_work: 'world.work',
  market_trade: 'world.trade',
  education_study: 'world.study',
  education_apply_exam: 'world.apply_exam',
  education_applyexam: 'world.apply_exam',
  read_guide: 'lookup.help',
  help: 'lookup.help',
  discover: 'lookup.help',
  cognition_update: 'cognition.update',
  cognition_list: 'cognition.list',
  memory_search: 'memory.search',
};

const VERSION_REJECTION_PATTERN = /revision|version|stale|conflict|precondition|expectedrevision/i;

function parseJson(value) {
  if (value === undefined || value === null) return {};
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return {};
  try {
    const parsed = JSON.parse(value);
    return parsed !== null && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function stableJson(value) {
  if (value === undefined) throw new Error('undefined-json-value');
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
    .join(',')}}`;
}

function digest(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

function normalizeCapabilityName(name) {
  if (typeof name !== 'string') return '';
  return name.trim().replaceAll('-', '_');
}

/** Turns a `town` command-tree call into the capability it exercised, or a forced help read. */
function capabilityFromTownCall(args) {
  if (args.search !== undefined) return { capability: '', forceLookup: true };
  const command = typeof args.command === 'string' ? args.command.trim() : '';
  if (command === '') return { capability: '', forceLookup: true };
  const operationArgs =
    args.args !== null && typeof args.args === 'object' && Object.keys(args.args).length > 0;
  if (!operationArgs) return { capability: '', forceLookup: true };

  const tokens = command.split(/\s+/).filter(Boolean);
  // A stage 2 command tree may nest the app (`apps market query`); the leading word keeps the
  // whole path so the call is not mistaken for a different group's `query`.
  const firstTwo = tokens
    .slice(0, 2)
    .map((token) => token.toLowerCase())
    .join(' ');
  if (firstTwo === 'city apps' || firstTwo === 'city app')
    return {
      capability: ['cityApps', ...tokens.slice(2).map(normalizeCapabilityName)].join('.'),
      forceLookup: false,
    };
  const leadingStage2Group = stage2GroupOf(tokens[0]);
  if (leadingStage2Group !== null && tokens.length >= 2) {
    return {
      capability: [leadingStage2Group, ...tokens.slice(1).map(normalizeCapabilityName)].join('.'),
      forceLookup: false,
    };
  }
  let group;
  let action;
  if (tokens.length >= 2) {
    group = tokens[tokens.length - 2];
    action = tokens[tokens.length - 1];
  } else if (tokens.length === 1 && tokens[0].includes('_')) {
    const token = tokens[0];
    const split = token.indexOf('_');
    group = token.slice(0, split);
    action = token.slice(split + 1);
  } else {
    return { capability: '', forceLookup: true };
  }
  const normalizedGroup = TOWN_GROUP_ALIASES[group] ?? group;
  return {
    capability: `${normalizedGroup}.${normalizeCapabilityName(action)}`,
    forceLookup: false,
  };
}

const STAGE2_TOOL_PREFIXES = [
  ['city_apps_', 'cityApps'],
  ['city_app_', 'cityApps'],
  ['cityapps_', 'cityApps'],
  ['apps_', 'cityApps'],
  ['nearby_', 'nearby'],
  ['follow_', 'follow'],
  ['reviews_', 'reviews'],
  ['household_', 'household'],
];

/** A directly-exposed `city_apps_market_query` or `nearby_speak` keeps its full capability path. */
function capabilityFromStage2ToolPrefix(name) {
  const lower = name.toLowerCase();
  for (const [prefix, group] of STAGE2_TOOL_PREFIXES) {
    if (!lower.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length);
    if (rest === '') return group;
    return `${group}.${rest.split(/[._]/).filter(Boolean).join('.')}`;
  }
  return null;
}

function capabilityFromTool(tool, args) {
  const normalized = normalizeCapabilityName(tool);
  if (TOOL_NAME_ALIASES[normalized] !== undefined) {
    const alias = TOOL_NAME_ALIASES[normalized];
    return alias === 'lookup.help'
      ? { capability: '', forceLookup: true }
      : { capability: alias, forceLookup: false };
  }
  if (normalized === 'town') return capabilityFromTownCall(args);
  const stage2Prefixed = capabilityFromStage2ToolPrefix(normalized);
  if (stage2Prefixed !== null) return { capability: stage2Prefixed, forceLookup: false };
  if (normalized.includes('.')) return { capability: normalized, forceLookup: false };
  if (normalized.includes('_')) {
    const split = normalized.indexOf('_');
    const group = normalized.slice(0, split);
    const action = normalized.slice(split + 1);
    return {
      capability: `${TOWN_GROUP_ALIASES[group] ?? group}.${action}`,
      forceLookup: false,
    };
  }
  return { capability: '', forceLookup: true };
}

/**
 * A town mechanism operation (`feature.invoke`) is classified by the operation it ran, never as an
 * unknown capability (harness-v2 soak P2: 55 such calls were bank, ledger and district operations).
 * Traces since tool-diagnostics-v1 record `operation`; older ones carry it in the town command.
 */
const FEATURE_READ_WORDS = new Set(['sheet', 'statement', 'map', 'terms', 'catalog', 'quote']);
function featureInvokeCapability(result, call) {
  const args = parseJson(result?.arguments ?? call.arguments);
  const fromCommand =
    typeof args.operation === 'string'
      ? args.operation
      : typeof args.command === 'string'
        ? args.command
            .trim()
            .split(/\s+/)
            .filter((word) => word !== 'town' && word !== 'feature')
            .at(-1)
        : undefined;
  const operation = typeof result?.operation === 'string' ? result.operation : fromCommand;
  return { capability: `feature:${operation ?? 'unknown'}`, forceLookup: false };
}

function routineKey(args) {
  const object = parseJson(args);
  const keys = Object.keys(object);
  if (keys.length === 0) return '';
  const selected = keys.filter((key) => ROUTINE_KEY_FIELDS.includes(key));
  const source =
    selected.length > 0
      ? Object.fromEntries(selected.map((key) => [key, object[key]]))
      : Object.fromEntries(
          keys.filter((key) => !VOLATILE_ARGUMENT_FIELDS.has(key)).map((key) => [key, object[key]]),
        );
  if (Object.keys(source).length === 0) return '';
  return stableJson(source);
}

function isVersionRejection(ok, output) {
  if (ok !== false) return false;
  return VERSION_REJECTION_PATTERN.test(typeof output === 'string' ? output : stableJson(output));
}

/**
 * Classifies one tool call. `state` is per turn: a retry after a version rejection is an errand,
 * and a repeat of the same routine key is inertia rather than a fresh choice.
 */
export function classifyToolCall(capability, args, state, result = {}) {
  const cap = normalizeCapabilityName(capability);
  const forceLookup = result.forceLookup === true;
  let kind;
  let known = true;

  if (!forceLookup && state.versionRejected.has(cap)) {
    state.versionRejected.delete(cap);
    kind = 'errand-revision';
  } else if (forceLookup) {
    kind = 'lookup';
  } else if (NOTES_CAPABILITIES.has(cap)) {
    kind = 'notes';
  } else if (WAIT_CAPABILITIES.has(cap)) {
    kind = 'wait';
  } else if (DELEGATE_CAPABILITIES.has(cap)) {
    kind = 'delegate';
  } else if (cap.startsWith('body.') || cap.startsWith('routines.')) {
    kind = 'delegate';
  } else if (stage2GroupOf(cap) !== null) {
    kind = stage2ActionKind(stage2GroupOf(cap), cap);
  } else if (MOVE_CAPABILITIES.has(cap)) {
    kind = 'errand-move';
  } else if (FETCH_CAPABILITIES.has(cap)) {
    kind = 'errand-fetch';
  } else if (ROUTINE_ALWAYS_CAPABILITIES.has(cap)) {
    kind = 'errand-routine';
  } else if (ROUTINE_REPEAT_CAPABILITIES.has(cap)) {
    const key = routineKey(args);
    if (key !== '' && state.lastRoutine.get(cap) === key) {
      kind = 'errand-routine';
    } else {
      if (key !== '') state.lastRoutine.set(cap, key);
      kind = 'decision';
    }
  } else if (DECISION_CAPABILITIES.has(cap)) {
    kind = 'decision';
  } else if (LOOKUP_CAPABILITIES.has(cap)) {
    kind = 'lookup';
  } else if (cap.startsWith('feature:')) {
    // A town mechanism operation: a read by its last word, otherwise a decision; always known.
    const last = cap.slice(cap.lastIndexOf('.') + 1);
    kind = READ_OPERATIONS.has(last) || FEATURE_READ_WORDS.has(last) ? 'lookup' : 'decision';
  } else {
    const operation = cap.includes('.') ? cap.slice(cap.lastIndexOf('.') + 1) : cap;
    if (READ_OPERATIONS.has(operation)) {
      kind = 'lookup';
    } else {
      // Unknown writes stay on the conservative side: a missed errand must not inflate the
      // decision share.
      kind = 'decision';
      known = false;
    }
  }

  if (isVersionRejection(result.ok, result.output)) state.versionRejected.add(cap);
  return { kind, known };
}

function classRank(kind) {
  const index = REQUEST_CLASS_PRIORITY.indexOf(kind);
  return index === -1 ? REQUEST_CLASS_PRIORITY.length : index;
}

function requestClass(kinds) {
  if (kinds.length === 0) return 'none';
  let best = kinds[0];
  for (const kind of kinds.slice(1)) {
    if (classRank(kind) < classRank(best)) best = kind;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Journal reading and validation
// ---------------------------------------------------------------------------------------------

function readJsonLines(path, label) {
  const bytes = readFileSync(path);
  if (bytes.length === 0) return [];
  const text = bytes.toString('utf8');
  const lines = text.split('\n');
  const records = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === '' || line === '\r') continue;
    const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line;
    try {
      records.push(JSON.parse(trimmed));
    } catch (error) {
      throw new Error(
        `${label}:${index + 1}: invalid JSON (${error instanceof Error ? error.message : error})`,
      );
    }
  }
  return records;
}

function listSealedSegments(root) {
  const directory = join(root, 'journal-segments');
  if (!existsSync(directory) || !statSync(directory).isDirectory()) return [];
  const segments = [];
  for (const name of readdirSync(directory)) {
    const match = /^(\d{12})-(\d{12})\.jsonl$/.exec(name);
    if (match === null) throw new Error(`journal-segments/${name}: invalid segment name`);
    const first = Number(match[1]);
    const last = Number(match[2]);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first > last)
      throw new Error(`journal-segments/${name}: invalid segment range`);
    segments.push({ name, first, last, path: join(directory, name) });
  }
  segments.sort((a, b) => a.first - b.first);
  let next = 1;
  for (const segment of segments) {
    if (segment.first !== next)
      throw new Error(
        `journal-segments/${segment.name}: expected first sequence ${next}, found ${segment.first}`,
      );
    next = segment.last + 1;
  }
  return segments;
}

/**
 * Reads every journal record, deduplicates by sequence and verifies the complete hash chain.
 * The first available record's `previousHash` is the chain anchor (the v0 town anchors at the
 * initial-state digest, not at sixty-four zeroes).
 */
export function readAndVerifyJournal(root) {
  const segments = listSealedSegments(root);
  const sources = segments.map((segment) => ({
    ...segment,
    label: `journal-segments/${segment.name}`,
  }));
  const activePath = join(root, 'journal.jsonl');
  if (existsSync(activePath)) sources.push({ path: activePath, label: 'journal.jsonl' });

  if (sources.length === 0)
    throw new Error('journal-missing: no journal.jsonl or journal-segments/*.jsonl');

  const bySequence = new Map();
  let duplicateSequences = 0;
  let inputRecords = 0;
  for (const source of sources) {
    for (const record of readJsonLines(source.path, source.label)) {
      inputRecords += 1;
      if (record === null || typeof record !== 'object' || Array.isArray(record))
        throw new Error(`${source.label}: journal record is not an object`);
      const sequence = record.sequence;
      if (!Number.isSafeInteger(sequence) || sequence < 1)
        throw new Error(`${source.label}: invalid sequence ${String(sequence)}`);
      const existing = bySequence.get(sequence);
      if (existing !== undefined) {
        duplicateSequences += 1;
        if (existing.record.hash !== record.hash)
          throw new Error(
            `${source.label}: duplicate sequence ${sequence} has hash ${String(record.hash)} but ${String(existing.record.hash)} earlier`,
          );
        continue;
      }
      bySequence.set(sequence, { record, source: source.label });
    }
  }

  const ordered = [...bySequence.values()].sort((a, b) => a.record.sequence - b.record.sequence);
  if (ordered.length === 0) throw new Error('journal-empty');
  const firstSequence = ordered[0].record.sequence;
  const lastSequence = ordered[ordered.length - 1].record.sequence;
  let previousHash = ordered[0].record.previousHash;
  if (typeof previousHash !== 'string' || !/^[0-9a-f]{64}$/.test(previousHash))
    throw new Error(`${ordered[0].source}: first record has no 64-hex previousHash anchor`);

  for (let index = 0; index < ordered.length; index += 1) {
    const { record, source } = ordered[index];
    const expectedSequence = firstSequence + index;
    if (record.sequence !== expectedSequence)
      throw new Error(
        `${source}: journal sequence gap: expected ${expectedSequence}, found ${record.sequence}`,
      );
    const { hash, ...body } = record;
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash))
      throw new Error(`${source}: sequence ${record.sequence} has no 64-hex hash`);
    const computed = digest(body);
    if (computed !== hash)
      throw new Error(
        `${source}: sequence ${record.sequence} hash mismatch (computed ${computed}, recorded ${hash})`,
      );
    if (record.previousHash !== previousHash)
      throw new Error(
        `${source}: sequence ${record.sequence} breaks the chain (previousHash ${String(
          record.previousHash,
        )}, expected ${previousHash})`,
      );
    previousHash = hash;
  }

  return {
    records: ordered.map((entry) => entry.record),
    segments: segments.map(({ name, first, last }) => ({ name, first, last })),
    activeRecords: sources.some((source) => source.label === 'journal.jsonl')
      ? readJsonLines(activePath, 'journal.jsonl').length
      : 0,
    inputRecords,
    duplicateSequences,
    firstSequence,
    lastSequence,
    firstPreviousHash: ordered[0].record.previousHash,
    lastHash: previousHash,
  };
}

// ---------------------------------------------------------------------------------------------
// Manifest, turns and OpenCode traces
// ---------------------------------------------------------------------------------------------

function readManifest(root) {
  const path = join(root, 'manifest.json');
  if (!existsSync(path)) throw new Error('manifest-missing');
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(
      `manifest.json: invalid JSON (${error instanceof Error ? error.message : error})`,
    );
  }
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('manifest.json: not an object');
  const provenance =
    manifest.provenance !== null &&
    typeof manifest.provenance === 'object' &&
    !Array.isArray(manifest.provenance)
      ? manifest.provenance
      : {};
  const rhythm =
    manifest.rhythm !== null && typeof manifest.rhythm === 'object' ? manifest.rhythm : {};
  const calendar =
    manifest.worldPolicies?.calendar !== null &&
    typeof manifest.worldPolicies?.calendar === 'object'
      ? manifest.worldPolicies.calendar
      : manifest.policy?.calendar !== null && typeof manifest.policy?.calendar === 'object'
        ? manifest.policy.calendar
        : {};
  const dayLengthCandidates = [rhythm.dayLengthMs, calendar.dayLengthMs, 86_400_000];
  const dayLengthMs = dayLengthCandidates.find(
    (value) => typeof value === 'number' && Number.isFinite(value) && value > 0,
  );
  const policy =
    manifest.policy !== null &&
    typeof manifest.policy === 'object' &&
    !Array.isArray(manifest.policy)
      ? manifest.policy
      : {};
  const stage2Policies = STAGE2_POLICY_KEYS.filter((key) => policy[key] !== undefined);
  const stage2PolicyVersions = Object.fromEntries(
    stage2Policies.map((key) => [key, policyVersionOf(policy[key])]),
  );
  return {
    stage2Policies,
    stage2PolicyVersions,
    path,
    provenance,
    runProfile: typeof provenance.runProfile === 'string' ? provenance.runProfile : null,
    mode: typeof provenance.mode === 'string' ? provenance.mode : null,
    dayLengthMs,
    dayLengthSource:
      rhythm.dayLengthMs === dayLengthMs
        ? 'manifest.rhythm.dayLengthMs'
        : calendar.dayLengthMs === dayLengthMs
          ? 'manifest.worldPolicies.calendar.dayLengthMs'
          : 'default-86400000',
    simulationId: typeof manifest.simulationId === 'string' ? manifest.simulationId : null,
    seed: typeof manifest.seed === 'string' ? manifest.seed : null,
    schemaVersion: typeof manifest.schemaVersion === 'string' ? manifest.schemaVersion : null,
    residentCount: Array.isArray(manifest.residents) ? manifest.residents.length : null,
    policyKeys: Object.keys(manifest.policy ?? {}),
    worldPolicyKeys: Object.keys(manifest.worldPolicies ?? {}),
  };
}

function reasonHintFromPrompt(messages) {
  const firstUser = messages.find((message) => message?.role === 'user');
  const content = typeof firstUser?.content === 'string' ? firstUser.content : '';
  const match = /WHY YOU ARE AWAKE NOW: ([^\n]+)/.exec(content);
  if (match === null) return null;
  return WAKE_REASON_PREFIX(match[1].trim());
}

function simulationTimeHint(messages) {
  const firstUser = messages.find((message) => message?.role === 'user');
  const content = typeof firstUser?.content === 'string' ? firstUser.content : '';
  const match = /WAKE: simulationTime (\d+)/.exec(content);
  return match === null ? null : Number(match[1]);
}

function toolCallsOf(message) {
  return Array.isArray(message?.toolCalls) ? message.toolCalls : [];
}

/**
 * Native driver trace: one assistant message is one model completion. Tool results immediately
 * following it belong to that completion.
 */
function parseAgentTurn(filePath, actorDir, reasonByTurn, simTimeByTurn) {
  let trace;
  try {
    trace = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(
      `${filePath}: invalid JSON (${error instanceof Error ? error.message : error})`,
    );
  }
  const messages = Array.isArray(trace?.messages) ? trace.messages : [];
  const actorId = typeof trace?.actorId === 'string' ? trace.actorId : actorDir;
  const turnId =
    typeof trace?.turnId === 'string' ? trace.turnId : basename(filePath).replace(/\.json$/, '');
  const key = `${actorId}|${turnId}`;
  const reason = reasonByTurn.get(key) ?? reasonHintFromPrompt(messages) ?? 'unknown';
  const simTime = simTimeByTurn.get(key) ?? simulationTimeHint(messages) ?? 0;
  const usageCompletions = Number.isFinite(trace?.usage?.completions)
    ? trace.usage.completions
    : null;
  const state = { versionRejected: new Set(), lastRoutine: new Map() };
  const results = new Map();
  for (const message of messages)
    if (message?.role === 'tool' && typeof message.callId === 'string')
      results.set(message.callId, message);

  const requests = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message?.role !== 'assistant') continue;
    const calls = toolCallsOf(message).map((call) => {
      const result = results.get(call.id);
      const resolved =
        result?.capability === 'feature.invoke'
          ? featureInvokeCapability(result, call)
          : capabilityFromTool(
              result?.capability ?? call.name,
              parseJson(result?.arguments ?? call.arguments),
            );
      const classification = classifyToolCall(resolved.capability, call.arguments, state, {
        ok: result?.ok,
        output: result?.output,
        forceLookup: resolved.forceLookup,
      });
      return {
        capability: resolved.capability || '(help)',
        tool: typeof call.name === 'string' ? call.name : null,
        kind: classification.kind,
        known: classification.known,
        ok: result?.ok ?? null,
      };
    });
    requests.push({
      index: requests.length,
      kinds: calls.map((call) => call.kind),
      calls,
      class: requestClass(calls.map((call) => call.kind)),
      toolCallCount: calls.length,
    });
  }

  return {
    source: 'agent',
    file: filePath,
    actorId,
    turnId,
    reason,
    reasonFull: reason,
    reasonPrefix: WAKE_REASON_PREFIX(reason),
    simulationTime: Number.isFinite(simTime) ? simTime : 0,
    usageCompletions,
    assistantRequests: requests.length,
    requests,
  };
}

function openCodeCall(event) {
  const part = event?.part ?? event;
  const tool = typeof part?.tool === 'string' ? part.tool : '';
  const state = part?.state ?? {};
  const args = parseJson(state.input ?? part?.input);
  const resolved = capabilityFromTool(tool, args);
  const status = typeof state.status === 'string' ? state.status : null;
  return {
    tool,
    args,
    resolved,
    ok: status === null ? null : status !== 'error' && status !== 'failed',
    output: state.output ?? part?.output,
  };
}

/**
 * OpenCode driver trace: `step_finish` closes one model completion; `tool_use` events between two
 * finishes are the calls that completion made.
 */
function parseOpenCodeTrace(filePath, actorDir, reasonByTurn, simTimeByTurn) {
  let trace;
  try {
    trace = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(
      `${filePath}: invalid JSON (${error instanceof Error ? error.message : error})`,
    );
  }
  const actorId = typeof trace?.actorId === 'string' ? trace.actorId : actorDir;
  const turnId =
    typeof trace?.turnId === 'string' ? trace.turnId : basename(filePath).replace(/\.json$/, '');
  const key = `${actorId}|${turnId}`;
  const events = Array.isArray(trace?.events) ? trace.events : [];
  if (events.length === 0 && Array.isArray(trace?.messages))
    return {
      ...parseAgentTurn(filePath, actorDir, reasonByTurn, simTimeByTurn),
      source: 'opencode-messages',
    };

  const reason =
    reasonByTurn.get(key) ?? (typeof trace?.task === 'string' ? trace.task : null) ?? 'unknown';
  const simTime = simTimeByTurn.get(key) ?? 0;
  const state = { versionRejected: new Set(), lastRoutine: new Map() };
  const requests = [];
  let pending = [];

  const flush = () => {
    const calls = pending.map((call) => {
      const classification = classifyToolCall(call.resolved.capability, call.args, state, {
        ok: call.ok,
        output: call.output,
        forceLookup: call.resolved.forceLookup,
      });
      return {
        capability: call.resolved.capability || '(help)',
        tool: call.tool || null,
        kind: classification.kind,
        known: classification.known,
        ok: call.ok,
      };
    });
    requests.push({
      index: requests.length,
      kinds: calls.map((call) => call.kind),
      calls,
      class: requestClass(calls.map((call) => call.kind)),
      toolCallCount: calls.length,
    });
    pending = [];
  };

  for (const event of events) {
    if (event?.type === 'tool_use') pending.push(openCodeCall(event));
    else if (event?.type === 'step_finish') flush();
  }
  if (pending.length > 0) flush();
  if (requests.length === 0 && events.length > 0) flush();

  return {
    source: 'opencode',
    file: filePath,
    actorId,
    turnId,
    reason,
    reasonFull: reason,
    reasonPrefix: WAKE_REASON_PREFIX(reason),
    simulationTime: simTime,
    usageCompletions: null,
    assistantRequests: requests.length,
    requests,
  };
}

function listTurnFiles(root) {
  const directory = join(root, 'agent');
  if (!existsSync(directory)) return [];
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const actorDir = join(directory, entry.name);
    for (const name of readdirSync(actorDir)) {
      if (!/^turn-.*\.json$/.test(name)) continue;
      files.push({ path: join(actorDir, name), actorDir: entry.name });
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function listOpenCodeFiles(root) {
  const directory = join(root, 'opencode');
  if (!existsSync(directory)) return [];
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const actorDir = join(directory, entry.name);
    for (const name of readdirSync(actorDir)) {
      if (!/\.json$/.test(name) || name.includes('-attempt-')) continue;
      files.push({ path: join(actorDir, name), actorDir: entry.name });
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function wakeIndex(records) {
  const reasonByTurn = new Map();
  const simTimeByTurn = new Map();
  let turnStarts = 0;
  for (const record of records) {
    if (record.capability !== 'turn.started') continue;
    turnStarts += 1;
    const turns = Array.isArray(record.turns) ? record.turns : [];
    for (const turn of turns) {
      if (typeof turn?.id !== 'string' || typeof turn?.actorId !== 'string') continue;
      const key = `${turn.actorId}|${turn.id}`;
      const reason =
        typeof turn.reason === 'string'
          ? turn.reason
          : typeof record.result?.data?.reason === 'string'
            ? record.result.data.reason
            : 'unknown';
      reasonByTurn.set(key, reason);
      if (Number.isFinite(turn.startedAt)) simTimeByTurn.set(key, turn.startedAt);
      else if (Number.isFinite(record.result?.simulationTime))
        simTimeByTurn.set(key, record.result.simulationTime);
    }
    if (turns.length === 0 && typeof record.requestId === 'string') {
      const key = `${record.actorId}|${record.requestId}`;
      const reason =
        typeof record.result?.data?.reason === 'string' ? record.result.data.reason : 'unknown';
      reasonByTurn.set(key, reason);
      if (Number.isFinite(record.result?.simulationTime))
        simTimeByTurn.set(key, record.result.simulationTime);
    }
  }
  return { reasonByTurn, simTimeByTurn, turnStarts };
}

// ---------------------------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------------------------

function countBy(items, key) {
  const counts = new Map();
  for (const item of items) {
    const name = key(item);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

function share(count, total) {
  return total === 0 ? 0 : count / total;
}

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function delegatedSteps(records) {
  const prefixes = ['body-', 'routine-', 'plan-'];
  const result = Object.fromEntries(
    prefixes.map((prefix) => [
      prefix.slice(0, -1),
      { prefix, commits: 0, requests: new Set(), residents: new Set() },
    ]),
  );
  for (const record of records) {
    const actorId = record.actorId;
    if (typeof actorId !== 'string' || !actorId.startsWith('resident-')) continue;
    const requestId = typeof record.requestId === 'string' ? record.requestId : '';
    for (const prefix of prefixes) {
      if (!requestId.startsWith(prefix)) continue;
      const entry = result[prefix.slice(0, -1)];
      entry.commits += 1;
      entry.requests.add(requestId.replace(/-progress$/, ''));
      entry.residents.add(actorId);
      break;
    }
  }
  return Object.fromEntries(
    Object.entries(result).map(([name, entry]) => [
      name,
      {
        prefix: entry.prefix,
        commits: entry.commits,
        requests: entry.requests.size,
        residents: [...entry.residents].sort(),
      },
    ]),
  );
}

// ---------------------------------------------------------------------------------------------
// Stage 2 human-life and society metrics (committed journal facts only)
// ---------------------------------------------------------------------------------------------

/** Every committed event family a record may carry (`worldEvents`, `informationEvents`, ...). */
function committedEventArrays(record) {
  const arrays = [];
  for (const key of Object.keys(record)) {
    // World, information and stage 2 event families end in `Events`; Track T1 records its durable
    // face-to-face statements in the commit's `inPersonStatements` array, which is a fact family of
    // its own. Both are read here; neither is re-derived from the live projection.
    if (key === 'experiences') continue;
    if (!key.endsWith('Events') && key !== 'inPersonStatements') continue;
    const value = record[key];
    if (Array.isArray(value)) arrays.push(value);
  }
  return arrays;
}

function committedEventType(event) {
  if (typeof event?.type === 'string') return event.type;
  if (typeof event?.kind === 'string') return event.kind;
  return '';
}

function committedEventPayload(event) {
  const payload = event?.payload;
  return payload !== null && typeof payload === 'object' ? payload : event;
}

const IN_PERSON_VALUE = /^in[-_ ]?person$/i;
const IN_PERSON_TYPE = /in[-_ ]?person|face[-_ ]?to[-_ ]?face/i;

function hasInPersonValue(object) {
  if (object === null || typeof object !== 'object') return false;
  for (const key of ['channel', 'delivery', 'deliveryMode', 'mode', 'medium', 'kind'])
    if (typeof object[key] === 'string' && IN_PERSON_VALUE.test(object[key])) return true;
  return false;
}

function isInPersonSpeech(payload) {
  if (hasInPersonValue(payload)) return true;
  for (const nested of [payload?.message, payload?.statement, payload?.speech, payload?.talk]) {
    if (nested === null || typeof nested !== 'object') continue;
    if (hasInPersonValue(nested)) return true;
    // A statement tied to a place and explicit recipients is face to face (RFC D2); a direct
    // message from stage 1 has neither field.
    if (
      nested.locationId !== undefined &&
      (Array.isArray(nested.recipientIds) || Array.isArray(nested.recipients))
    )
      return true;
  }
  return false;
}

function isDirectMessageType(type) {
  const lower = type.toLowerCase();
  return /messagesent|directmessage|privatemessage/.test(lower);
}

function classifySpeechEvent(type, payload) {
  const lower = type.toLowerCase();
  if (/reject|refus|denied|fail|error|invalid/.test(lower)) return null;
  if (IN_PERSON_TYPE.test(type) || isInPersonSpeech(payload)) return 'in-person';
  if (isDirectMessageType(type)) {
    // A stage 1 direct message has no place; a located message is the face-to-face extension.
    const message = payload?.message;
    if (
      message !== null &&
      typeof message === 'object' &&
      (message.locationId !== undefined || message.placeId !== undefined)
    )
      return 'in-person';
    return 'dm';
  }
  if (/speech|spoke|spoken|talk|speak/.test(lower)) return 'in-person';
  return null;
}

function reviewFactKind(payload) {
  const candidates = [
    payload?.fact,
    payload?.reviewFact,
    payload?.review?.fact,
    payload?.attestedReview?.fact,
    payload?.factRef,
  ];
  for (const candidate of candidates) {
    if (candidate !== null && typeof candidate === 'object')
      if (FACT_REF_KIND_SET.has(candidate.kind)) return candidate.kind;
  }
  for (const value of [payload?.factKind, payload?.review?.factKind]) {
    if (typeof value === 'string' && FACT_REF_KIND_SET.has(value)) return value;
  }
  const kind = payload?.kind;
  if (typeof kind === 'string' && FACT_REF_KIND_SET.has(kind)) return kind;
  return null;
}

function classifyReviewEvent(type, payload) {
  const lower = type.toLowerCase();
  if (!/review/.test(lower)) return null;
  if (/reject|refus|denied|fail|error|invalid/.test(lower)) return null;
  const isReply = /repl|respond/.test(lower);
  const isAttach = /attach|record|creat|writ|publish|add|post/.test(lower);
  if (isReply) return { review: false, reply: true };
  if (isAttach || (payload?.review !== null && typeof payload?.review === 'object'))
    return { review: true, reply: false, factKind: reviewFactKind(payload) };
  return null;
}

function classifyIllnessEvent(type, payload) {
  const lower = type.toLowerCase();
  if (lower.includes('medicaltreatment')) return null;
  if (/reject|refus|denied|fail|error|invalid/.test(lower)) return null;
  const illness =
    payload?.illness !== null && typeof payload?.illness === 'object' ? payload.illness : {};
  const marked =
    /illness|sickness|sick|disease|infirm/.test(lower) ||
    payload?.illnessId !== undefined ||
    payload?.illnessState !== undefined ||
    (payload?.illness !== undefined && payload?.illness !== null);
  if (!marked) return null;
  // `PhysiologyChanged` is the stage 1 body event; stage 2 illness has its own event.
  if (lower === 'physiologychanged' && payload?.illness === undefined) return null;
  const status = String(
    payload?.status ?? payload?.phase ?? payload?.state ?? illness.status ?? illness.phase ?? '',
  ).toLowerCase();
  if (/start|begin|onset|active|fell|contract/.test(status)) return 'started';
  if (/start|begin|onset|fell|contract/.test(lower)) return 'started';
  if (/end|over|recover|cure|treat|resolve|healed/.test(status)) return 'ended';
  if (/end|over|recover|cure|treat|resolve|healed/.test(lower)) return 'ended';
  return 'other';
}

function classifyFollowEvent(type) {
  const lower = type.toLowerCase();
  if (!/follow/.test(lower)) return null;
  if (/reject|refus|denied|fail|error|invalid/.test(lower)) return null;
  // A cursor/read count is not a new edge; only adding or removing one is an edge operation.
  if (/cursor|read|update|advance|seen|count|notif/.test(lower)) return null;
  if (/unfollow|remove|remov|delet|drop|cancel|stop/.test(lower)) return 'unfollow';
  if (/add|followed|creat|new|start|link/.test(lower)) return 'follow';
  return null;
}

function householdSuccessionMarker(payload) {
  if (payload === null || typeof payload !== 'object') return false;
  for (const candidate of [payload, payload.succession, payload.estate]) {
    if (candidate === null || typeof candidate !== 'object') continue;
    if (candidate.householdId !== undefined || candidate.householdSuccession !== undefined)
      return true;
    const basis =
      candidate.successionSource ??
      candidate.basis ??
      candidate.successionBasis ??
      candidate.source;
    if (typeof basis === 'string' && /household|partner|spouse|kin|family|rank/i.test(basis))
      return true;
  }
  return false;
}

function classifyHouseholdEvent(type, payload) {
  const lower = type.toLowerCase();
  if (/reject|refus|denied|fail|error|invalid/.test(lower)) return null;
  const execution = /settle|execut|charge|paid|\bpay\b|apply/.test(lower);
  if (/cost.?share|share.?settle|share.?execut|household.?charge/.test(lower))
    return execution ? 'cost-share' : null;
  if ((payload?.kind === 'cost-share' || payload?.settlement?.kind === 'cost-share') && execution)
    return 'cost-share';
  if (/succession|inherit/.test(lower) && householdSuccessionMarker(payload)) return 'succession';
  // Track T5 writes the succession inside the existing estate batch: the cash line it produced names
  // the registered basis (household-partner / household-succession / household-kin).
  if (
    type === 'ResidentEstateSettled' &&
    Array.isArray(payload?.cash) &&
    payload.cash.some((line) => typeof line?.reason === 'string' && /^household-/.test(line.reason))
  )
    return 'succession';
  const isHousehold = /household|partnership|(?<![a-z])kin(?![a-z])|spouse/.test(lower);
  if (!isHousehold) return null;
  if (/end|dissolv|terminat|break|separat|divorc/.test(lower)) return 'termination';
  // Signing a term is not a new registration; only a partnership/kin record is.
  if (/agreement|terms?\b/.test(lower) && !/register|registered/.test(lower)) return null;
  if (/register|registered|accept|creat|formed|start|active|agree|sign/.test(lower))
    return 'registration';
  return null;
}

function capabilityAction(record) {
  const capability = typeof record.capability === 'string' ? record.capability.toLowerCase() : '';
  if (capability === '') return { group: null, action: '' };
  return {
    group: capability.includes('.') ? capability.slice(0, capability.indexOf('.')) : capability,
    action: capability.includes('.') ? capability.slice(capability.lastIndexOf('.') + 1) : '',
  };
}

function policyVersionOf(value) {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && typeof value.policyVersion === 'string')
    return value.policyVersion;
  return null;
}

/**
 * Reads the stage 2 block from committed records only. Each record prefers its committed events;
 * a capability name is used as a fallback only when that record carried no recognised event of
 * the same family, so one command is never counted twice. Missing mechanisms stay exactly `0`.
 */
export function collectStage2Metrics(records, manifest) {
  const faceToFace = { inPerson: 0, directMessages: 0 };
  const clinic = {
    treatmentCharges: 0,
    consultations: 0,
    revenue: 0,
    patients: new Set(),
    illnessStarted: 0,
    illnessEnded: 0,
    otherIllnessEvents: 0,
  };
  const byFactKind = Object.fromEntries(FACT_REF_KINDS.map((kind) => [kind, 0]));
  byFactKind.unknown = 0;
  const reviews = {
    unifiedTotal: 0,
    replies: 0,
    legacyMarketStreetReviews: 0,
    legacyMarketStreetReplies: 0,
  };
  const follow = { follows: 0, unfollows: 0 };
  const household = {
    registrations: 0,
    terminations: 0,
    costShareSettlements: 0,
    successionTriggers: 0,
  };
  let stochasticIllnessPhysiologyEvents = 0;

  const followsAction = (action) => /^(add|follow|followed|create)/.test(action);
  const unfollowsAction = (action) => /^(unfollow|remove|stop|delete|drop)/.test(action);
  const registersHousehold = (action) => /^(accept|register|create|form|sign)/.test(action);
  const endsHousehold = (action) => /^(end|terminate|dissolve|leave|break)/.test(action);
  const sharesHousehold = (action) => /^(share|settle|pay|execute)/.test(action);
  const attachesReview = (action) => /^(attach|add|record|writ|publish|create|post)/.test(action);
  const repliesReview = (action) => /^(reply|respond)/.test(action);

  for (const record of records) {
    const events = committedEventArrays(record);
    const consultationPatients = new Set();
    let sawFollowEvent = false;
    let sawHouseholdEvent = false;
    let sawReviewEvent = false;

    for (const family of events) {
      const seen = new Set();
      for (const event of family) {
        if (event === null || typeof event !== 'object') continue;
        // A durable in-person statement (Track T1) carries its speaker, place and recipients, not an
        // event `type`; it is one face-to-face speech fact and never a direct message.
        if (typeof event.speakerId === 'string' && Array.isArray(event.recipientIds)) {
          faceToFace.inPerson += 1;
          continue;
        }
        if (typeof event.id === 'string') {
          if (seen.has(event.id)) continue;
          seen.add(event.id);
        }
        const type = committedEventType(event);
        if (type === '') continue;
        const payload = committedEventPayload(event);

        const speech = classifySpeechEvent(type, payload);
        if (speech === 'in-person') faceToFace.inPerson += 1;
        else if (speech === 'dm') faceToFace.directMessages += 1;

        if (type === 'MedicalTreatmentCharged' && payload?.reason !== 'household-care-payment') {
          // Only a real consultation (the charged agent is the patient) is clinic revenue. A
          // household care advance is a third-party expense and is never a visit.
          clinic.treatmentCharges += 1;
          if (Number.isFinite(payload?.amount)) clinic.revenue += payload.amount;
          if (typeof payload?.agentId === 'string') {
            clinic.patients.add(payload.agentId);
            consultationPatients.add(payload.agentId);
          }
        } else if (type === 'PublicCareCharged') {
          // public-services-v1: patient share, healthcare budget and treasury pay one admission.
          clinic.treatmentCharges += 1;
          if (Number.isFinite(payload?.quote?.totalMicros))
            clinic.revenue += payload.quote.totalMicros / 1_000_000;
          if (typeof payload?.agentId === 'string') {
            clinic.patients.add(payload.agentId);
            consultationPatients.add(payload.agentId);
          }
        } else if (type === 'PremisesFacilityUsePaid' && payload?.station === 'careStations') {
          // A facility fee for the same visit is revenue; the patient set deduplicates one person.
          clinic.treatmentCharges += 1;
          if (Number.isFinite(payload?.amount)) clinic.revenue += payload.amount;
          if (typeof payload?.userId === 'string') {
            clinic.patients.add(payload.userId);
            consultationPatients.add(payload.userId);
          }
        }

        const illness = classifyIllnessEvent(type, payload);
        if (illness === 'started') clinic.illnessStarted += 1;
        else if (illness === 'ended') clinic.illnessEnded += 1;
        else if (illness === 'other') clinic.otherIllnessEvents += 1;

        if (
          type === 'PhysiologyChanged' &&
          (payload?.reason === 'stochastic-illness' || payload?.reason === 'illness')
        )
          stochasticIllnessPhysiologyEvents += 1;

        const review = classifyReviewEvent(type, payload);
        if (review !== null) {
          sawReviewEvent = true;
          if (review.review) {
            reviews.unifiedTotal += 1;
            const kind = review.factKind;
            if (kind === null) byFactKind.unknown += 1;
            else byFactKind[kind] += 1;
          }
          if (review.reply) reviews.replies += 1;
        }

        const followEvent = classifyFollowEvent(type);
        if (followEvent !== null) {
          sawFollowEvent = true;
          if (followEvent === 'unfollow') follow.unfollows += 1;
          else follow.follows += 1;
        }

        const householdEvent = classifyHouseholdEvent(type, payload);
        if (householdEvent !== null) {
          sawHouseholdEvent = true;
          if (householdEvent === 'registration') household.registrations += 1;
          else if (householdEvent === 'termination') household.terminations += 1;
          else if (householdEvent === 'cost-share') household.costShareSettlements += 1;
          else if (householdEvent === 'succession') household.successionTriggers += 1;
        }
      }
    }

    clinic.consultations += consultationPatients.size;
    // Fallbacks: one committed command with no recognised event of its family.
    const { group, action } = capabilityAction(record);
    if (!sawFollowEvent && (group === 'follow' || group === 'following')) {
      if (unfollowsAction(action)) follow.unfollows += 1;
      else if (followsAction(action)) follow.follows += 1;
    }
    if (!sawHouseholdEvent && (group === 'household' || group === 'family')) {
      if (sharesHousehold(action)) household.costShareSettlements += 1;
      else if (endsHousehold(action)) household.terminations += 1;
      else if (registersHousehold(action)) household.registrations += 1;
    }
    if (!sawReviewEvent && (group === 'reviews' || group === 'review')) {
      if (repliesReview(action)) reviews.replies += 1;
      else if (attachesReview(action)) {
        reviews.unifiedTotal += 1;
        byFactKind.unknown += 1;
      }
    }
    if (!sawReviewEvent && group === 'orders') {
      if (action === 'review') reviews.legacyMarketStreetReviews += 1;
      else if (action === 'reply') reviews.legacyMarketStreetReplies += 1;
    }
  }

  // Legacy market-street reviews are pre-attested-reviews order facts; they are listed separately
  // so a stage 1 town keeps its one real review instead of pretending the history is empty.
  byFactKind.order += reviews.legacyMarketStreetReviews;
  const nonOrderFacts = FACT_REF_KINDS.filter((kind) => kind !== 'order').reduce(
    (sum, kind) => sum + byFactKind[kind],
    0,
  );
  const totalReviews = reviews.unifiedTotal + reviews.legacyMarketStreetReviews;
  const totalReplies = reviews.replies + reviews.legacyMarketStreetReplies;
  const totalSpeech = faceToFace.inPerson + faceToFace.directMessages;

  const enabledPolicies = Array.isArray(manifest?.stage2Policies) ? manifest.stage2Policies : [];
  const policyVersions =
    manifest?.stage2PolicyVersions !== null &&
    typeof manifest?.stage2PolicyVersions === 'object' &&
    !Array.isArray(manifest.stage2PolicyVersions)
      ? manifest.stage2PolicyVersions
      : {};

  return {
    enabledPolicies,
    policyVersions,
    faceToFace: {
      inPerson: faceToFace.inPerson,
      directMessages: faceToFace.directMessages,
      total: totalSpeech,
      inPersonShare: round(share(faceToFace.inPerson, totalSpeech)),
      observationThreshold: STAGE2_IN_PERSON_OBSERVATION_THRESHOLD,
      thresholdMet:
        totalSpeech > 0 &&
        faceToFace.inPerson / totalSpeech >= STAGE2_IN_PERSON_OBSERVATION_THRESHOLD,
    },
    clinic: {
      treatmentCharges: clinic.treatmentCharges,
      consultations: clinic.consultations,
      revenue: round(clinic.revenue, 6),
      patients: clinic.patients.size,
      illnessStarted: clinic.illnessStarted,
      illnessEnded: clinic.illnessEnded,
      otherIllnessEvents: clinic.otherIllnessEvents,
    },
    reviews: {
      total: totalReviews,
      unifiedTotal: reviews.unifiedTotal,
      legacyMarketStreetTotal: reviews.legacyMarketStreetReviews,
      replies: totalReplies,
      orderFacts: byFactKind.order,
      nonOrderFacts,
      unknownFactKind: byFactKind.unknown,
      byFactKind: Object.fromEntries([
        ...FACT_REF_KINDS.map((kind) => [kind, byFactKind[kind]]),
        ['unknown', byFactKind.unknown],
      ]),
    },
    follow: {
      follows: follow.follows,
      unfollows: follow.unfollows,
      edgeOperations: follow.follows + follow.unfollows,
    },
    household: {
      registrations: household.registrations,
      terminations: household.terminations,
      costShareSettlements: household.costShareSettlements,
      successionTriggers: household.successionTriggers,
    },
    legacy: { stochasticIllnessPhysiologyEvents },
    notes: {
      evidence: 'script: committed journal events and commits; classification is heuristic',
      zeroMeans:
        'the mechanism left no committed fact in this journal (a disabled stage 2 feature reports 0)',
      faceToFace: 'in-person statements are information facts; direct messages are MessageSent',
      clinic:
        'revenue from real visit charges: MedicalTreatmentCharged, PublicCareCharged.totalMicros and care-station facility fees; patients deduplicated per person',
      reviews:
        'one unified review per (fact, author); legacy market-street order reviews are listed apart',
      follow: 'effective follow/unfollow operations; a command is not counted twice',
      household:
        'registrations/terminations, cost-share executions and household-rank succession triggers',
    },
  };
}

/** How the stage 2 tool groups were used, split into reads and writes (heuristic like the rest). */
export function collectStage2ToolCalls(requests) {
  const groups = Object.fromEntries(
    ['nearby', 'follow', 'reviews', 'household', 'cityApps'].map((group) => [
      group,
      { calls: 0, reads: 0, writes: 0 },
    ]),
  );
  for (const request of requests) {
    for (const call of request.calls) {
      const group = stage2GroupOf(call.capability);
      if (group === null) continue;
      groups[group].calls += 1;
      if (call.kind === 'lookup') groups[group].reads += 1;
      else groups[group].writes += 1;
    }
  }
  const totalCalls = Object.values(groups).reduce((sum, entry) => sum + entry.calls, 0);
  return {
    groups,
    totalCalls,
    reads: Object.values(groups).reduce((sum, entry) => sum + entry.reads, 0),
    writes: Object.values(groups).reduce((sum, entry) => sum + entry.writes, 0),
  };
}

function simulationWindow(records, turns, dayLengthMs) {
  let last = 0;
  for (const record of records) {
    if (Number.isFinite(record.at) && record.at > last) last = record.at;
    if (Number.isFinite(record.result?.simulationTime) && record.result.simulationTime > last)
      last = record.result.simulationTime;
    if (Array.isArray(record.turns))
      for (const turn of record.turns)
        if (Number.isFinite(turn?.startedAt) && turn.startedAt > last) last = turn.startedAt;
  }
  for (const turn of turns)
    if (Number.isFinite(turn.simulationTime) && turn.simulationTime > last)
      last = turn.simulationTime;
  return {
    spanMs: last,
    hours: round(last / 3_600_000, 3),
    days: dayLengthMs > 0 ? round(last / dayLengthMs, 3) : 0,
    dayLengthMs,
  };
}

/**
 * Model requests per resident per simulated day, or null when the window has no residents or no
 * simulated time: a window of zero length has no rate (it used to divide by 1e-9 and report
 * billions, W2a soak §6.5), matching `vitality`'s insufficient-data for the same window.
 */
export function requestsPerResidentPerDay(totalRequests, residents, simulatedDays) {
  if (residents === 0 || !(simulatedDays > 0)) return null;
  return round(totalRequests / residents / simulatedDays);
}

export function analyzeTown(rootArg) {
  const root = resolve(rootArg);
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new Error(`town-directory-missing: ${root}`);

  const manifest = readManifest(root);
  const journal = readAndVerifyJournal(root);
  const wake = wakeIndex(journal.records);

  const turns = [];
  const turnKeys = new Set();
  for (const file of listTurnFiles(root)) {
    const turn = parseAgentTurn(file.path, file.actorDir, wake.reasonByTurn, wake.simTimeByTurn);
    const key = `${turn.actorId}|${turn.turnId}`;
    if (turnKeys.has(key)) continue;
    turnKeys.add(key);
    turns.push(turn);
  }
  let openCodeFiles = 0;
  const duplicateTurnIds = [];
  for (const file of listOpenCodeFiles(root)) {
    openCodeFiles += 1;
    const turn = parseOpenCodeTrace(
      file.path,
      file.actorDir,
      wake.reasonByTurn,
      wake.simTimeByTurn,
    );
    const key = `${turn.actorId}|${turn.turnId}`;
    if (turnKeys.has(key)) {
      duplicateTurnIds.push(key);
      continue;
    }
    turnKeys.add(key);
    turns.push(turn);
  }

  const dayLengthMs = manifest.dayLengthMs;
  turns.sort((a, b) =>
    a.simulationTime === b.simulationTime
      ? `${a.actorId}|${a.turnId}`.localeCompare(`${b.actorId}|${b.turnId}`)
      : a.simulationTime - b.simulationTime,
  );

  const allRequests = [];
  const allWakes = [];
  for (const turn of turns) {
    const dayIndex =
      Number.isFinite(turn.simulationTime) && dayLengthMs > 0
        ? Math.floor(turn.simulationTime / dayLengthMs)
        : 0;
    const wakeRequests = turn.requests.map((request) => ({
      ...request,
      actorId: turn.actorId,
      turnId: turn.turnId,
      wakeReason: turn.reasonPrefix,
      wakeReasonFull: turn.reasonFull,
      simulationTime: turn.simulationTime,
      dayIndex,
      source: turn.source,
    }));
    const hasDecision = wakeRequests.some((request) =>
      request.calls.some((call) => call.kind === 'decision'),
    );
    allWakes.push({
      actorId: turn.actorId,
      turnId: turn.turnId,
      reason: turn.reasonPrefix,
      reasonFull: turn.reasonFull,
      simulationTime: turn.simulationTime,
      dayIndex,
      requests: wakeRequests.length,
      hasDecision,
      usageCompletions: turn.usageCompletions,
    });
    allRequests.push(...wakeRequests);
  }

  const totalRequests = allRequests.length;
  const totalToolCalls = allRequests.reduce((sum, request) => sum + request.toolCallCount, 0);
  const classCounts = countBy(allRequests, (request) => request.class);
  const requestClassTable = REQUEST_CLASS_PRIORITY.map((name) => ({
    class: name,
    requests: classCounts.get(name) ?? 0,
    share: round(share(classCounts.get(name) ?? 0, totalRequests)),
  })).filter((row) => row.requests > 0 || row.class !== 'none');
  const strictErrandRequests = allRequests.filter((request) =>
    ERRAND_CLASSES.has(request.class),
  ).length;
  const wideErrandRequests = allWakes
    .filter((wakeEntry) => !wakeEntry.hasDecision)
    .reduce((sum, wakeEntry) => sum + wakeEntry.requests, 0);

  const reasonNames = [...countBy(allWakes, (wakeEntry) => wakeEntry.reason).keys()];
  reasonNames.sort((a, b) => a.localeCompare(b));
  const wakeReasons = reasonNames.map((reason) => {
    const wakes = allWakes.filter((wakeEntry) => wakeEntry.reason === reason);
    const requests = wakes.reduce((sum, wakeEntry) => sum + wakeEntry.requests, 0);
    return {
      reason,
      wakes: wakes.length,
      wakeShare: round(share(wakes.length, allWakes.length)),
      requests,
      requestShare: round(share(requests, totalRequests)),
      decisionWakes: wakes.filter((wakeEntry) => wakeEntry.hasDecision).length,
      noDecisionRequests: wakes
        .filter((wakeEntry) => !wakeEntry.hasDecision)
        .reduce((sum, wakeEntry) => sum + wakeEntry.requests, 0),
    };
  });

  const residents = [...new Set(turns.map((turn) => turn.actorId))].sort();
  const dayIndexes = [...new Set(allWakes.map((wakeEntry) => wakeEntry.dayIndex))].sort(
    (a, b) => a - b,
  );
  const window = simulationWindow(journal.records, turns, dayLengthMs);
  const simulatedDays = window.days;
  const perResidentPerDay = residents.map((actorId) => {
    const days = Object.fromEntries(dayIndexes.map((day) => [day, 0]));
    let total = 0;
    for (const request of allRequests) {
      if (request.actorId !== actorId) continue;
      days[request.dayIndex] = (days[request.dayIndex] ?? 0) + 1;
      total += 1;
    }
    return {
      actorId,
      days,
      total,
      perSimulatedDay: round(total / Math.max(1, simulatedDays)),
    };
  });

  const usageCompletions = turns.reduce(
    (sum, turn) => sum + (Number.isFinite(turn.usageCompletions) ? turn.usageCompletions : 0),
    0,
  );
  const usageMismatches = turns
    .filter(
      (turn) =>
        Number.isFinite(turn.usageCompletions) && turn.usageCompletions !== turn.requests.length,
    )
    .map((turn) => ({
      actorId: turn.actorId,
      turnId: turn.turnId,
      usageCompletions: turn.usageCompletions,
      observedRequests: turn.requests.length,
    }));

  const unknownCapabilities = {};
  for (const request of allRequests)
    for (const call of request.calls)
      if (!call.known)
        unknownCapabilities[call.capability] = (unknownCapabilities[call.capability] ?? 0) + 1;

  const activityCompleted = wakeReasons.find((entry) => entry.reason === 'activity-completed');
  const stage2 = collectStage2Metrics(journal.records, manifest);
  stage2.toolCalls = collectStage2ToolCalls(allRequests);
  const analysis = {
    schemaVersion: BRAIN_CALL_MIX_SCHEMA_VERSION,
    ruleVersion: BRAIN_CALL_MIX_RULE_VERSION,
    stage1SchemaVersion: BRAIN_CALL_MIX_STAGE1_SCHEMA_VERSION,
    town: basename(root),
    root,
    source: {
      journal: {
        segments: journal.segments.length,
        activeRecords: journal.activeRecords,
        inputRecords: journal.inputRecords,
        records: journal.records.length,
        duplicateSequences: journal.duplicateSequences,
        firstSequence: journal.firstSequence,
        lastSequence: journal.lastSequence,
        hashChain: 'ok',
        warnings: [],
      },
      manifest: {
        schemaVersion: manifest.schemaVersion,
        simulationId: manifest.simulationId,
        seed: manifest.seed,
        runProfile: manifest.runProfile,
        mode: manifest.mode,
        residentCount: manifest.residentCount,
        provenance: manifest.provenance,
        provenanceEntries: Object.keys(manifest.provenance).length,
        policyKeys: manifest.policyKeys,
        worldPolicyKeys: manifest.worldPolicyKeys,
        dayLengthMs: manifest.dayLengthMs,
        dayLengthSource: manifest.dayLengthSource,
      },
      traces: {
        agentTurns: turns.filter((turn) => turn.source === 'agent').length,
        opencodeTraces: openCodeFiles,
        opencodeTurnsUsed: turns.filter((turn) => turn.source.startsWith('opencode')).length,
        duplicateTurnIds,
        usageCompletions,
        observedRequests: totalRequests,
        usageMismatches,
      },
      window,
      residents,
    },
    totals: {
      wakes: allWakes.length,
      requests: totalRequests,
      toolCalls: totalToolCalls,
      decisionWakes: allWakes.filter((wakeEntry) => wakeEntry.hasDecision).length,
      noDecisionWakes: allWakes.filter((wakeEntry) => !wakeEntry.hasDecision).length,
      activityCompletedWakes: activityCompleted?.wakes ?? 0,
      activityCompletedWakeShare: activityCompleted?.wakeShare ?? 0,
      requestsPerResidentPerDay: requestsPerResidentPerDay(
        totalRequests,
        residents.length,
        simulatedDays,
      ),
    },
    requestClasses: requestClassTable,
    strictErrand: {
      requests: strictErrandRequests,
      share: round(share(strictErrandRequests, totalRequests)),
    },
    wideErrand: {
      requests: wideErrandRequests,
      share: round(share(wideErrandRequests, totalRequests)),
    },
    wakeReasons,
    perResidentPerDay,
    delegatedSteps: delegatedSteps(journal.records),
    stage2,
    unknownCapabilities,
    notes: {
      classification: 'heuristic',
      evidence: 'see PAPER_ALIGNMENT_MATRIX',
      strictDefinition: 'requests whose highest call class is errand-*',
      wideDefinition: 'all requests inside wakes with no decision call',
      dayBucket: 'whole wake counted on floor(turn.startedAt / dayLengthMs)',
      revisionRule: 'same-capability retry within one wake after a version/revision rejection',
      routineRule:
        'eat/sleep/consume always; work/study/gather/start only when key arguments repeat in the wake',
    },
  };
  const markdown = renderMarkdown(analysis);
  return { analysis, markdown };
}

// ---------------------------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------------------------

function percent(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function renderStage2Markdown(stage2) {
  const lines = [];
  const enabled =
    stage2.enabledPolicies.length === 0
      ? 'none recorded in the manifest (stage 2 off, or an older manifest)'
      : stage2.enabledPolicies
          .map(
            (key) =>
              `${key}${stage2.policyVersions[key] ? ` (${stage2.policyVersions[key]})` : ''}`,
          )
          .join(', ');
  const faceToFace = stage2.faceToFace;
  const clinic = stage2.clinic;
  const reviews = stage2.reviews;
  const follow = stage2.follow;
  const household = stage2.household;
  const toolCalls = stage2.toolCalls;

  lines.push('## Stage 2 — human life and society (committed facts only)');
  lines.push('');
  lines.push(`- Enabled policies: ${enabled}`);
  lines.push(
    `- Face to face vs remote DM: ${faceToFace.inPerson} in-person / ${faceToFace.directMessages} DM = **${percent(
      faceToFace.inPersonShare,
    )}** (roadmap observation line ≥ ${percent(faceToFace.observationThreshold)}: ${
      faceToFace.thresholdMet ? 'met' : 'not met'
    })`,
  );
  lines.push(
    `- Clinic: ${clinic.treatmentCharges} treatment charge(s), revenue ${clinic.revenue}, ${clinic.patients} patient(s); illness started ${clinic.illnessStarted} / ended ${clinic.illnessEnded}${
      clinic.otherIllnessEvents > 0 ? ` / other ${clinic.otherIllnessEvents}` : ''
    }`,
  );
  lines.push(
    `- Reviews: ${reviews.total} total (unified ${reviews.unifiedTotal}, legacy market-street ${reviews.legacyMarketStreetTotal}); order facts ${reviews.orderFacts}, non-order facts ${reviews.nonOrderFacts}${
      reviews.unknownFactKind > 0 ? `, unknown fact kind ${reviews.unknownFactKind}` : ''
    }; replies ${reviews.replies}`,
  );
  lines.push('');
  lines.push('  | fact kind | reviews |');
  lines.push('  | --- | ---: |');
  for (const [kind, count] of Object.entries(reviews.byFactKind)) {
    if (kind === 'unknown' && count === 0) continue;
    lines.push(`  | ${kind} | ${count} |`);
  }
  lines.push(
    `- Follow: ${follow.edgeOperations} edge operation(s) (${follow.follows} follow, ${follow.unfollows} unfollow)`,
  );
  lines.push(
    `- Household: ${household.registrations} registration(s), ${household.terminations} termination(s), ${household.costShareSettlements} cost-share execution(s), ${household.successionTriggers} succession trigger(s)`,
  );
  if (toolCalls.totalCalls === 0) {
    lines.push('- Stage 2 tool calls: none observed');
  } else {
    const groups = Object.entries(toolCalls.groups)
      .filter(([, entry]) => entry.calls > 0)
      .map(
        ([group, entry]) => `${group} ${entry.calls} (${entry.reads} read, ${entry.writes} write)`,
      );
    lines.push(`- Stage 2 tool calls: ${toolCalls.totalCalls} total — ${groups.join('; ')}`);
  }
  if (stage2.legacy.stochasticIllnessPhysiologyEvents > 0)
    lines.push(
      `- Legacy note: ${stage2.legacy.stochasticIllnessPhysiologyEvents} stage 1 \`stochastic-illness\` physiology event(s) are not counted as the stage 2 illness lifecycle`,
    );
  lines.push('');
  return lines;
}

function renderMarkdown(analysis) {
  const { source, totals, requestClasses, strictErrand, wideErrand, wakeReasons, stage2 } =
    analysis;
  const lines = [];
  lines.push(`# Brain call mix — ${analysis.town}`);
  lines.push('');
  lines.push('> `脚本` 统计，分类是启发式，证据等级见 `PAPER_ALIGNMENT_MATRIX`.');
  lines.push('');
  lines.push(
    `- Rule: \`${analysis.ruleVersion}\` (stage 1 schema \`${analysis.stage1SchemaVersion}\` fields kept verbatim)`,
  );
  lines.push(
    `- Journal: ${source.journal.records} records (seq ${source.journal.firstSequence}–${source.journal.lastSequence}), ${source.journal.segments} sealed segment(s), ${source.journal.duplicateSequences} duplicate(s) deduplicated, hash chain **ok**`,
  );
  lines.push(
    `- Manifest: profile \`${source.manifest.runProfile ?? '—'}\`, mode \`${source.manifest.mode ?? '—'}\`, ${source.manifest.provenanceEntries} provenance entries, day ${source.manifest.dayLengthMs} ms (${source.manifest.dayLengthSource})`,
  );
  lines.push(
    `- Window: ${source.window.hours} simulated hours ≈ ${source.window.days} days; ${source.residents.length} residents`,
  );
  lines.push(
    `- Traces: ${source.traces.agentTurns} native turn(s), ${source.traces.opencodeTraces} OpenCode trace(s), ${source.traces.usageCompletions} usage.completions vs ${source.traces.observedRequests} observed request(s)`,
  );
  if (source.traces.usageMismatches.length > 0)
    lines.push(
      `- Usage mismatch: ${source.traces.usageMismatches.length} turn(s) (see JSON \`source.traces.usageMismatches\`)`,
    );
  lines.push('');
  lines.push('## Totals');
  lines.push('');
  lines.push(`- Wakes: ${totals.wakes}`);
  lines.push(`- Model requests: ${totals.requests}`);
  lines.push(`- Tool calls: ${totals.toolCalls}`);
  lines.push(
    `- Wakes with a decision call: ${totals.decisionWakes} (${percent(
      totals.wakes === 0 ? 0 : totals.decisionWakes / totals.wakes,
    )})`,
  );
  lines.push(
    `- Requests per resident per simulated day: ${
      totals.requestsPerResidentPerDay === null ? '—' : totals.requestsPerResidentPerDay.toFixed(3)
    }`,
  );
  lines.push(
    `- \`activity-completed\` wakes: ${totals.activityCompletedWakes} (${percent(
      totals.activityCompletedWakeShare,
    )})`,
  );
  lines.push('');
  lines.push('## Request classes (highest call class)');
  lines.push('');
  lines.push('| class | requests | share |');
  lines.push('| --- | ---: | ---: |');
  for (const row of requestClasses)
    lines.push(`| ${row.class} | ${row.requests} | ${percent(row.share)} |`);
  lines.push('');
  lines.push('## Strict and wide errand shares');
  lines.push('');
  lines.push(
    `- Strict (\`errand-*\` request / all requests): ${strictErrand.requests} / ${totals.requests} = **${percent(
      strictErrand.share,
    )}**`,
  );
  lines.push(
    `- Wide (requests in wakes with no decision): ${wideErrand.requests} / ${totals.requests} = **${percent(
      wideErrand.share,
    )}**`,
  );
  lines.push('');
  lines.push('## Wakes and requests by wake-reason prefix');
  lines.push('');
  lines.push(
    '| reason | wakes | wake share | requests | request share | decision wakes | no-decision requests |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const row of wakeReasons)
    lines.push(
      `| ${row.reason} | ${row.wakes} | ${percent(row.wakeShare)} | ${row.requests} | ${percent(
        row.requestShare,
      )} | ${row.decisionWakes} | ${row.noDecisionRequests} |`,
    );
  lines.push('');
  lines.push('## Requests per resident per simulated day');
  lines.push('');
  const days = [...new Set(analysis.perResidentPerDay.flatMap((row) => Object.keys(row.days)))]
    .map(Number)
    .sort((a, b) => a - b);
  lines.push(`| resident | ${days.map((day) => `day ${day}`).join(' | ')} | total | per day |`);
  lines.push(`| --- | ${days.map(() => '---:').join(' | ')} | ---: | ---: |`);
  for (const row of analysis.perResidentPerDay)
    lines.push(
      `| ${row.actorId} | ${days.map((day) => row.days[day] ?? 0).join(' | ')} | ${row.total} | ${row.perSimulatedDay.toFixed(2)} |`,
    );
  lines.push('');
  lines.push('## Delegated body / inertia / plan steps');
  lines.push('');
  lines.push('| prefix | commits | distinct requests | residents |');
  lines.push('| --- | ---: | ---: | ---: |');
  for (const name of ['body', 'routine', 'plan']) {
    const row = analysis.delegatedSteps[name];
    lines.push(`| ${row.prefix} | ${row.commits} | ${row.requests} | ${row.residents.length} |`);
  }
  lines.push('');
  lines.push(...renderStage2Markdown(stage2));
  const unknown = Object.entries(analysis.unknownCapabilities);
  if (unknown.length > 0) {
    lines.push('## Unknown capabilities (classified as decision unless a read suffix matched)');
    lines.push('');
    for (const [capability, count] of unknown.sort((a, b) => b[1] - a[1]))
      lines.push(`- \`${capability}\`: ${count}`);
    lines.push('');
  }
  lines.push('## Definitions');
  lines.push('');
  lines.push(`- Day bucket: ${analysis.notes.dayBucket}`);
  lines.push(`- Revision: ${analysis.notes.revisionRule}`);
  lines.push(`- Routine: ${analysis.notes.routineRule}`);
  lines.push(`- Strict: ${analysis.notes.strictDefinition}`);
  lines.push(`- Wide: ${analysis.notes.wideDefinition}`);
  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

const USAGE = `Usage: node scripts/brain-call-mix.mjs <town-dir> [--markdown] [--json] [--out <path>] [--help]

Read-only statistics of resident model calls. The town directory is never modified.
  --markdown   print Markdown (default)
  --json       print JSON
  --json --markdown
               print one JSON envelope { analysis, markdown }
  --out <path> also write the selected text to <path>
`;

function parseArgs(argv) {
  const options = { root: null, json: false, markdown: false, out: null, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    else if (arg === '--markdown') options.markdown = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--out') {
      index += 1;
      if (index >= argv.length || argv[index].startsWith('-'))
        throw new Error('--out requires a path');
      options.out = argv[index];
    } else if (arg.startsWith('-')) throw new Error(`unknown option: ${arg}`);
    else if (options.root === null) options.root = arg;
    else throw new Error(`unexpected argument: ${arg}`);
  }
  if (!options.help && options.root === null) throw new Error('town directory is required');
  return options;
}

function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`brain-call-mix: ${error instanceof Error ? error.message : error}`);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  try {
    const { analysis, markdown } = analyzeTown(options.root);
    let output;
    if (options.json && options.markdown) output = JSON.stringify({ analysis, markdown }, null, 2);
    else if (options.json) output = JSON.stringify(analysis, null, 2);
    else output = markdown;
    console.log(output);
    if (options.out !== null) writeFileSync(options.out, `${output}\n`);
  } catch (error) {
    console.error(`brain-call-mix: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) main();

export { main, parseArgs, renderMarkdown, stableJson, digest, WAKE_REASON_PREFIX };
