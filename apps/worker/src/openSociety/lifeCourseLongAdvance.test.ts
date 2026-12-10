/**
 * Full life course across months (integration wiring, W2a batch 3b).
 *
 * Pregnancy due dates, the child brain threshold, stage changes, retirement and every periodic
 * pension boundary are driven by `advanceTime` on a real county-v2 journal. The test walks several
 * months day by day and then reopens the town to prove the replay is the same world.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { countyTownV2Opening } from '@aivilization/content/countyTown2024V2';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { digest, forEachCommittedRecord } from './journal';

const DAY = 86_400_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
function root(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}
function committedTypes(dir: string): string[] {
  const types: string[] = [];
  forEachCommittedRecord(dir, (commit) => {
    for (const event of (commit as { worldEvents?: readonly { type: string }[] }).worldEvents ?? [])
      types.push(event.type);
  });
  return types;
}

describe('life course across months', () => {
  test('births, threshold/stage changes, retirement and repeated pensions land and replay', () => {
    const dir = root('life-course-months-');
    const seed = 'life-course-months';
    const manifest = createTownManifest({ profile: 'county-v2', count: 150, seed });
    const runtime = new OpenSocietyRuntime(dir, manifest);
    try {
      const opening = countyTownV2Opening(150, seed);
      expect(opening.pregnancies.length).toBeGreaterThan(0);
      const elder = opening.residents
        .filter((resident) => resident.ageDays >= 60 * 365)
        .sort((a, b) => b.ageDays - a.ageDays)[0]!;
      expect(elder).toBeDefined();
      const initialAgents = Object.keys(runtime.state.world.agents).length;
      for (let day = 1; day <= 95; day += 1) {
        const result = runtime.advanceTime(DAY, `life-course-day-${day}`);
        expect(result.ok, result.error).toBe(true);
      }
      const types = committedTypes(dir);
      expect(types).toContain('ResidentBorn');
      expect(types).toContain('GuardianshipEstablished');
      expect(types).toContain('ResidentRetired');
      expect(types.filter((type) => type === 'TransferSchedulePosted').length).toBeGreaterThan(1);
      // Every due pregnancy became a body; the population did not shrink.
      expect(Object.keys(runtime.state.world.agents).length).toBeGreaterThan(initialAgents);
      expect(runtime.state.lifeCourse?.births).toBeDefined();
      expect(Object.keys(runtime.state.lifeCourse!.births).length).toBe(opening.pregnancies.length);
      expect(runtime.state.lifeCourse?.retirements[elder.id]).toBeDefined();
      // A reopened journal replays the same world.
      const worldDigest = digest(runtime.state.world);
      runtime.close();
      const reopened = new OpenSocietyRuntime(dir, manifest);
      try {
        expect(digest(reopened.state.world)).toBe(worldDigest);
      } finally {
        reopened.close();
      }
    } finally {
      // `close` is idempotent; a failed assertion still releases the journal.
      runtime.close();
    }
    // About 3.5 s per simulated day without instrumentation (345 s); v8 coverage took 780 s on the
    // shared box, so the budget covers the instrumented run too.
  }, 1_500_000);
});
