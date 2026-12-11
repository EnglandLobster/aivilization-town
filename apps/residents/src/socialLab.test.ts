/**
 * The observation lab (evidence: scripted). Moat invariants only:
 * - a fork leaves the source byte for byte (SHA-256 listing) and opens to the same state;
 * - a windfall on the fork conserves money (supply rises by exactly what came from outside, as a
 *   BoP transfer), replays from genesis, is seeded and idempotent, and never touches the source;
 * - the scorecard says no-data, never pass or fail, when a mechanism had no sample;
 * - tool diagnostics separate a town's refusal from a call that never reached a rule.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  createOpenSocietyManifest,
  digest,
  OpenSocietyRuntime,
  verifyOpenSocietyJournal,
} from '@aivilization/worker';
import { readObservationFactsV2 } from '@aivilization/worker/observation';
import { forkTown, listingDigest, townFileDigests } from './counterfactualFork';
import { computeScorecard, SCORECARD_LAWS_V1, scorecardLawsDigest } from './observation/scorecard';
import { toolDiagnosticsOfWakes } from './observation/toolDiagnostics';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const directory = (name: string) => {
  const root = mkdtempSync(join(tmpdir(), `${name}-`));
  roots.push(root);
  return root;
};

function foundTown(root: string) {
  const runtime = new OpenSocietyRuntime(
    root,
    createOpenSocietyManifest({
      count: 6,
      seed: 'social-lab',
      simulationId: 'social-lab',
      balanceOfPayments: true,
    }),
  );
  expect(runtime.advanceTime(3_600_000, 'hour-1').ok).toBe(true);
  return runtime;
}

describe('counterfactual-lab-v1', () => {
  test('a fork copies the stopped town byte for byte and leaves the source unchanged', () => {
    const source = directory('lab-source');
    const live = foundTown(source);
    const sourceState = digest(live.state);
    // A running town cannot be forked.
    expect(() => forkTown(source, join(directory('lab-busy'), 'arm'))).toThrow(
      'fork-source-town-is-running',
    );
    live.close();
    const before = listingDigest(townFileDigests(source));
    const target = join(directory('lab-arms'), 'treatment');
    const record = forkTown(source, target);
    expect(record.sourceDigest).toBe(before);
    expect(record.revision).toBeGreaterThan(0);
    expect(listingDigest(townFileDigests(source))).toBe(before);
    const arm = new OpenSocietyRuntime(target);
    try {
      expect(digest(arm.state)).toBe(sourceState);
    } finally {
      arm.close();
    }
    expect(() => forkTown(source, target)).toThrow('fork-target-not-empty');
  });

  test('a windfall on the fork conserves money, replays from genesis and never reaches the source', () => {
    const source = directory('lab-source');
    foundTown(source).close();
    const before = listingDigest(townFileDigests(source));
    const target = join(directory('lab-arms'), 'treatment');
    forkTown(source, target);
    const arm = new OpenSocietyRuntime(target);
    const input = { interventionId: 'windfall-1', seed: 'draw-7', share: 0.5, amount: 5000 };
    let live: string;
    try {
      const supply = arm.state.world.moneySupply;
      const balances = Object.fromEntries(
        Object.entries(arm.state.world.agents).map(([id, agent]) => [id, agent.balance]),
      );
      const posted = arm.postIntervention(input);
      expect(posted.ok, posted.error).toBe(true);
      const record = posted.data as { treated: string[]; control: string[]; total: number };
      expect(record.treated).toHaveLength(3);
      expect(record.control).toHaveLength(3);
      expect(arm.state.world.moneySupply - supply).toBeCloseTo(15_000, 6);
      for (const id of record.treated)
        expect(arm.state.world.agents[id]!.balance - balances[id]!).toBeCloseTo(5000, 6);
      for (const id of record.control)
        expect(arm.state.world.agents[id]!.balance).toBe(balances[id]);
      // The money arrived from outside as a balance-of-payments transfer, not as unclassified.
      expect(arm.state.balanceOfPayments?.moneySupplyChange).toBeCloseTo(15_000, 6);
      // Idempotent by its id; another input under the same id is a conflict.
      expect(arm.postIntervention(input).data).toEqual(posted.data);
      expect(arm.postIntervention({ ...input, amount: 1 }).error).toBe('request-id-conflict');
      // Seeded: the same seed draws the same residents.
      expect(arm.postIntervention({ ...input, interventionId: 'windfall-2' }).data).toMatchObject({
        treated: record.treated,
      });
      live = digest(arm.state);
    } finally {
      arm.close();
    }
    expect(verifyOpenSocietyJournal(target).stateDigest).toBe(live);
    const flows = readObservationFactsV2(target).stream.facts.filter(
      (fact) => fact.kind === 'boundary-flow',
    );
    expect(flows.length).toBeGreaterThan(0);
    expect(flows.every((flow) => flow.category === 'transfers')).toBe(true);
    expect(listingDigest(townFileDigests(source))).toBe(before);
  });
});

describe('experiment-scorecard-v1', () => {
  const empty = {
    facts: [],
    wealthEnd: [],
    dayLengthMs: 86_400_000,
    windowEnd: 0,
    interventions: [],
    appointments: { attended: 0, missed: 0 },
    enabledOperations: ['appointment.propose', 'bank.rates.post'],
    diagnostics: toolDiagnosticsOfWakes([]),
  };

  test('a mechanism nobody used is no-data, never a pass or a fail', () => {
    const card = computeScorecard(empty);
    expect(card.laws.map((law) => law.verdict)).toEqual(SCORECARD_LAWS_V1.map(() => 'no-data'));
    expect(card.summary).toEqual({
      pass: 0,
      partial: 0,
      fail: 0,
      'no-data': SCORECARD_LAWS_V1.length,
    });
    expect(card.mechanisms).toMatchObject({ enabled: 2, used: 0 });
    expect(card.lawsDigest).toBe(scorecardLawsDigest());
    // Too small a sample is no-data too: four residents are below the inequality law's minimum.
    const few = computeScorecard({
      ...empty,
      wealthEnd: [1, 2, 3, 1000].map((netWorth, i) => ({ residentId: `r${i}`, netWorth })),
    });
    expect(few.laws.find((law) => law.id === 'wealth-inequality')).toMatchObject({
      verdict: 'no-data',
      sample: 4,
    });
  });

  test('measured laws get a verdict from their registered bands', () => {
    const trade = (buyer: string, at: number, total: number) => ({
      kind: 'trade' as const,
      id: `t-${buyer}-${at}`,
      simulationTime: at,
      origin: { sequence: 1, capability: 'x', actorId: buyer },
      buyer: { sector: 'household' as const, id: buyer },
      seller: { sector: 'enterprise' as const, id: 'shop' },
      commodity: 'rice',
      quantity: 1,
      total,
      currency: 'CNY',
      insideTown: true,
    });
    const card = computeScorecard({
      ...empty,
      facts: [trade('a', 10, 1500), trade('b', 10, 200), trade('a', 5, 9999)] as never,
      interventions: [{ at: 10, amount: 5000, treated: ['a'], control: ['b'] }],
      appointments: { attended: 3, missed: 1 },
    });
    const law = (id: string) => card.laws.find((entry) => entry.id === id)!;
    // (1500 − 200) / 5000; the purchase before the windfall does not count.
    expect(law('windfall-spending')).toMatchObject({ verdict: 'pass', value: 0.26 });
    expect(law('appointments-kept')).toMatchObject({ verdict: 'pass', value: 0.75 });
  });
});

describe('tool-diagnostics-v1', () => {
  test('a refusal, a failure, a fix in the same wake, an unrun call and an older spelling', () => {
    const tool = (callId: string, extra: Record<string, unknown>) => ({
      role: 'tool',
      callId,
      tool: 'town',
      arguments: '{}',
      capability: 'feature.invoke',
      operation: 'bank.rates.post',
      ok: false,
      elapsedMs: 1,
      output: '',
      ...extra,
    });
    const report = toolDiagnosticsOfWakes([
      [
        tool('1', { output: JSON.stringify({ ok: false, error: 'bank:rates', revision: 9 }) }),
        tool('2', { ok: true, output: '{"ok":true}', legacy: 'feature.invoke' }),
        {
          role: 'tool',
          callId: '3',
          tool: 'town',
          arguments: '{"command":"nope"}',
          capability: null,
          ok: false,
          output: "town: no area, group or operation named 'nope'. Nearest: a, b, c.",
        },
        { role: 'assistant', toolCalls: [{ id: '4', name: 'nearby_speak', arguments: '{}' }] },
        { role: 'tool', toolCallId: '4', content: 'not run' },
      ],
    ]);
    const row = (key: string) => report.tools.find((entry) => entry.key === key)!;
    expect(row('town:bank.rates.post')).toMatchObject({
      calls: 2,
      ok: 1,
      refused: 1,
      failed: 0,
      topErrors: [{ error: 'bank:rates', count: 1 }],
      corrected: { misses: 1, fixedInWake: 1 },
    });
    expect(row('town:(help)')).toMatchObject({
      failed: 1,
      topErrors: [
        { error: "town: no area, group or operation named '…'. Nearest: a, b, c.", count: 1 },
      ],
    });
    expect(row('nearby_speak')).toMatchObject({ calls: 1, notRun: 1 });
    expect(report.legacy).toEqual({ total: 1, byForm: { 'feature.invoke': 1 } });
    expect(report.totals).toEqual({ calls: 4, ok: 1, refused: 1, failed: 1, notRun: 1 });
  });
});
