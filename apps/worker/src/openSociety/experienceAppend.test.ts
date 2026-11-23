import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { OpenSocietyJournal } from './journal';
import { createOpenSocietyManifest } from './manifest';
import { ResidentHistory } from './residentHistory';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { applyOpenSocietyEffects, initialOpenSocietyState } from './state';
import type { OpenSocietyState, ResidentExperience } from './types';

const manifest = createOpenSocietyManifest({ count: 2 });
const [a, b] = manifest.residents.map((r) => r.id) as [string, string];
const experience = (ownerId: string, id: string): ResidentExperience => ({
  id,
  ownerId,
  at: 0,
  kind: 'observation',
  summary: id,
  sourceIds: [],
  people: [],
  provenance: 'firsthand',
});
const append = (state: OpenSocietyState, ...items: ResidentExperience[]) =>
  applyOpenSocietyEffects(state, { experiences: items });
const ids = (state: OpenSocietyState, owner: string) =>
  state.memories[owner]!.recent.map((e) => e.id);

test('the state counts experiences per owner and keeps only the newest few', () => {
  const s0 = initialOpenSocietyState(manifest);
  const s1 = append(s0, experience(a, 'a1'), experience(b, 'b1'), experience(a, 'a2'));
  expect(ids(s1, a)).toEqual(['a1', 'a2']);
  expect(ids(s1, b)).toEqual(['b1']);
  expect(s1.memories[a]).toMatchObject({ total: 2, historical: 0 });
  expect(() => append(s1, experience(a, 'a3'), experience(a, 'a3'))).toThrow(
    'duplicate-experience-id',
  );
  let state = s1;
  for (let n = 3; n <= 20; n++) state = append(state, experience(a, `a${n}`));
  expect(state.memories[a]!.total).toBe(20);
  expect(ids(state, a)).toEqual(
    Array.from(
      { length: manifest.policy.contextMemories },
      (_, i) => `a${21 - manifest.policy.contextMemories + i}`,
    ),
  );
  // Earlier states stay valid; no experiences: nothing is copied.
  expect(ids(s1, a)).toEqual(['a1', 'a2']);
  expect(append(state).memories).toBe(state.memories);
});

test('the journal refuses an experience ID its owner already has, leaving no trace', () => {
  const root = mkdtempSync(join(tmpdir(), 'experience-ids-'));
  const journal = new OpenSocietyJournal(root, manifest);
  try {
    const commit = (requestId: string, ...experiences: ResidentExperience[]) =>
      journal.commit({
        actorId: 'system',
        requestId,
        fingerprint: requestId,
        capability: 'test.experiences',
        effects: { experiences },
        result: { ok: true, revision: 0, simulationTime: 0 },
      });
    commit('first', experience(a, 'a1'), experience(b, 'b1'));
    expect(() => commit('again', experience(b, 'b2'), experience(a, 'a1'))).toThrow(
      'duplicate-experience-id',
    );
    expect(journal.state.revision).toBe(1);
    // The IDs the refused commit carried are still free; another owner may use the same ID.
    commit('second', experience(b, 'b2'), experience(b, 'a1'));
    expect(journal.history.records('experience', b).map((e) => e.id)).toEqual(['b1', 'b2', 'a1']);
    expect(journal.history.has('experience', a, 'b2')).toBe(false);
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('the history store stays fast and exact as a resident accumulates many experiences', () => {
  const root = mkdtempSync(join(tmpdir(), 'history-growth-'));
  const history = new ResidentHistory(root);
  try {
    history.reset();
    let state = initialOpenSocietyState(manifest);
    const started = performance.now();
    // 2,000 commits of 25 experiences each: the state copies only the newest few per owner.
    for (let commit = 0; commit < 2000; commit++) {
      const batch = Array.from({ length: 25 }, (_, i) =>
        experience(i % 2 ? a : b, `e-${commit}-${i}`),
      );
      history.assertNewExperiences(batch);
      state = append(state, ...batch);
      history.append(batch.map((e) => ['experience', e] as const));
      history.flush();
    }
    expect(state.memories[a]!.total + state.memories[b]!.total).toBe(50_000);
    expect(history.has('experience', a, 'e-1999-1')).toBe(true);
    expect(history.has('experience', a, 'e-1999-2')).toBe(false);
    expect(history.latest('experience', b, 'e-7-4')).toEqual(experience(b, 'e-7-4'));
    expect(history.records('experience', a)).toHaveLength(24_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  } finally {
    history.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('clock-driven bookkeeping is current state, not a memory per tick', () => {
  const root = mkdtempSync(join(tmpdir(), 'tick-memories-'));
  try {
    const m = createTownManifest({ count: 2, initialization: 'settled' });
    const runtime = new OpenSocietyRuntime(root, m);
    try {
      const actor = m.residents[0]!.id;
      const before = runtime.experiences(actor).length;
      for (let hour = 0; hour < 24; hour++)
        expect(runtime.advanceTime(3_600_000, `tick-${hour}`).ok).toBe(true);
      const events = runtime.journal.commits.flatMap((c) => c.worldEvents ?? []);
      // The day really charged upkeep and moved bodies; none of it became a memory.
      expect(
        events.some(
          (e) => e.type === 'ResidentTimeSettled' && e.payload.bodies[actor] !== undefined,
        ),
      ).toBe(true);
      const added = runtime.experiences(actor).slice(before);
      const tick =
        /^(ResidentialUpkeepCharged|ResidentialUpkeepArrearsUpdated|SubsidyPaid):|^PhysiologyChanged:.*"reason":"elapsed-physiology"/;
      expect(added.filter((e) => tick.test(e.summary))).toEqual([]);
      // Events that change a body for another reason, such as falling ill, are still remembered.
      const illness = events.filter(
        (e) =>
          e.type === 'PhysiologyChanged' &&
          e.payload.reason === 'stochastic-illness' &&
          e.payload.agentId === actor,
      ).length;
      expect(added.filter((e) => e.summary.includes('stochastic-illness')).length).toBe(illness);
      const { self } = runtime.context(actor) as unknown as {
        self: { physiology: unknown; balance: unknown };
      };
      expect(self.physiology).toBeTypeOf('object');
      expect(self.balance).toBeTypeOf('number');
    } finally {
      runtime.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
