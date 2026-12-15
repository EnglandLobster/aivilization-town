/**
 * Two death waves can land at the same simulated instant: an illness death is settled at the
 * boundary, then the aging settlement kills another resident and calls the death settlement again
 * with the clock unchanged. Each batch must have its own request id, derived from the dead and
 * their causes, so the second commit does not collide (`request-id-conflict`) and replay agrees.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { digest } from './journal';
import type { OpenSocietyState } from './types';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('death settlement batches at one instant', () => {
  test('a second death batch at the same clock commits, verifies and replays', () => {
    const dir = mkdtempSync(join(tmpdir(), 'death-batches-'));
    roots.push(dir);
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'death-batch-seed',
      ...townV2LifeFeatures(1),
      vitality: true,
    });
    const runtime = new OpenSocietyRuntime(dir, manifest);
    try {
      const internal = runtime as unknown as {
        readonly state: OpenSocietyState;
        settleDeaths(): void;
      };
      const ids = Object.keys(internal.state.world.agents).sort();
      expect(ids.length).toBeGreaterThanOrEqual(2);
      (internal.state.world.agents[ids[0]!]!.physiology as { health: number }).health = 0;
      internal.settleDeaths();
      const revisionAfterFirst = runtime.state.revision;
      expect(runtime.state.world.agents[ids[0]!]).toBeUndefined();

      // The second wave sees the same clock instant but different dead resident(s).
      (internal.state.world.agents[ids[1]!]!.physiology as { health: number }).health = 0;
      internal.settleDeaths();
      expect(runtime.state.revision).toBe(revisionAfterFirst + 1);
      expect(runtime.state.world.agents[ids[1]!]).toBeUndefined();

      const live = digest(runtime.state);
      const deathCommits = runtime.journal.commits.filter(
        (commit) => commit.capability === 'system.death',
      );
      expect(deathCommits).toHaveLength(2);
      expect(new Set(deathCommits.map((commit) => commit.requestId)).size).toBe(2);
      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
      runtime.close();
      const reopened = new OpenSocietyRuntime(dir, manifest);
      try {
        expect(digest(reopened.state)).toBe(live);
      } finally {
        reopened.close();
      }
    } finally {
      runtime.close();
    }
  }, 30_000);
});
