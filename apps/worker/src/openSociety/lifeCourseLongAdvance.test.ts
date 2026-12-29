/**
 * Full life course across months (integration wiring, W2a batch 3b).
 *
 * Pregnancy due dates, the child brain threshold, stage changes, retirement and every periodic
 * pension boundary are driven by `advanceTime` on a real county-v2 journal, founded with its full
 * 150-person opening. The test advances one minute at the opening (retirement and the first
 * pension), moves the clock to the end of a 95-day window in one operator fixture fact and advances
 * again: the life-course checkpoint settles everything that fell due in between (births on their
 * due dates, guardianship, every pension period since retirement) exactly as day-by-day stepping
 * does, without simulating 95 days of everybody's body. A last jump crosses the first child's
 * stage or brain threshold. The town is then verified from genesis and reopened.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { countyG2Opening, countyTownG2DefinitionFor } from '@aivilization/content/countyTown2024G2';
import { createEventEnvelope } from '@aivilization/sim-core';
import { OpenSocietyRuntime } from './runtime';
import { digest, forEachCommittedRecord } from './journal';
import { residentIdentity } from './residentIdentity';
import type { OpenSocietyState } from './types';
import { createOpenSocietyManifest } from './testFixtures/manifests';

const DAY = 86_400_000;
const MINUTE = 60_000;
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
    const founded = createOpenSocietyManifest({
      definition: countyTownG2DefinitionFor(150, seed),
      count: 150,
      seed,
    });
    // The clock jumps over months here, and an office settles every day of them.
    const governance = founded.initialWorld.publicGovernance!;
    const { offices: _offices, ...authority } = governance.authority;
    void _offices;
    const manifest = {
      ...founded,
      initialWorld: {
        ...founded.initialWorld,
        publicGovernance: { ...governance, authority },
      },
    };
    const runtime = new OpenSocietyRuntime(dir, manifest);
    try {
      const opening = countyG2Opening(150, seed);
      expect(opening.pregnancies.length).toBeGreaterThan(0);
      const elder = opening.residents
        .filter((resident) => resident.ageDays >= 60 * 365)
        .sort((a, b) => b.ageDays - a.ageDays)[0]!;
      expect(elder).toBeDefined();
      const initialAgents = Object.keys(runtime.state.world.agents).length;
      expect(initialAgents).toBe(150);
      // Each step is one minute: the life-course checkpoint runs at the end of every advance and
      // settles everything due since the last one, so the step length does not matter to it.
      const advance = (label: string) => {
        const result = runtime.advanceTime(MINUTE, label);
        expect(result.ok, result.error).toBe(true);
      };
      advance('life-course-opening');
      expect(runtime.state.lifeCourse?.retirements[elder.id]).toBeDefined();
      jumpClock(runtime, 95 * DAY - MINUTE);
      advance('life-course-day-95');
      const types = committedTypes(dir);
      expect(types).toContain('ResidentBorn');
      expect(types).toContain('GuardianshipEstablished');
      expect(types).toContain('ResidentRetired');
      expect(types.filter((type) => type === 'SocialInsuranceBenefitPaid').length).toBeGreaterThan(
        1,
      );
      // Every due pregnancy became a body; the population did not shrink.
      expect(Object.keys(runtime.state.world.agents).length).toBeGreaterThan(initialAgents);
      expect(runtime.state.lifeCourse?.births).toBeDefined();
      expect(Object.keys(runtime.state.lifeCourse!.births).length).toBe(opening.pregnancies.length);
      expect(runtime.state.lifeCourse?.retirements[elder.id]).toBeDefined();
      // Journals committed before a birth recorded an arrival identity keep the identity in the
      // life-course registration alone: the report and every name lookup still find it, and a
      // body that has left town keeps its registration while its name of record is the resident ID.
      const withoutArrivals = withoutArrivalIdentities(runtime.state);
      for (const birth of Object.values(runtime.state.lifeCourse!.births)) {
        expect(residentIdentity(withoutArrivals, manifest, birth.residentId)).toMatchObject({
          id: birth.residentId,
          background: '由家里照料',
          acquaintances: birth.partnerIds,
        });
      }
      const firstBirth = Object.values(runtime.state.lifeCourse!.births)[0]!;
      const agents = { ...withoutArrivals.world.agents };
      delete agents[firstBirth.residentId];
      expect(
        residentIdentity(
          { ...withoutArrivals, world: { ...withoutArrivals.world, agents } },
          manifest,
          firstBirth.residentId,
        )?.displayName,
      ).toBe(firstBirth.residentId);
      // The first child to cross a stage or brain threshold after the window: jump to the day
      // before and advance across it.
      const thresholds = [3 * 365, 6 * 365, 12 * 365, 18 * 365];
      const crossing = Math.min(
        ...opening.residents.flatMap((resident) =>
          thresholds.map((days) => days - resident.ageDays).filter((left) => left > 95),
        ),
      );
      jumpClock(runtime, crossing * DAY - MINUTE);
      advance('life-course-threshold');
      const crossed = committedTypes(dir);
      expect(
        crossed.includes('ResidentLifeStageChanged') ||
          crossed.includes('ResidentReachedBrainThreshold'),
      ).toBe(true);
      // A reopened journal replays the same world.
      const worldDigest = digest(runtime.state.world);
      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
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
  }, 30_000);
});

/** The state as an older journal folded it: births recorded, arrival identities not yet. */
function withoutArrivalIdentities(state: OpenSocietyState): OpenSocietyState {
  const { arrivedResidents, ...rest } = state;
  void arrivedResidents;
  return rest;
}
/** One operator fixture fact that moves the clock, as the W1 cadence tests do. */
function jumpClock(runtime: OpenSocietyRuntime, to: number) {
  const previous = runtime.state.world.clock;
  const event = createEventEnvelope({
    id: `jump-${to}`,
    simulationId: runtime.manifest.simulationId,
    type: 'SimulationTimeAdvanced',
    occurredAt: to,
    sequence: runtime.state.worldSequence + 1,
    payload: { previous, next: { ...previous, now: to }, deltaMs: to - previous.now },
  });
  runtime.journal.commit({
    actorId: 'operator',
    requestId: `jump-${to}`,
    fingerprint: digest(event),
    capability: 'life-course-fixture',
    result: { ok: true, revision: runtime.state.revision + 1, simulationTime: to },
    effects: { worldEvents: [event] },
  });
}
