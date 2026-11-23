import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import { isPassiveResidentTimeEvent, type WorldEvent } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './runProfile';
import { openPremisesFixture } from './testFixtures/openPremises';
import type { OpenSocietyState } from './types';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.reverse()) f();
  cleanup.length = 0;
});
const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Same seed, same people, same day: a sleeper, a student, an employer and her worker, and a broke idler. */
function town() {
  const root = mkdtempSync(join(tmpdir(), 'time-settlement-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  // A seed whose stochastic illness rolls fall outside the compared window (see the test below).
  const m = createTownManifest({
    profile: 'town-interdependent-v1',
    count: 5,
    initialization: 'settled',
    seed: 'e',
  });
  const [sleeper, student, owner, worker, idle] = m.residents.map((r) => r.id) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const agents = { ...m.initialWorld.agents };
  agents[student] = { ...agents[student]!, locationId: asLocationId('school') };
  agents[owner] = { ...agents[owner]!, locationId: asLocationId('workshop') };
  agents[worker] = { ...agents[worker]!, locationId: asLocationId('workshop'), job: null };
  agents[idle] = { ...agents[idle]!, balance: 0.05 };
  const r = new OpenSocietyRuntime(root, { ...m, initialWorld: { ...m.initialWorld, agents } });
  cleanup.push(() => r.close());
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    r.beginTurn(actor);
    const result = r.invoke(actor, { name, arguments: args, requestId: `t-${++n}` });
    r.finishTurn(actor, { summary: 'test' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
  };
  // Upkeep is charged once land has a value, from the first daily valuation on.
  expect(r.advanceTime(DAY, 'first-day').ok).toBe(true);
  ok(sleeper, 'world.sleep', { durationSeconds: 2.5 * 3600 });
  ok(student, 'world.study', { durationSeconds: 3600 });
  ok(owner, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: 'Shop',
    occupationName: 'Maker',
    initialCapital: 100,
    maxEmployees: 3,
  });
  ok(owner, 'world.post_job', { enterpriseId: 'firm', wageOffer: 100, openSlots: 3 });
  ok(worker, 'world.join_enterprise', { enterpriseId: 'firm' });
  ok(worker, 'world.work', { occupationName: 'Maker', laborSeconds: 3 * 3600 });
  const start = r.state.revision;
  const replay = () => {
    const state = structuredClone(r.state),
      bytes = readFileSync(join(root, 'journal.jsonl'));
    r.close();
    const reopened = new OpenSocietyRuntime(root);
    cleanup.push(() => reopened.close());
    expect(reopened.state).toEqual(state);
    expect(readFileSync(join(root, 'journal.jsonl'))).toEqual(bytes);
  };
  const advances = () =>
    r.journal.commits.filter((c) => c.sequence > start && c.capability === 'system.advance-time');
  return { r, replay, advances, sleeper, student, worker, idle };
}
/** Commit count and world event count are journal bookkeeping; everything else is the town. */
function withoutJournalCounters(s: OpenSocietyState) {
  return { ...s, revision: 0, worldSequence: 0 };
}
const settlements = (events: readonly WorldEvent[]) =>
  events.flatMap((e) => (e.type === 'ResidentTimeSettled' ? [e] : []));

test('six hours in one advance and in 360 one-minute advances end in the same town', () => {
  const one = town(),
    many = town();
  const before = one.r.state.world;
  expect(one.r.advanceTime(6 * HOUR, 'six-hours').ok).toBe(true);
  for (let minute = 0; minute < 360; minute++)
    expect(many.r.advanceTime(60_000, `minute-${minute}`).ok).toBe(true);

  // Bodies, sessions, balances, arrears, education, treasury, budgets, firms, wake times: all of it.
  expect(withoutJournalCounters(one.r.state)).toEqual(withoutJournalCounters(many.r.state));

  // The window really holds what it should: a sleep ending mid-interval, a finished course, paid
  // work, a growing debt for the broke resident, hourly budgets.
  const w = one.r.state.world;
  const rest = Object.values(w.residentRest!.sessions).find((s) => s.actorId === one.sleeper)!;
  expect(rest).toMatchObject({ status: 'completed', settledAt: rest.until });
  expect(rest.until).toBe(before.clock.now + 2.5 * HOUR);
  expect(
    Object.values(w.residentStudy!.process.sessions).find((s) => s.actorId === one.student)!.status,
  ).toBe('completed');
  expect(
    Object.values(w.residentLabor!.process.sessions).find((s) => s.actorId === one.worker)!.status,
  ).toBe('completed');
  expect(w.agents[one.worker]!.balance).toBeGreaterThan(before.agents[one.worker]!.balance);
  expect(w.agents[one.idle]!.upkeepArrears ?? 0).toBeGreaterThan(
    before.agents[one.idle]!.upkeepArrears ?? 0,
  );
  expect(one.r.state.residents[one.sleeper]).toMatchObject({
    nextWakeAt: rest.until,
    wakeReason: 'activity-completed',
  });
  const recorded = one.advances().flatMap((c) => c.worldEvents ?? []);
  expect(recorded.filter((e) => e.type === 'PublicBudgetSpent').length).toBeGreaterThan(0);
  // No stochastic event falls in the window: discrete events inside one long advance carry its
  // start time, a limitation that predates this record and is not what this test is about.
  expect(recorded.some((e) => e.type === 'PhysiologyChanged')).toBe(false);
  // Both towns recorded passive time as settlements only, and both replay exactly.
  for (const t of [one, many])
    expect(
      t
        .advances()
        .flatMap((c) => c.worldEvents ?? [])
        .filter(isPassiveResidentTimeEvent),
    ).toEqual([]);
  one.replay();
  many.replay();
}, 60_000);

test('an advance records each resident at most once, however many cadences it spans', () => {
  const one = town(),
    many = town();
  expect(one.r.advanceTime(6 * HOUR, 'six-hours').ok).toBe(true);
  for (let minute = 0; minute < 60; minute++)
    expect(many.r.advanceTime(60_000, `minute-${minute}`).ok).toBe(true);
  for (const commit of [...one.advances(), ...many.advances()]) {
    const events = commit.worldEvents ?? [];
    expect(events.filter(isPassiveResidentTimeEvent)).toEqual([]);
    const settled = settlements(events);
    expect(settled.length).toBeGreaterThanOrEqual(1);
    // A formal promotion is checked against the score earned until its own minute, so the
    // settlement up to that minute precedes it; nothing else splits an advance.
    const promotions = events.filter((e) => e.type === 'EducationLevelChanged').length;
    expect(settled.length).toBeLessThanOrEqual(1 + promotions);
  }
  const [long] = one.advances();
  const [record] = settlements(long!.worldEvents ?? []).slice(-1);
  // Five residents over 360 one-minute cadences used to be recorded one event at a time.
  expect(record!.payload.replaced.PhysiologyChanged).toBeGreaterThanOrEqual(5 * 360);
  expect(Object.keys(record!.payload.bodies)).toHaveLength(5);
  expect(Object.keys(record!.payload.upkeep).length).toBeGreaterThan(0);
});

test('an advance split by construction boundaries is still one settlement', () => {
  const t = openPremisesFixture(true, true, {}, { elapsedRest: true });
  t.reserve();
  t.create();
  const workMs = t.project().plan.workMs;
  t.ok(t.b, 'construction.start', {
    id: 'p',
    expectedRevision: 1,
    until: t.r.state.world.clock.now + workMs,
  });
  const start = t.r.state.revision;
  t.time(workMs);
  const [commit] = t.r.journal.commits.filter((c) => c.sequence > start);
  const events = commit!.worldEvents ?? [];
  // Construction progress is settled at every one-minute boundary inside the advance.
  expect(events.filter((e) => e.type === 'SimulationTimeAdvanced').length).toBeGreaterThan(1);
  expect(events.filter(isPassiveResidentTimeEvent)).toEqual([]);
  expect(settlements(events)).toHaveLength(1);
});
