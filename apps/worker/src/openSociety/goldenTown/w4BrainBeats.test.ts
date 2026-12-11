/**
 * Block Ⅲ's golden-town v5 beats: each owned key has a success beat and a named refusal, and the
 * refusals are reproduced here. The success beats are reproduced by `brainTier/brainTier.test.ts`
 * (promotion, ledger audit, zero drift) and `scaleEngine/scaleEngine.test.ts` (engine on/off bytes).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { W4_FEATURE_BLOCKS } from '../featureRegistry';
import { digest } from '../jsonCommitments';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { brainTierPolicyFromTerms } from '../brainTier/policy';
import { W4_BRAIN_BEATS } from './w4BrainBeats';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
const tempRoot = () => {
  const root = mkdtempSync(join(tmpdir(), 'w4-brain-beat-'));
  roots.push(root);
  return root;
};

describe('W4 block Ⅲ beats', () => {
  test('every block Ⅲ key has a success beat and a named refusal', () => {
    for (const feature of ['heterogeneous-brain-v1', 'scale-engine-v2'] as const) {
      expect(W4_FEATURE_BLOCKS[feature]).toBe('brain');
      const beats = W4_BRAIN_BEATS.filter((beat) => beat.feature === feature);
      expect(beats.some((beat) => beat.kind === 'success')).toBe(true);
      expect(beats.some((beat) => beat.kind === 'refusal' && beat.refusal !== undefined)).toBe(
        true,
      );
    }
    expect(new Set(W4_BRAIN_BEATS.map((beat) => beat.beat)).size).toBe(W4_BRAIN_BEATS.length);
  });

  test('brain-tiers-without-interrupt-hook-refused', () => {
    const created = createTownManifest({ profile: 'town-v2', count: 2, initialization: 'settled' });
    const manifest = {
      ...created,
      policy: {
        ...created.policy,
        brainTiers: brainTierPolicyFromTerms({
          version: 'heterogeneous-brain-v1',
          tierAShareCapBps: 1000,
          significantEventWindowHours: 24,
          tierCQuietDays: 3,
          largeTradeShareBps: 2000,
          healthThreshold: 30,
          organisationSeatEmployees: 3,
        }),
      },
    };
    const beat = W4_BRAIN_BEATS.find(
      (b) => b.beat === 'brain-tiers-without-interrupt-hook-refused',
    );
    expect(() => new OpenSocietyRuntime(tempRoot(), manifest)).toThrow(beat!.refusal!);
  });

  test('scale-engine-failed-apply-poisons-lineage', () => {
    const root = tempRoot();
    const manifest = createTownManifest({
      profile: 'town-v2',
      count: 3,
      initialization: 'settled',
      ...townV2LifeFeatures(1),
      journalGroupCommit: true,
    });
    const runtime = new OpenSocietyRuntime(root, manifest, { engine: 'scale-engine-v2' });
    expect(runtime.advanceTime(3_600_000, 'beat-advance-1').ok).toBe(true);
    const before = digest(runtime.state);
    const journal = runtime.journal;
    // A commit whose world event cannot be applied (a sequence gap) fails inside the apply.
    expect(() =>
      journal.commit({
        actorId: 'system',
        requestId: 'beat-bad-apply',
        fingerprint: 'beat-bad-apply',
        capability: 'system.test',
        result: { ok: true, data: {}, revision: 0, simulationTime: 0 },
        effects: {
          worldEvents: [
            {
              id: 'bad',
              type: 'SimulationTimeAdvanced',
              payload: {},
              sequence: 999_999_999,
            } as never,
          ],
        },
      }),
    ).toThrow('world-event-sequence-gap');
    const beat = W4_BRAIN_BEATS.find((b) => b.beat === 'scale-engine-failed-apply-poisons-lineage');
    expect(() => journal.state).toThrow(beat!.refusal!);
    runtime.close();
    // Reopening from the journal restores exactly the last accepted state.
    const reopened = new OpenSocietyRuntime(root, undefined, { engine: 'scale-engine-v2' });
    expect(digest(reopened.state)).toBe(before);
    reopened.close();
  });
});
