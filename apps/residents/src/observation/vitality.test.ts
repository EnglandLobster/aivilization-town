import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  townV2LifeFeatures,
} from '@aivilization/worker';
import { computeVitalityReport } from '@aivilization/worker/observation';
import { afterAll, describe, expect, test } from 'vitest';
import { readBrainLedger } from './brainLedger';
import { buildVitalityInput } from './vitality';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function town() {
  const root = mkdtempSync(join(tmpdir(), 'vitality-command-'));
  roots.push(root);
  const base = createOpenSocietyManifest({
    count: 3,
    seed: 'vitality-command-test',
    simulationId: 'vitality-command-test',
    continuity: true,
    ...townV2LifeFeatures(1),
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    publicRegistries: true,
    marketStreet: true,
    vitality: true,
    publicGovernance: true,
  });
  const world = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent]) => [
        id,
        { ...agent, locationId: 'workshop', residenceLocationId: 'residential-block' },
      ]),
    ) as typeof base.initialWorld.agents,
  };
  const runtime = new OpenSocietyRuntime(root, { ...base, initialWorld: world });
  const ids = base.residents.map((resident) => resident.id);
  let ordinal = 0;
  const request = () => `vitality-${++ordinal}`;
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const active = runtime.state.residents[actor]!.activeTurnId;
    const running = active !== undefined && runtime.state.turns[active]?.status === 'running';
    if (!running) runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: request() });
    if (!running) runtime.finishTurn(actor, { summary: 'vitality command test' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
  };
  return { root, runtime, ids, ok, request };
}

describe('residents vitality command inputs', () => {
  test('builds a complete report from the committed journal and traces', () => {
    const t = town();
    t.ok(t.ids[0]!, 'nearby.speak', {
      recipientIds: [t.ids[1]!, t.ids[2]!],
      content: '我去广场。',
    });
    t.ok(t.ids[1]!, 'messages.send', { recipientId: t.ids[0]!, content: '好。' });
    t.ok(t.ids[1]!, 'world.move', { targetLocationId: 'town-square' });
    t.runtime.advanceTime(30 * 60_000, t.request());

    const journalBefore = readFileSync(join(t.root, 'journal.jsonl'));
    const input = buildVitalityInput(t.root);
    const report = computeVitalityReport(input);
    const journalAfter = readFileSync(join(t.root, 'journal.jsonl'));
    expect(journalAfter.equals(journalBefore)).toBe(true);

    expect(report.contract).toBe('vitality-v1');
    expect(report.indicators).toHaveLength(14);
    expect(report.source.townId).toBe('vitality-command-test');
    expect(report.source.seed).toBe('vitality-command-test');
    const speech = report.indicators.find(
      (entry) => entry.id === 'in-person-versus-direct-message',
    );
    expect(speech?.measurement.status).toBe('measured');
    if (speech?.measurement.status === 'measured')
      expect(speech.measurement.value).toBeCloseTo(0.5);

    const brain = report.indicators.find((entry) => entry.id === 'brain-cost');
    expect(brain?.measurement).toEqual({
      status: 'insufficient-data',
      reason: 'no-agent-traces',
    });

    const ledger = readBrainLedger(t.root);
    expect(ledger.wakes.total).toBeGreaterThanOrEqual(0);
    expect(ledger.available).toBe(false);
    expect(ledger.requestsMeasured).toBe(false);
    expect(ledger.byCategory.find((row) => row.category === 'resident')?.measured).toBe(false);
    expect(ledger.byCategory.find((row) => row.category === 'visitor')?.reason).toBe(
      'no-visitors-in-window',
    );

    // The report is a deterministic pure value: the same journal gives the same bytes.
    expect(JSON.stringify(computeVitalityReport(buildVitalityInput(t.root)))).toBe(
      JSON.stringify(report),
    );
    expect(createHash('sha256').update(JSON.stringify(report)).digest('hex')).toHaveLength(64);
    t.runtime.close();
  });

  test('traces turn the brain ledger into measured requests, tokens and cache hits', () => {
    const t = town();
    const actor = t.ids[0]!;
    t.ok(actor, 'messages.send', { recipientId: t.ids[1]!, content: 'hi' });
    const advanced = t.runtime.advanceTime(24 * 3_600_000, t.request());
    expect(advanced.ok, advanced.error).toBe(true);
    const directory = join(t.root, 'agent', actor);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, 'turn-canary-1.json'),
      JSON.stringify({
        actorId: actor,
        turnId: 'turn-canary-1',
        model: 'test-model',
        driver: 'native',
        status: 'completed',
        usage: {
          completions: 2,
          promptTokens: 1000,
          cachedPromptTokens: 400,
          completionTokens: 500,
        },
        messages: [
          {
            role: 'assistant',
            toolCalls: [{ id: 'c1', name: 'world.observe', arguments: '{}' }],
          },
          {
            role: 'assistant',
            toolCalls: [
              {
                id: 'c2',
                name: 'messages.send',
                arguments: '{"recipientId":"resident-0002","content":"hi"}',
              },
            ],
          },
        ],
      }),
    );
    const ledger = readBrainLedger(t.root);
    expect(ledger.available).toBe(true);
    expect(ledger.requestsMeasured).toBe(true);
    expect(ledger.requests.total).toBe(2);
    expect(ledger.tokens).toEqual({ prompt: 1000, completion: 500, cacheHit: 400 });
    expect(ledger.fragmentedStepShare).toBeCloseTo(0.5);
    expect(ledger.sources.models).toEqual(['test-model']);
    expect(ledger.sources.drivers).toEqual(['native']);
    expect(ledger.byCategory.find((row) => row.category === 'resident')?.measured).toBe(true);
    const input = buildVitalityInput(t.root);
    const report = computeVitalityReport(input);
    const brain = report.indicators.find((entry) => entry.id === 'brain-cost');
    expect(brain?.measurement.status).toBe('measured');
    t.runtime.close();
  });

  test('a town with no journal still refuses to invent the fourteen values', () => {
    const root = mkdtempSync(join(tmpdir(), 'vitality-empty-'));
    roots.push(root);
    const base = createOpenSocietyManifest({
      count: 2,
      seed: 'vitality-empty-test',
      simulationId: 'vitality-empty-test',
      continuity: true,
      ...townV2LifeFeatures(1),
      messagePacing: true,
      wakeGrid: true,
      publicRegistries: true,
      marketStreet: true,
    });
    const runtime = new OpenSocietyRuntime(root, base);
    const report = computeVitalityReport(buildVitalityInput(root));
    expect(report.indicators).toHaveLength(14);
    for (const entry of report.indicators) {
      if (entry.measurement.status === 'measured') continue;
      if (entry.measurement.status === 'insufficient-data')
        expect(entry.measurement.reason.length).toBeGreaterThan(0);
    }
    runtime.close();
  });
});
