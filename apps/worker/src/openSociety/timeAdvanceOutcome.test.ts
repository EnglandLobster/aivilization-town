import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import { applyWorldEvent, applyWorldEvents } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { digest } from './journal';
import { OpenSocietyRuntime } from './runtime';
import { openWorldPolicies, serializableWorldPolicy } from './manifest';
import { dispatchOpenWorldCommand } from './worldTools';
import { createTownManifest } from './runProfile';
import { openPremisesFixture } from './testFixtures/openPremises';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.reverse()) f();
  cleanup.length = 0;
});
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;

/**
 * The cost of advancing time may change; its outcome may not. These digests were captured from the
 * code before the time-advance computation was reworked (re-captured at aca9d180, the merge of the
 * history and limit work that changed the state shape) and pin the complete town state
 * and the journal bytes of fixed scripted towns. The journal begins with the manifest, so a
 * catalog or Skill version bump changes its digest and nothing else (re-pinned for
 * open-capabilities-v70 / town-resident-skill-v81; the state digests are unchanged).
 *
 * Re-pinned once for a deliberate outcome change: a compacted advance now keeps the world sequence
 * number its computation reached (`worldSequenceThrough`, see worldSequenceThrough.test.ts). The
 * states before and after differ only in `worldSequence` and in IDs minted from sequence numbers
 * (`productive-body-N`, `production-wage-N`, `public-work-N`); compared with those masked, both
 * towns were identical.
 */
const PINNED = {
  town: {
    state: 'b8c3299c9d88df62924e54cad100929377eabe417a7a31e50b9880c30a6d718f',
    journal: '272880e0dc9df52e9f09aefd596cb26a03c7b38cb58e0aec527f6971f54020a0',
  },
  construction: {
    state: '01bf141f73c5821ec727d4f66034dcdeafeb76e7b541142234341aef90e4999c',
    journal: '1e7346c13457a3916eaa6ba854c2d373a52cde741145be22e97c36ddd97c60f2',
  },
};

function sha256(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}
function outcome(r: OpenSocietyRuntime, root: string) {
  const state = digest(r.state),
    journal = sha256(readFileSync(join(root, 'journal.jsonl')));
  // Replay from the journal reaches the same town.
  r.close();
  const reopened = new OpenSocietyRuntime(root);
  cleanup.push(() => reopened.close());
  expect(digest(reopened.state)).toBe(state);
  return { state, journal };
}

/** The raw per-cadence events of one time step, applied as a batch and one by one. */
function batchedLikeOneByOne(r: OpenSocietyRuntime, deltaMs: number) {
  const { state, manifest } = r;
  const events = dispatchOpenWorldCommand({
    state,
    manifest,
    policies: openWorldPolicies(manifest.seed, state.world, manifest.rhythm),
    actorId: 'system',
    requestId: `batch-check-${state.revision}`,
    commandType: 'AdvanceSimulationTime',
    payload: { deltaMs },
  });
  const sequential = events.reduce(applyWorldEvent, state.world);
  expect(JSON.stringify(applyWorldEvents(state.world, events))).toBe(JSON.stringify(sequential));
}

/**
 * Sleep ending mid-advance, a course, paid resident labor, employed production, public labor, a
 * broke idler running up arrears, a reminder, hourly budgets and a daily valuation, advanced in
 * long and short steps.
 */
test('a scripted town advances to exactly the pinned outcome', () => {
  const root = mkdtempSync(join(tmpdir(), 'time-advance-outcome-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    profile: 'town-interdependent-v1',
    count: 9,
    initialization: 'settled',
    seed: 'e',
  });
  const [sleeper, student, owner, worker, idle, maker, cleaner, napper, pupil] = m.residents.map(
    (r) => r.id,
  ) as [string, string, string, string, string, string, string, string, string];
  const agents = { ...m.initialWorld.agents };
  agents[student] = { ...agents[student]!, locationId: asLocationId('school') };
  // Just below the first compulsory threshold: studying earns a formal promotion mid-advance.
  agents[pupil] = {
    ...agents[pupil]!,
    locationId: asLocationId('school'),
    educationScore: 19.99,
    educationLevel: 0,
  };
  for (const id of [owner, worker, maker, cleaner])
    agents[id] = { ...agents[id]!, locationId: asLocationId('workshop') };
  agents[worker] = { ...agents[worker]!, job: null };
  agents[maker] = { ...agents[maker]!, job: null };
  agents[cleaner] = { ...agents[cleaner]!, job: 'Cleaner' };
  agents[idle] = { ...agents[idle]!, balance: 0.05 };
  agents[owner] = {
    ...agents[owner]!,
    inventory: { ...agents[owner]!.inventory, Wood: (agents[owner]!.inventory.Wood ?? 0) + 4 },
  };
  const initialWorld = { ...m.initialWorld, agents };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  cleanup.push(() => r.close());
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    r.beginTurn(actor);
    const result = r.invoke(actor, { name, arguments: args, requestId: `t-${++n}` });
    r.finishTurn(actor, { summary: 'test' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result;
  };
  const advance = (ms: number) => {
    batchedLikeOneByOne(r, Math.min(ms, 30 * MINUTE));
    expect(r.advanceTime(ms, `advance-${++n}`).ok).toBe(true);
  };
  advance(DAY);
  ok(sleeper, 'world.sleep', { durationSeconds: 2.5 * 3600 });
  ok(student, 'world.study', { durationSeconds: 3600 });
  ok(pupil, 'world.study', { durationSeconds: 3600 });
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
  ok(maker, 'world.join_enterprise', { enterpriseId: 'firm' });
  ok(owner, 'stocks.create', { id: 'stock', title: 'Workshop stock', locationId: 'workshop' });
  ok(owner, 'stocks.deposit', { id: 'stock', expectedRevision: 1, items: { Wood: 4 } });
  ok(owner, 'production.create', {
    id: 'job',
    stockId: 'stock',
    expectedRevision: 2,
    recipeId: 'book',
    quantity: 2,
    workers: [maker],
    productName: 'Our product',
    description: 'Original words',
    enterpriseId: 'firm',
  });
  const job = r.state.world.materials!.productions.job!;
  ok(maker, 'production.start', {
    id: 'job',
    expectedRevision: job.revision,
    until: r.state.world.clock.now + job.recipe.workMs * 2,
  });
  ok(cleaner, 'world.work', { occupationName: 'Cleaner', laborSeconds: 2 * 3600 });
  ok(napper, 'schedule.remind', {
    id: 'nap',
    at: r.state.world.clock.now + 95 * MINUTE,
    text: 'wake up',
  });
  advance(6 * HOUR);
  ok(napper, 'world.sleep', { durationSeconds: 40 * 60 });
  ok(sleeper, 'world.sleep', { durationSeconds: 7 * 60 });
  ok(student, 'world.study', { durationSeconds: 1800 });
  for (let i = 0; i < 3; i++) advance(MINUTE);
  advance(7 * MINUTE);
  advance(45 * MINUTE);
  ok(worker, 'world.work', { occupationName: 'Maker', laborSeconds: 3600 });
  advance(2 * HOUR);
  // The script really covers what it should.
  const w = r.state.world;
  const sessions = <T extends { actorId: string }>(
    table: Readonly<Record<string, T>>,
    id: string,
  ) => Object.values(table).filter((s) => s.actorId === id);
  expect([...new Set(sessions(w.residentRest!.sessions, sleeper).map((s) => s.status))]).toEqual([
    'completed',
  ]);
  expect([
    ...new Set(sessions(w.residentStudy!.process.sessions, student).map((s) => s.status)),
  ]).toEqual(['completed']);
  expect([
    ...new Set(sessions(w.residentLabor!.process.sessions, worker).map((s) => s.status)),
  ]).toEqual(['completed']);
  expect([
    ...new Set(sessions(w.publicLabor!.process.sessions, cleaner).map((s) => s.status)),
  ]).toEqual(['completed']);
  expect(w.agents[pupil]!.educationLevel).toBeGreaterThan(0);
  expect(w.materials!.productions.job!.progressMs).toBe(job.recipe.workMs * 2);
  expect(w.agents[idle]!.upkeepArrears ?? 0).toBeGreaterThan(0);
  expect(Object.values(r.state.reminders)).toEqual([]);
  const recorded = r.journal.commits
    .filter((c) => c.capability === 'system.advance-time')
    .flatMap((c) => c.worldEvents ?? []);
  expect(recorded.filter((e) => e.type === 'PublicBudgetSpent').length).toBeGreaterThan(0);
  expect(recorded.filter((e) => e.type === 'EducationLevelChanged').length).toBeGreaterThan(0);
  expect(recorded.filter((e) => e.type === 'ResidentTimeSettled').length).toBeGreaterThan(8);
  expect(outcome(r, root)).toEqual(PINNED.town);
}, 120_000);

test('an advance split by construction boundaries reaches the pinned outcome', () => {
  const t = openPremisesFixture(true, true, {}, { elapsedRest: true });
  t.reserve();
  t.create();
  const workMs = t.project().plan.workMs;
  t.ok(t.d, 'world.sleep', { durationSeconds: 3600 });
  t.ok(t.b, 'construction.start', {
    id: 'p',
    expectedRevision: 1,
    until: t.r.state.world.clock.now + workMs,
  });
  t.time(workMs + 5 * MINUTE);
  t.time(HOUR);
  expect(outcome(t.r, t.root)).toEqual(PINNED.construction);
}, 120_000);
