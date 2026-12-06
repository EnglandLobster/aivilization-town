#!/usr/bin/env node
/**
 * `brain-call-mix-v1` — read-only structural statistics of resident model calls in one town.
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

export const BRAIN_CALL_MIX_RULE_VERSION = 'brain-call-mix-v1';
export const BRAIN_CALL_MIX_SCHEMA_VERSION = 'brain-call-mix-v1';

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
};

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

function capabilityFromTool(tool, args) {
  const normalized = normalizeCapabilityName(tool);
  if (TOOL_NAME_ALIASES[normalized] !== undefined) {
    const alias = TOOL_NAME_ALIASES[normalized];
    return alias === 'lookup.help'
      ? { capability: '', forceLookup: true }
      : { capability: alias, forceLookup: false };
  }
  if (normalized === 'town') return capabilityFromTownCall(args);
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
  return {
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
      const resolved = capabilityFromTool(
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
  const analysis = {
    schemaVersion: BRAIN_CALL_MIX_SCHEMA_VERSION,
    ruleVersion: BRAIN_CALL_MIX_RULE_VERSION,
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
      requestsPerResidentPerDay:
        residents.length === 0
          ? null
          : round(totalRequests / residents.length / Math.max(simulatedDays, 1e-9)),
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

function renderMarkdown(analysis) {
  const { source, totals, requestClasses, strictErrand, wideErrand, wakeReasons } = analysis;
  const lines = [];
  lines.push(`# Brain call mix — ${analysis.town}`);
  lines.push('');
  lines.push('> `脚本` 统计，分类是启发式，证据等级见 `PAPER_ALIGNMENT_MATRIX`.');
  lines.push('');
  lines.push(`- Rule: \`${analysis.ruleVersion}\``);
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
