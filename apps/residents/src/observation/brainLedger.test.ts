import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOpenSocietyManifest, type OpenSocietyCommit } from '@aivilization/worker';
import { afterAll, describe, expect, test } from 'vitest';
import { brainLedgerOfCommits } from './brainLedger';
import { brainLayerOfLedger } from './observerProviders';

const DAY = 86_400_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const manifest = createOpenSocietyManifest({ count: 2, seed: 'ledger', simulationId: 'ledger' });
const [r1, r2] = manifest.residents.map((resident) => resident.id) as [string, string];

function town(traces: Record<string, Record<string, unknown>>): string {
  const root = mkdtempSync(join(tmpdir(), 'brain-ledger-'));
  roots.push(root);
  for (const [path, trace] of Object.entries(traces)) {
    mkdirSync(join(root, 'agent', path.split('/')[0]!), { recursive: true });
    writeFileSync(join(root, 'agent', path), JSON.stringify(trace));
  }
  return root;
}
const commit = (fields: Record<string, unknown>) => fields as unknown as OpenSocietyCommit;
const call = (id: string, name: string, args: unknown) => ({ id, name, arguments: args });
const assistant = (...toolCalls: unknown[]) => ({ role: 'assistant', toolCalls });

const COMMITS = [
  commit({
    at: 0,
    turns: [
      { id: 't1', actorId: r1, reason: 'schedule: morning', startedAt: DAY / 2 },
      { id: 't2', actorId: r2, reason: '  ', startedAt: DAY },
      { id: 'v1', actorId: 'visitor-1', reason: 'message:from r1', startedAt: DAY },
      { actorId: r1 },
    ],
    worldEvents: [
      { type: 'ResidentArrived', occurredAt: DAY, payload: { agentId: 'visitor-1' } },
      { type: 'ResidentArrived', payload: { residentId: 'visitor-2' } },
      { type: 'ResidentArrived', payload: {} },
      { type: 'TradeExecuted', occurredAt: 2 * DAY },
    ],
  }),
  commit({ at: 2 * DAY, turns: 'not turns' }),
];

describe('the brain ledger', () => {
  test('a town with no traces is unmeasured, not a town that made no requests', () => {
    const ledger = brainLedgerOfCommits(town({}), manifest, COMMITS);
    expect(ledger).toMatchObject({
      available: false,
      reason: 'no-agent-traces',
      requestsMeasured: false,
      sources: { journalTurns: 3, traces: 0 },
    });
    expect(ledger.tokens).toBeUndefined();
    expect(ledger.fragmentedStepShare).toBeUndefined();
    expect(ledger.byCategory[1]).toMatchObject({ category: 'visitor', measured: false });
  });

  test('counts wakes, requests, rejections, tokens and decision steps from the traces', () => {
    const root = town({
      [`${r1}/t1.json`]: {
        actorId: r1,
        turnId: 't1',
        model: 'model-a',
        driver: 'agent',
        usage: { completions: 3, promptTokens: 100, cachedPromptTokens: 40, completionTokens: 9 },
        messages: [
          assistant(call('c1', 'city_observe', '{"view":"self"}')),
          assistant(
            call('c2', 'town', { command: 'market trade' }),
            call('c3', 'town', { command: 'orders' }),
            'not a call',
          ),
          assistant(call('c4', 'messages_send', '{not json')),
          { role: 'tool', callId: 'c4', capability: 'messages.send', arguments: { to: r2 } },
          { role: 'user', content: 'ignored' },
        ],
      },
      [`${r2}/t2.json`]: {
        error: 'provider-timeout: slow',
        usage: { completions: 5 },
        messages: [
          assistant(call('d1', 'nearby_look', {}), call('d2', 'household.propose', {})),
          assistant(call('d3', 'town', { command: 'apps market list' })),
          assistant(call('d4', 'town', {})),
        ],
      },
      'visitor-1/v1.json': {
        status: 'provider-error',
        messages: [assistant(call('e1', 'cognition_update', {}))],
      },
      [`${r1}/t1-attempt-1.json`]: { messages: [assistant(call('x', 'world_trade', {}))] },
      [`${r1}/notes.txt`]: { ignored: true },
    });
    writeFileSync(join(root, 'agent', 'stray-file.json'), '{}');
    const ledger = brainLedgerOfCommits(root, manifest, COMMITS, { from: 0, to: 2 * DAY });
    expect(ledger.available).toBe(true);
    expect(ledger.simulationDays).toBe(2);
    expect(ledger.residentDays).toBe(8);
    expect(ledger.wakes).toEqual({
      total: 3,
      byReason: [
        { reason: 'message', count: 1 },
        { reason: 'schedule', count: 1 },
        { reason: 'unrecorded-wake', count: 1 },
      ],
      perResidentDay: 0.375,
    });
    expect(ledger.requests).toMatchObject({
      total: 7,
      rejected: 2,
      rejectionReasons: [
        { reason: 'provider-error', count: 1 },
        { reason: 'provider-timeout', count: 1 },
      ],
    });
    expect(ledger.tokens).toEqual({ prompt: 100, completion: 9, cacheHit: 40 });
    // Decisions: the trade, the message, the household proposal and the cognition write.
    expect(ledger.fragmentedStepShare).toBeCloseTo(1 - 4 / 7, 6);
    expect(ledger.byCategory).toEqual([
      { category: 'resident', residentDays: 4, wakes: 2, requests: 6, measured: true },
      { category: 'visitor', residentDays: 4, wakes: 1, requests: 1, measured: true },
    ]);
    expect(ledger.sources).toMatchObject({
      traces: 3,
      observedRequests: 7,
      usageCompletions: 9,
      usageMismatches: [`${r2}|t2`],
      models: ['model-a'],
      drivers: ['agent'],
    });
  });

  test('traces outside the window are left out', () => {
    const root = town({
      [`${r1}/t1.json`]: { messages: [assistant(call('c', 'world_trade', {}))] },
    });
    const ledger = brainLedgerOfCommits(root, manifest, COMMITS, { from: DAY, to: 2 * DAY });
    expect(ledger.sources.traces).toBe(0);
    expect(ledger.wakes.total).toBe(0);
  });

  test('one model call is counted once in the ledger and the published brain layer', () => {
    // The accumulated `conversation.json` repeats the turn's assistant message. It is a transcript,
    // not a request record: counting it made brain-cost read exactly twice the completions and
    // added one extra "wake" per resident (the old `unknown` bucket).
    const root = town({
      [`${r1}/t1.json`]: {
        actorId: r1,
        turnId: 't1',
        usage: { completions: 1, promptTokens: 100, completionTokens: 9 },
        messages: [assistant(call('c1', 'world_trade', {}))],
      },
      [`${r1}/conversation.json`]: {
        actorId: r1,
        wakes: 1,
        messages: [assistant(call('c1', 'world_trade', {}))],
      },
    });
    const ledger = brainLedgerOfCommits(root, manifest, COMMITS, { from: 0, to: 2 * DAY });
    expect(ledger.wakes.total).toBe(1);
    expect(ledger.requests.total).toBe(1);
    expect(ledger.wakes.byReason).toEqual([{ reason: 'schedule', count: 1 }]);
    const layer = brainLayerOfLedger(ledger);
    expect(layer.wakes.total).toBe(1);
    expect(layer.requests.total).toBe(1);
    expect(layer.perResident).toEqual([
      { residentId: r1, category: 'resident', wakes: 1, requests: 1 },
    ]);
  });
});
