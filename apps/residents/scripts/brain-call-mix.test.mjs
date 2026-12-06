// Synthetic fixtures only: no town data, credentials or resident text from a real run. The files
// below are generated in a temporary directory and labelled `synthetic` in manifest provenance so
// nobody mistakes them for evidence.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { afterAll, expect, test } from 'vitest';
import {
  BRAIN_CALL_MIX_RULE_VERSION,
  analyzeTown,
  readAndVerifyJournal,
  stableJson,
  digest,
} from './brain-call-mix.mjs';

const scriptPath = fileURLToPath(new URL('./brain-call-mix.mjs', import.meta.url));
const roots = [];

function temporaryRoot(label) {
  const root = mkdtempSync(join(tmpdir(), `brain-call-mix-synthetic-${label}-`));
  roots.push(root);
  return root;
}

function makeJournal(sequences, { breakChainAt = null } = {}) {
  let previousHash = '0'.repeat(64);
  return sequences.map(({ sequence, body }) => {
    const record = {
      schemaVersion: 'open-society-v1',
      sequence,
      previousHash: sequence === breakChainAt ? 'f'.repeat(64) : previousHash,
      ...body,
    };
    const hash = digest(record);
    previousHash = hash;
    return { ...record, hash };
  });
}

function turnStarted(sequence, actorId, turnId, reason, startedAt) {
  return {
    sequence,
    body: {
      actorId,
      at: startedAt,
      capability: 'turn.started',
      requestId: turnId,
      result: {
        data: { actorId, id: turnId, reason, startedAt, status: 'running' },
        ok: true,
        simulationTime: startedAt,
      },
      turns: [{ actorId, id: turnId, reason, startedAt, status: 'running' }],
    },
  };
}

function residentCommit(sequence, actorId, requestId, capability, at) {
  return {
    sequence,
    body: {
      actorId,
      at,
      capability,
      requestId,
      result: { data: { ok: true }, ok: true, simulationTime: at },
    },
  };
}

function assistant(calls = []) {
  return {
    role: 'assistant',
    content: null,
    toolCalls: calls.map((call, index) => ({
      id: `call-${call.id ?? index}`,
      name: call.tool ?? call.capability ?? 'unknown',
      arguments: JSON.stringify(call.arguments ?? {}),
    })),
  };
}

function toolResult(call, { ok = true, output = '{"ok":true}' } = {}) {
  return {
    role: 'tool',
    callId: `call-${call.id ?? call.capability ?? 'unknown'}`,
    tool: call.tool ?? call.capability ?? 'unknown',
    arguments: JSON.stringify(call.arguments ?? {}),
    capability: call.capability ?? null,
    ok,
    output,
  };
}

const user = (reason, simulationTime) => ({
  role: 'user',
  content: `WAKE: simulationTime ${simulationTime}, town revision 1\nWHY YOU ARE AWAKE NOW: ${reason}\nWHAT CHANGED IN YOUR CONTEXT: synthetic`,
});

function requests(entries) {
  const messages = [];
  let callIndex = 0;
  for (const entry of entries) {
    const calls = (entry.calls ?? []).map((call) => ({ ...call, id: `call-${callIndex++}` }));
    messages.push(assistant(calls));
    for (const call of calls) messages.push(toolResult(call, entry.result));
  }
  return messages;
}

function writeTurn(root, actorId, turnId, simulationTime, reason, entries) {
  const directory = join(root, 'agent', actorId);
  mkdirSync(directory, { recursive: true });
  const messages = [user(reason, simulationTime), ...requests(entries)];
  writeFileSync(
    join(directory, `${turnId}.json`),
    JSON.stringify({
      driver: 'agent',
      actorId,
      turnId,
      startedAt: '2026-12-06T00:00:00.000Z',
      usage: { completions: entries.length },
      messages,
    }),
  );
}

function writeOpenCodeTurn(root, actorId, turnId, task, reason, events) {
  const directory = join(root, 'opencode', actorId);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, `${turnId}.json`),
    JSON.stringify({ driver: 'opencode', actorId, turnId, task, reason, events }),
  );
}

function writeManifest(root) {
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 'open-society-v1',
      simulationId: 'synthetic-brain-call-mix',
      seed: 'synthetic',
      provenance: {
        runProfile: 'synthetic-brain-call-mix-v1',
        mode: 'synthetic',
        syntheticFixture: 'synthetic-brain-call-mix-v1',
      },
      rhythm: { dayLengthMs: 86_400_000 },
      worldPolicies: { calendar: { dayLengthMs: 86_400_000 } },
      residents: [{ actorId: 'resident-a' }, { actorId: 'resident-b' }, { actorId: 'resident-c' }],
    }),
  );
}

function writeFixture(root, { breakChainAt = null } = {}) {
  writeManifest(root);
  const records = makeJournal(
    [
      turnStarted(1, 'resident-a', 'turn-10-resident-a', 'activity-completed', 1_000),
      turnStarted(2, 'resident-b', 'turn-20-resident-b', 'free-activity', 90_000_000),
      turnStarted(3, 'resident-b', 'turn-30-resident-b', 'scheduled-wake', 180_000_000),
      turnStarted(4, 'resident-c', 'turn-40-resident-c', 'message', 2_000),
      residentCommit(5, 'resident-a', 'body-1', 'world.move', 3_000),
      residentCommit(6, 'resident-a', 'body-1-progress', 'plan.progressed', 4_000),
      residentCommit(7, 'resident-a', 'routine-1', 'world.work', 5_000),
      residentCommit(8, 'resident-b', 'plan-1', 'world.move', 6_000),
      residentCommit(9, 'resident-b', 'plan-1-progress', 'plan.progressed', 7_000),
      residentCommit(10, 'city-services', 'body-system', 'world.move', 8_000),
    ],
    { breakChainAt },
  );

  const segmentCount = 5;
  mkdirSync(join(root, 'journal-segments'), { recursive: true });
  writeFileSync(
    join(root, 'journal-segments', `000000000001-${String(segmentCount).padStart(12, '0')}.jsonl`),
    `${records
      .slice(0, segmentCount)
      .map((record) => stableJson(record))
      .join('\n')}\n`,
  );
  // The active journal starts with an identical duplicate of the last sealed record; it must be
  // deduplicated, not counted twice and not rejected.
  writeFileSync(
    join(root, 'journal.jsonl'),
    `${[records[segmentCount - 1], ...records.slice(segmentCount)]
      .map((record) => stableJson(record))
      .join('\n')}\n`,
  );

  const ordersFailure = {
    capability: 'orders.accept',
    arguments: { id: 'order-1', expectedRevision: 1 },
  };
  const ordersRetry = {
    capability: 'orders.accept',
    arguments: { id: 'order-1', expectedRevision: 2 },
  };
  writeTurn(root, 'resident-a', 'turn-10-resident-a', 1_000, 'activity-completed', [
    { calls: [{ capability: 'messages.send', arguments: { to: 'resident-b', text: 'hello' } }] },
    { calls: [{ capability: 'world.move', arguments: { locationId: 'school' } }] },
    { calls: [{ capability: 'stocks.withdraw', arguments: { id: 'stock-1' } }] },
    {
      calls: [ordersFailure],
      result: { ok: false, output: 'revision-conflict: expectedRevision 1' },
    },
    { calls: [ordersRetry] },
    { calls: [{ capability: 'schedule.plan', arguments: { steps: [] } }] },
    {
      calls: [
        { capability: 'world.observe', arguments: { view: 'locations' } },
        { capability: 'world.move', arguments: { locationId: 'market' } },
      ],
    },
    { calls: [{ capability: 'cognition.update', arguments: { text: 'note' } }] },
    { calls: [{ capability: 'schedule.wait', arguments: { until: 10 } }] },
    { calls: [{ capability: 'world.eat', arguments: { items: { Bread: 1 } } }] },
    {
      calls: [
        { capability: 'world.work', arguments: { occupationName: 'Cleaner', laborSeconds: 1800 } },
      ],
    },
    {
      calls: [
        { capability: 'world.work', arguments: { occupationName: 'Cleaner', laborSeconds: 1800 } },
      ],
    },
    {},
    {
      calls: [
        { capability: 'schedule.plan', arguments: { steps: [] } },
        { capability: 'messages.send', arguments: { to: 'resident-c', text: 'hi' } },
      ],
    },
    {
      calls: [
        { capability: 'cognition.update', arguments: { text: 'note' } },
        { capability: 'schedule.wait', arguments: { until: 20 } },
      ],
    },
    {
      calls: [
        { capability: 'stocks.deposit', arguments: { id: 'stock-1' } },
        { capability: 'world.move', arguments: { locationId: 'home' } },
      ],
    },
    { calls: [{ capability: 'files.read', arguments: { spaceId: 's', path: 'p' } }] },
    {
      calls: [
        {
          capability: null,
          tool: 'town',
          arguments: { command: 'files update', args: { path: 'p', content: 'c' } },
        },
      ],
    },
    {
      calls: [
        {
          capability: null,
          tool: 'town',
          arguments: { command: 'governance', args: {} },
        },
      ],
    },
    {
      calls: [
        {
          capability: null,
          tool: 'town',
          arguments: { command: 'files update', args: {} },
        },
      ],
    },
    { calls: [{ capability: null, tool: 'read_guide', arguments: {} }] },
    { calls: [{ capability: null, tool: 'life_sleep', arguments: { hours: 8 } }] },
    {
      calls: [ordersFailure],
      result: { ok: false, output: 'revision-conflict: expectedRevision 1' },
    },
    { calls: [ordersRetry] },
  ]);

  writeTurn(root, 'resident-b', 'turn-20-resident-b', 90_000_000, 'free-activity', [
    { calls: [{ capability: 'world.observe', arguments: { view: 'rules' } }] },
    {},
  ]);
  writeTurn(root, 'resident-b', 'turn-30-resident-b', 180_000_000, 'scheduled-wake', [
    {
      calls: [
        { capability: 'schedule.plan', arguments: { steps: [] } },
        { capability: 'messages.send', arguments: { to: 'resident-a', text: 'hi' } },
      ],
    },
    { calls: [{ capability: 'files.read', arguments: { spaceId: 's', path: 'p' } }] },
  ]);

  writeOpenCodeTurn(root, 'resident-c', 'turn-40-resident-c', 'free-activity', 'message', [
    { type: 'step_start' },
    {
      type: 'tool_use',
      part: {
        tool: 'travel_go',
        state: { status: 'completed', input: { locationId: 'school' }, output: '{}' },
      },
    },
    { type: 'step_finish', part: {} },
    { type: 'step_start' },
    { type: 'step_finish', part: {} },
    { type: 'step_start' },
    {
      type: 'tool_use',
      part: {
        tool: 'messages_send',
        state: { status: 'completed', input: { to: 'resident-a', text: 'hi' }, output: '{}' },
      },
    },
    { type: 'step_finish', part: {} },
  ]);
  return { records };
}

afterAll(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function classCount(analysis, name) {
  return analysis.requestClasses.find((row) => row.class === name)?.requests ?? 0;
}

function wakeReason(analysis, name) {
  return analysis.wakeReasons.find((row) => row.reason === name);
}

test('synthetic: classifies every call kind, request highest class and wake-level shares', () => {
  const root = temporaryRoot('accepted');
  writeFixture(root);
  const { analysis, markdown } = analyzeTown(root);

  expect(analysis.ruleVersion).toBe(BRAIN_CALL_MIX_RULE_VERSION);
  expect(analysis.source.journal.hashChain).toBe('ok');
  expect(analysis.source.journal.records).toBe(10);
  expect(analysis.source.journal.duplicateSequences).toBe(1);
  expect(analysis.source.journal.segments).toBe(1);
  expect(analysis.source.traces.agentTurns).toBe(3);
  expect(analysis.source.traces.opencodeTurnsUsed).toBe(1);
  expect(analysis.source.traces.duplicateTurnIds).toEqual([]);
  expect(analysis.source.traces.usageCompletions).toBe(28);
  expect(analysis.source.traces.observedRequests).toBe(31);
  expect(analysis.source.traces.usageMismatches).toEqual([]);

  // 24 native requests in the activity-completed wake + 2 + 2 native + 3 OpenCode.
  expect(analysis.totals.requests).toBe(31);
  expect(analysis.totals.wakes).toBe(4);
  expect(analysis.totals.decisionWakes).toBe(3);
  expect(analysis.totals.noDecisionWakes).toBe(1);
  expect(analysis.totals.activityCompletedWakes).toBe(1);
  expect(analysis.totals.activityCompletedWakeShare).toBe(0.25);

  expect(classCount(analysis, 'decision')).toBe(8);
  expect(classCount(analysis, 'delegate')).toBe(1);
  expect(classCount(analysis, 'errand-move')).toBe(4);
  expect(classCount(analysis, 'errand-fetch')).toBe(1);
  expect(classCount(analysis, 'errand-revision')).toBe(2);
  expect(classCount(analysis, 'errand-routine')).toBe(3);
  expect(classCount(analysis, 'lookup')).toBe(6);
  expect(classCount(analysis, 'notes')).toBe(2);
  expect(classCount(analysis, 'wait')).toBe(1);
  expect(classCount(analysis, 'none')).toBe(3);

  expect(analysis.strictErrand).toEqual({ requests: 10, share: 0.3226 });
  // Only the free-activity wake has no decision; both of its requests are wide.
  expect(analysis.wideErrand).toEqual({ requests: 2, share: 0.0645 });

  expect(wakeReason(analysis, 'activity-completed')).toMatchObject({
    wakes: 1,
    wakeShare: 0.25,
    requests: 24,
    requestShare: 0.7742,
    decisionWakes: 1,
    noDecisionRequests: 0,
  });
  expect(wakeReason(analysis, 'free-activity')).toMatchObject({
    wakes: 1,
    requests: 2,
    decisionWakes: 0,
    noDecisionRequests: 2,
  });
  expect(wakeReason(analysis, 'scheduled-wake')).toMatchObject({ wakes: 1, requests: 2 });
  expect(wakeReason(analysis, 'message')).toMatchObject({ wakes: 1, requests: 3 });

  expect(markdown).toContain('`脚本` 统计，分类是启发式，证据等级见 `PAPER_ALIGNMENT_MATRIX`.');
  expect(markdown).toContain('**32.3%**');
});

test('synthetic: counts body/routine/plan resident submissions without system actors', () => {
  const root = temporaryRoot('delegated');
  writeFixture(root);
  const { analysis } = analyzeTown(root);

  expect(analysis.delegatedSteps.body).toMatchObject({
    commits: 2,
    requests: 1,
    residents: ['resident-a'],
  });
  expect(analysis.delegatedSteps.routine).toMatchObject({
    commits: 1,
    requests: 1,
    residents: ['resident-a'],
  });
  expect(analysis.delegatedSteps.plan).toMatchObject({
    commits: 2,
    requests: 1,
    residents: ['resident-b'],
  });
});

test('synthetic: per-resident per-day matrix uses the simulation clock', () => {
  const root = temporaryRoot('days');
  writeFixture(root);
  const { analysis } = analyzeTown(root);
  const byActor = Object.fromEntries(analysis.perResidentPerDay.map((row) => [row.actorId, row]));
  expect(byActor['resident-a']).toMatchObject({ total: 24, days: { 0: 24 } });
  expect(byActor['resident-b']).toMatchObject({ total: 4, days: { 1: 2, 2: 2 } });
  expect(byActor['resident-c']).toMatchObject({ total: 3, days: { 0: 3 } });
});

test('synthetic: a hash-chain break exits non-zero through the CLI', () => {
  const root = temporaryRoot('broken-chain');
  writeFixture(root, { breakChainAt: 6 });
  expect(() => readAndVerifyJournal(root)).toThrow(/breaks the chain/);
  const run = spawnSync(process.execPath, [scriptPath, root, '--json'], { encoding: 'utf8' });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain('brain-call-mix:');
  expect(run.stderr).toContain('breaks the chain');
});

test('synthetic: a tampered record hash exits non-zero through the CLI', () => {
  const root = temporaryRoot('tampered');
  writeFixture(root);
  const path = join(root, 'journal.jsonl');
  const lines = readFileSync(path, 'utf8').trim().split('\n');
  const record = JSON.parse(lines[lines.length - 1]);
  record.at += 1;
  lines[lines.length - 1] = stableJson(record);
  writeFileSync(path, `${lines.join('\n')}\n`);
  const run = spawnSync(process.execPath, [scriptPath, root, '--json'], { encoding: 'utf8' });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain('hash mismatch');
});

test('synthetic: JSON and Markdown CLI paths agree', () => {
  const root = temporaryRoot('cli');
  writeFixture(root);
  const jsonRun = spawnSync(process.execPath, [scriptPath, root, '--json'], { encoding: 'utf8' });
  expect(jsonRun.status).toBe(0);
  const parsed = JSON.parse(jsonRun.stdout);
  expect(parsed.totals.requests).toBe(31);
  expect(parsed.source.journal.hashChain).toBe('ok');
  const markdownRun = spawnSync(process.execPath, [scriptPath, root, '--markdown'], {
    encoding: 'utf8',
  });
  expect(markdownRun.status).toBe(0);
  expect(markdownRun.stdout).toContain('# Brain call mix');
  const bothRun = spawnSync(process.execPath, [scriptPath, root, '--json', '--markdown'], {
    encoding: 'utf8',
  });
  expect(bothRun.status).toBe(0);
  const envelope = JSON.parse(bothRun.stdout);
  expect(envelope.analysis.totals.requests).toBe(31);
  expect(envelope.markdown).toContain('PAPER_ALIGNMENT_MATRIX');
});
