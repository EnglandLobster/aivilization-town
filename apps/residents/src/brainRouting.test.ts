/**
 * heterogeneous-brain-v1 on the runner's side: routing is a run setting (AC7), the driver gets the
 * tier's model and nothing else (AC1/AC2), migrant light sessions run on the C model and never
 * decide without one (AC4), and the operator command summarizes the ledger.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { ChatCompletionClient } from '@aivilization/llm';
import type { OpenSocietyRuntime } from '@aivilization/worker';
import {
  brainRoutedDriverFactory,
  describeBrainRouting,
  resolveBrainRouting,
} from './brainRouting';
import { migrantWindow, parseMigrantDecision, runMigrantLightSessions } from './migrantSessions';
import { summarizeBrainLedger } from './operator/brainTiers';
import { RESIDENT_AGENT_PROMPT_VERSION } from './residentAgentPrompt';
import type { ResidentDriverConfig } from './residentDriver';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const fakeClient = (answer: string): ChatCompletionClient & { models: string[] } => {
  const models: string[] = [];
  return {
    url: 'http://127.0.0.1:1/v1/chat/completions',
    models,
    complete: (request) => {
      models.push(request.model);
      return Promise.resolve({
        model: request.model,
        message: { role: 'assistant', content: answer },
        finishReason: 'stop',
        usage: { promptTokens: 11, cachedPromptTokens: 0, completionTokens: 3 },
        attempts: 1,
      } as never);
    },
  };
};

describe('routing flags', () => {
  test('no flag routes nothing; uniform is one model; a tiers file is parsed', () => {
    expect(resolveBrainRouting({ model: 'm' })).toBeUndefined();
    expect(resolveBrainRouting({ model: 'm', brainRouting: 'uniform' })?.models).toEqual({
      A: 'm',
      B: 'm',
      C: 'm',
    });
    const dir = mkdtempSync(join(tmpdir(), 'brain-routing-'));
    dirs.push(dir);
    const file = join(dir, 'tiers.json');
    writeFileSync(
      file,
      JSON.stringify({ version: 'brain-ledger-v2', models: { A: 'big', B: 'mid', C: 'small' } }),
    );
    const tiered = resolveBrainRouting({ model: 'm', brainTiers: file });
    expect(tiered?.models.C).toBe('small');
    expect(describeBrainRouting(tiered!).brainRoutingId).toMatch(/^brain-routing-/);
    // `uniform` with a tiers file keeps the wake rules and runs the B model for everyone.
    expect(
      resolveBrainRouting({ model: 'm', brainTiers: file, brainRouting: 'uniform' })?.models,
    ).toEqual({ A: 'mid', B: 'mid', C: 'mid' });
    expect(() => resolveBrainRouting({ model: 'm', brainRouting: 'tiered' })).toThrow(
      '--brain-routing tiered needs --brain-tiers FILE',
    );
    expect(() => resolveBrainRouting({ model: 'm', brainRouting: 'x' })).toThrow(
      '--brain-routing must be tiered or uniform',
    );
  });

  test('a routed wake gets its tier model, one ledger line, and the same prompt version', async () => {
    const wakes: unknown[] = [];
    const runtime = {
      brainTierAssignment: (actorId: string) =>
        actorId === 'quiet'
          ? { residentId: actorId, tier: 'C' as const, reason: 'quiet-routine' as const, at: 0 }
          : {
              residentId: actorId,
              tier: 'A' as const,
              reason: 'public-office' as const,
              at: 0,
              overflow: true as const,
            },
      recordBrainWake: (line: unknown) => wakes.push(line),
    } as unknown as Pick<OpenSocietyRuntime, 'brainTierAssignment' | 'recordBrainWake'>;
    const client = fakeClient('{}');
    const config: ResidentDriverConfig = { kind: 'agent', model: 'run-model', client };
    const routing = resolveBrainRouting({ model: 'run-model', brainRouting: 'uniform' })!;
    const tiered = { ...routing, models: { A: 'big', B: 'mid', C: 'small' } } as const;
    const { uniform: _uniform, ...noUniform } = tiered;
    void _uniform;
    const factory = brainRoutedDriverFactory(config, noUniform, runtime);
    const dir = mkdtempSync(join(tmpdir(), 'brain-driver-'));
    dirs.push(dir);
    for (const actorId of ['quiet', 'mayor']) {
      const driver = factory({
        actorId,
        connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
        directory: join(dir, actorId),
      });
      // The ledger line is written when the wake ends, with its reason, calls and tokens.
      expect(wakes).toHaveLength(actorId === 'quiet' ? 0 : 1);
      await driver.run({
        actorId,
        turnId: `turn-${actorId}`,
        context: {
          wakeReason: actorId === 'quiet' ? 'free-activity' : 'interrupt:in-person:speaker:x:spk-1',
          ...(actorId === 'quiet' ? {} : { replyWake: { speakerId: 'x', maxSteps: 3 } }),
          simulationTime: 0,
          revision: 1,
          budget: { maxCallsPerTurn: 3, usedCalls: 0 },
        },
        signal: new AbortController().signal,
        invoke: () => Promise.reject(new Error('unused')),
      });
    }
    expect(wakes).toMatchObject([
      { residentId: 'quiet', tier: 'C', model: 'small', reason: 'free-activity', promptTokens: 11 },
      // An A overflow keeps A's wake rules and runs B's model.
      { residentId: 'mayor', tier: 'A', model: 'mid', reason: 'reply-wake' },
    ]);
    expect(RESIDENT_AGENT_PROMPT_VERSION).toBe('resident-agent-prompt-v18');
    // Without a routing the plain factory is used and nothing is recorded.
    brainRoutedDriverFactory(
      config,
      undefined,
      runtime,
    )({
      actorId: 'quiet',
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
      directory: dir,
    });
    expect(wakes).toHaveLength(2);
  });
});

describe('migrant light sessions (tier C)', () => {
  const runtime = (calls: unknown[]) =>
    ({
      townDefinition: { w3: { migrantLabor: { cohortId: 'cohort', dailyConsiderationCap: 2 } } },
      migrantInvoke: (visitorId: string, request: { operation: string; payload?: string }) => {
        calls.push({ visitorId, ...request });
        return request.operation === 'migrant.brief'
          ? { ok: true, data: { considerationsToday: 0 } }
          : { ok: true, data: {} };
      },
      recordBrainWake: (line: unknown) => calls.push({ wake: line }),
    }) as unknown as OpenSocietyRuntime;

  test('each window candidate gets one brief, one C-model answer and at most one act', async () => {
    const calls: unknown[] = [];
    const client = fakeClient(
      'Sure: {"operation":"migrant.consider","payload":{"decision":"come"}}',
    );
    const outcomes = await runMigrantLightSessions({
      runtime: runtime(calls),
      client,
      model: 'small',
      day: 0,
    });
    expect(migrantWindow('cohort', 2)).toEqual(['cohort-0001', 'cohort-0002']);
    expect(outcomes).toEqual([
      { visitorId: 'cohort-0001', operation: 'migrant.consider', ok: true },
      { visitorId: 'cohort-0002', operation: 'migrant.consider', ok: true },
    ]);
    expect(client.models).toEqual(['small', 'small']);
    expect(calls.filter((call) => (call as { wake?: unknown }).wake !== undefined)).toHaveLength(2);
  });

  test('no model, no session: the code never decides for a migrant', async () => {
    const calls: unknown[] = [];
    expect(
      await runMigrantLightSessions({
        runtime: runtime(calls),
        client: undefined,
        model: 'x',
        day: 0,
      }),
    ).toEqual([]);
    expect(calls).toEqual([]);
    expect(parseMigrantDecision('no json')).toBeUndefined();
    expect(parseMigrantDecision('{"operation":"none"}')).toEqual({ operation: 'none' });
  });
});

describe('brain-tiers show', () => {
  test('summarizes last tiers, changes, events, promotions and wakes per run configuration', () => {
    const v = 'brain-ledger-v2' as const;
    const summary = summarizeBrainLedger([
      {
        version: v,
        residentId: 'a',
        from: null,
        to: 'B',
        reason: 'default',
        at: 0,
        basis: 'wake-rule',
      },
      {
        version: v,
        residentId: 'a',
        from: 'B',
        to: 'C',
        reason: 'quiet-routine',
        at: 1,
        basis: 'wake-rule',
      },
      {
        version: v,
        kind: 'significant',
        residentId: 'a',
        event: 'large-trade',
        at: 2,
        revision: 3,
      },
      {
        version: v,
        kind: 'promotion',
        residentId: 'a',
        event: 'large-trade',
        at: 2,
        wakeAt: 3,
        revision: 4,
      },
      {
        version: v,
        kind: 'wake',
        residentId: 'a',
        tier: 'C',
        model: 'small',
        routingId: 'r1',
        at: 5,
        revision: 6,
        promptTokens: 10,
        completionTokens: 2,
      },
      { version: v, kind: 'head', revision: 9, policyDigest: 'x' },
    ]);
    expect(summary).toEqual({
      scannedThrough: 9,
      residentsByLastTier: { A: 0, B: 0, C: 1 },
      tierChanges: { '->B': 1, 'B>C': 1 },
      significantEvents: { 'large-trade': 1 },
      promotions: 1,
      wakes: [{ routingId: 'r1', tier: 'C', model: 'small', wakes: 1, tokens: 12 }],
    });
  });
});
