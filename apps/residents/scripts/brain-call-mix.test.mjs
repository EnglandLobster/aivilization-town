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
  requestsPerResidentPerDay,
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

/**
 * Stage 2 synthetic town: committed events only, labelled synthetic. It deliberately carries one
 * record per family and a capability-only fallback, so both read paths are exercised.
 */
function writeStage2Fixture(root) {
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 'open-society-v1',
      simulationId: 'synthetic-brain-call-mix-stage2',
      seed: 'synthetic',
      provenance: {
        runProfile: 'synthetic-brain-call-mix-stage2-v1',
        mode: 'synthetic',
        syntheticFixture: 'synthetic-brain-call-mix-stage2-v1',
      },
      rhythm: { dayLengthMs: 86_400_000 },
      worldPolicies: { calendar: { dayLengthMs: 86_400_000 } },
      policy: {
        nearby: { policyVersion: 'resident-nearby-v1' },
        mood: { policyVersion: 'resident-mood-v1' },
        cityLedgers: { policyVersion: 'city-apps-v2' },
        attestedReviews: { policyVersion: 'attested-reviews-v1' },
        follow: { policyVersion: 'resident-follow-v1' },
        household: { policyVersion: 'household-registry-v1' },
      },
      residents: [{ actorId: 'resident-a' }, { actorId: 'resident-b' }],
    }),
  );

  const records = makeJournal([
    turnStarted(1, 'resident-a', 'turn-1-resident-a', 'activity-completed', 1_000),
    {
      sequence: 2,
      body: {
        actorId: 'resident-a',
        at: 1_000,
        capability: 'nearby.speak',
        requestId: 'body-stage2-speech',
        informationEvents: [
          {
            id: 'msg-1',
            type: 'MessageSent',
            message: {
              id: 'msg-1',
              senderId: 'resident-a',
              recipientId: 'resident-c',
              sentAt: 900,
            },
          },
          {
            id: 'msg-2',
            type: 'MessageSent',
            message: {
              id: 'msg-2',
              senderId: 'resident-b',
              recipientId: 'resident-a',
              sentAt: 910,
            },
          },
          {
            id: 'msg-3',
            type: 'MessageSent',
            message: {
              id: 'msg-3',
              senderId: 'resident-a',
              recipientId: 'resident-b',
              sentAt: 920,
            },
          },
          {
            id: 'stmt-1',
            type: 'InPersonStatementRecorded',
            statement: {
              id: 'stmt-1',
              speakerId: 'resident-a',
              recipientIds: ['resident-b'],
              locationId: 'plaza',
              at: 930,
              chars: 12,
            },
          },
          {
            // The other supported shape: a MessageSent fact carrying the place it was said at.
            id: 'msg-4',
            type: 'MessageSent',
            message: {
              id: 'msg-4',
              senderId: 'resident-b',
              recipientId: 'resident-a',
              sentAt: 940,
              locationId: 'plaza',
            },
          },
        ],
      },
    },
    {
      sequence: 3,
      body: {
        actorId: 'resident-a',
        at: 1_100,
        capability: 'world.treat',
        requestId: 'body-stage2-clinic',
        worldEvents: [
          {
            id: 'med-1',
            type: 'MedicalTreatmentCharged',
            payload: {
              agentId: 'resident-a',
              amount: 12.5,
              previousBalance: 100,
              nextBalance: 87.5,
              reason: 'clinic',
            },
          },
          {
            id: 'med-2',
            type: 'MedicalTreatmentCharged',
            payload: {
              agentId: 'resident-b',
              amount: 7.5,
              previousBalance: 50,
              nextBalance: 42.5,
              reason: 'clinic',
            },
          },
          {
            id: 'care-1',
            type: 'MedicalTreatmentCharged',
            payload: {
              agentId: 'resident-a',
              beneficiaryId: 'resident-b',
              amount: 3,
              previousBalance: 100,
              nextBalance: 97,
              reason: 'household-care-payment',
            },
          },
          {
            id: 'public-care-1',
            type: 'PublicCareCharged',
            payload: {
              agentId: 'resident-a',
              quote: { totalMicros: 2_500_000 },
              transactions: [],
            },
          },
          {
            id: 'facility-care-1',
            type: 'PremisesFacilityUsePaid',
            payload: {
              userId: 'resident-a',
              station: 'careStations',
              amount: 1.5,
            },
          },
          {
            id: 'ill-1',
            type: 'ResidentIllnessStarted',
            payload: { agentId: 'resident-a', status: 'started', reason: 'overwork' },
          },
          {
            id: 'ill-2',
            type: 'ResidentIllnessStarted',
            payload: { agentId: 'resident-b', reason: 'stress' },
          },
          {
            id: 'ill-3',
            type: 'ResidentIllnessEnded',
            payload: { agentId: 'resident-a', status: 'recovered' },
          },
          {
            id: 'phys-1',
            type: 'PhysiologyChanged',
            payload: { agentId: 'resident-b', reason: 'stochastic-illness' },
          },
        ],
      },
    },
    {
      sequence: 4,
      body: {
        actorId: 'resident-a',
        at: 1_200,
        capability: 'reviews.attach',
        requestId: 'body-stage2-reviews',
        informationEvents: [
          {
            id: 'rev-1',
            type: 'AttestedReviewAttached',
            review: {
              id: 'rev-1',
              fact: { kind: 'order', sourceId: 'order-1' },
              authorId: 'resident-a',
              subjectId: 'resident-b',
            },
          },
          {
            id: 'rev-2',
            type: 'AttestedReviewAttached',
            review: {
              id: 'rev-2',
              fact: { kind: 'medical', sourceId: 'med-1' },
              authorId: 'resident-a',
              subjectId: 'resident-b',
            },
          },
          {
            id: 'rev-3',
            type: 'AttestedReviewAttached',
            review: {
              id: 'rev-3',
              fact: { kind: 'employment', sourceId: 'job-1' },
              authorId: 'resident-b',
              subjectId: 'resident-a',
            },
          },
          {
            id: 'rev-reply-1',
            type: 'AttestedReviewReplied',
            reply: { reviewId: 'rev-1', authorId: 'resident-b' },
          },
        ],
      },
    },
    {
      sequence: 5,
      body: {
        actorId: 'resident-a',
        at: 1_300,
        capability: 'follow.add',
        requestId: 'body-stage2-follow',
        informationEvents: [
          {
            id: 'follow-1',
            type: 'FollowEdgeAdded',
            payload: { followerId: 'resident-a', followedId: 'resident-b' },
          },
          {
            id: 'follow-2',
            type: 'FollowEdgeAdded',
            payload: { followerId: 'resident-b', followedId: 'resident-a' },
          },
          {
            id: 'follow-3',
            type: 'FollowEdgeRemoved',
            payload: { followerId: 'resident-b', followedId: 'resident-a' },
          },
        ],
      },
    },
    {
      sequence: 6,
      body: {
        actorId: 'resident-a',
        at: 1_400,
        capability: 'household.accept',
        requestId: 'body-stage2-household',
        informationEvents: [
          {
            id: 'hh-1',
            type: 'HouseholdRegistered',
            payload: { householdId: 'hh-1', memberIds: ['resident-a', 'resident-b'] },
          },
          {
            id: 'hh-2',
            type: 'HouseholdEnded',
            payload: { householdId: 'hh-1', endedBy: 'resident-b' },
          },
          {
            id: 'hh-3',
            type: 'HouseholdCostShareSettled',
            payload: { householdId: 'hh-1', amount: 2.5 },
          },
          {
            id: 'hh-4',
            type: 'HouseholdSuccessionApplied',
            payload: { householdId: 'hh-1', basis: 'partner' },
          },
        ],
      },
    },
    {
      sequence: 7,
      body: {
        actorId: 'resident-a',
        at: 1_500,
        capability: 'orders.review',
        requestId: 'legacy-review-1',
        result: { data: { id: 'legacy-review-1', orderId: 'order-2', stars: 4 }, ok: true },
      },
    },
    {
      sequence: 8,
      body: {
        actorId: 'resident-b',
        at: 1_600,
        capability: 'orders.reply',
        requestId: 'legacy-reply-1',
        result: { data: { reviewId: 'legacy-review-1' }, ok: true },
      },
    },
    {
      sequence: 9,
      body: {
        actorId: 'resident-a',
        at: 1_700,
        capability: 'follow.add',
        requestId: 'capability-only-follow',
      },
    },
    {
      sequence: 10,
      body: {
        actorId: 'resident-b',
        at: 1_800,
        capability: 'household.accept',
        requestId: 'capability-only-household',
      },
    },
    {
      // `orders.review` routed into the unified store: one command, one review, never also a
      // legacy market-street review.
      sequence: 11,
      body: {
        actorId: 'resident-a',
        at: 1_900,
        capability: 'orders.review',
        requestId: 'unified-review-1',
        informationEvents: [
          {
            id: 'rev-4',
            type: 'AttestedReviewAttached',
            review: {
              id: 'rev-4',
              fact: { kind: 'registry', sourceId: 'register-1' },
              authorId: 'resident-a',
              subjectId: 'resident-b',
            },
          },
        ],
      },
    },
  ]);
  writeFileSync(
    join(root, 'journal.jsonl'),
    `${records.map((record) => stableJson(record)).join('\n')}\n`,
  );

  writeTurn(root, 'resident-a', 'turn-1-resident-a', 1_000, 'activity-completed', [
    { calls: [{ capability: 'nearby.look', arguments: { locationId: 'plaza' } }] },
    {
      calls: [{ capability: 'nearby.speak', arguments: { to: ['resident-b'], text: 'hello' } }],
    },
    { calls: [{ capability: 'follow.add', arguments: { residentId: 'resident-b' } }] },
    { calls: [{ capability: 'follow.list', arguments: {} }] },
    {
      calls: [
        {
          capability: 'reviews.attach',
          arguments: { fact: { kind: 'order', sourceId: 'order-1' }, text: 'ok' },
        },
      ],
    },
    { calls: [{ capability: 'reviews.list', arguments: {} }] },
    { calls: [{ capability: 'household.propose', arguments: { residentId: 'resident-b' } }] },
    { calls: [{ capability: 'household.accept', arguments: { id: 'hh-1' } }] },
    { calls: [{ capability: 'household.list', arguments: {} }] },
    { calls: [{ capability: 'cityApps.query', arguments: { app: 'market' } }] },
    { calls: [{ capability: 'cityApps.act', arguments: { app: 'market' } }] },
    { calls: [{ capability: 'cityApps.review', arguments: { app: 'reviews' } }] },
    {
      calls: [
        {
          capability: null,
          tool: 'town',
          arguments: { command: 'nearby speak', args: { to: ['resident-b'] } },
        },
      ],
    },
    {
      calls: [
        {
          capability: null,
          tool: 'town',
          arguments: { command: 'cityApps query', args: { app: 'market' } },
        },
      ],
    },
    {
      calls: [
        {
          capability: null,
          tool: 'town',
          arguments: { command: 'city apps market query', args: { app: 'market' } },
        },
      ],
    },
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

test('synthetic stage 2: face-to-face vs DM, clinic revenue and illness lifecycle', () => {
  const root = temporaryRoot('stage2-clinic');
  writeStage2Fixture(root);
  const { analysis } = analyzeTown(root);

  expect(analysis.ruleVersion).toBe(BRAIN_CALL_MIX_RULE_VERSION);
  expect(analysis.stage1SchemaVersion).toBe('brain-call-mix-v1');
  expect(analysis.stage2.enabledPolicies).toEqual([
    'nearby',
    'mood',
    'cityLedgers',
    'attestedReviews',
    'follow',
    'household',
  ]);
  expect(analysis.stage2.policyVersions).toMatchObject({
    nearby: 'resident-nearby-v1',
    mood: 'resident-mood-v1',
    cityLedgers: 'city-apps-v2',
    attestedReviews: 'attested-reviews-v1',
    follow: 'resident-follow-v1',
    household: 'household-registry-v1',
  });

  expect(analysis.stage2.faceToFace).toMatchObject({
    inPerson: 2,
    directMessages: 3,
    total: 5,
    inPersonShare: 0.4,
    observationThreshold: 0.2,
    thresholdMet: true,
  });
  expect(analysis.stage2.clinic).toEqual({
    treatmentCharges: 4,
    consultations: 2,
    revenue: 24,
    patients: 2,
    illnessStarted: 2,
    illnessEnded: 1,
    otherIllnessEvents: 0,
  });
  // The legacy stochastic illness is a stage 1 physiology effect, not a stage 2 illness event.
  expect(analysis.stage2.legacy.stochasticIllnessPhysiologyEvents).toBe(1);
});

test('synthetic stage 2: reviews by fact kind, follow edges and household primitives', () => {
  const root = temporaryRoot('stage2-society');
  writeStage2Fixture(root);
  const { analysis, markdown } = analyzeTown(root);

  expect(analysis.stage2.reviews).toEqual({
    total: 5,
    unifiedTotal: 4,
    legacyMarketStreetTotal: 1,
    replies: 2,
    orderFacts: 2,
    nonOrderFacts: 3,
    unknownFactKind: 0,
    byFactKind: {
      order: 2,
      employment: 1,
      medical: 1,
      'office-act': 0,
      ruling: 0,
      registry: 1,
      unknown: 0,
    },
  });
  expect(analysis.stage2.follow).toEqual({ follows: 3, unfollows: 1, edgeOperations: 4 });
  expect(analysis.stage2.household).toEqual({
    registrations: 2,
    terminations: 1,
    costShareSettlements: 1,
    successionTriggers: 1,
  });
  expect(markdown).toContain('## Stage 2 — human life and society (committed facts only)');
  expect(markdown).toContain('2 in-person / 3 DM');
  expect(markdown).toContain('non-order facts 3');
});

test('synthetic stage 2: new tool families are classified and never unknown', () => {
  const root = temporaryRoot('stage2-tools');
  writeStage2Fixture(root);
  const { analysis } = analyzeTown(root);

  expect(analysis.stage2.toolCalls.groups).toEqual({
    nearby: { calls: 3, reads: 1, writes: 2 },
    follow: { calls: 2, reads: 1, writes: 1 },
    reviews: { calls: 2, reads: 1, writes: 1 },
    household: { calls: 3, reads: 1, writes: 2 },
    cityApps: { calls: 5, reads: 3, writes: 2 },
  });
  expect(analysis.stage2.toolCalls.totalCalls).toBe(15);
  expect(Object.keys(analysis.unknownCapabilities)).toEqual([]);
});

test('synthetic stage 2: a stage 1 town reports zeros without error', () => {
  const root = temporaryRoot('stage2-absent');
  writeFixture(root);
  const { analysis, markdown } = analyzeTown(root);

  expect(analysis.stage2.enabledPolicies).toEqual([]);
  expect(analysis.stage2.faceToFace).toMatchObject({
    inPerson: 0,
    directMessages: 0,
    total: 0,
    inPersonShare: 0,
    thresholdMet: false,
  });
  expect(analysis.stage2.clinic.treatmentCharges).toBe(0);
  expect(analysis.stage2.clinic.revenue).toBe(0);
  expect(analysis.stage2.reviews.total).toBe(0);
  expect(analysis.stage2.reviews.nonOrderFacts).toBe(0);
  expect(analysis.stage2.follow.edgeOperations).toBe(0);
  expect(analysis.stage2.household.registrations).toBe(0);
  expect(analysis.stage2.toolCalls.totalCalls).toBe(0);
  expect(markdown).toContain('stage 2 off, or an older manifest');

  const run = spawnSync(process.execPath, [scriptPath, root, '--json'], { encoding: 'utf8' });
  expect(run.status).toBe(0);
  expect(JSON.parse(run.stdout).stage2.reviews.total).toBe(0);
});

test('a zero-length window has no per-resident-day rate (W2a soak §6.5)', () => {
  expect(requestsPerResidentPerDay(1_362, 150, 0)).toBeNull();
  expect(requestsPerResidentPerDay(1_362, 0, 1)).toBeNull();
  expect(requestsPerResidentPerDay(2_837, 150, 1)).toBeCloseTo(18.91, 2);
});
