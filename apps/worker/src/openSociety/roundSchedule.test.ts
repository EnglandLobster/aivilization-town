import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  DEFAULT_OPEN_AGENT_POLICY,
  RESIDENT_MESSAGE_PACING_POLICY,
} from '@aivilization/agent-runtime';
import { createOpenSocietyManifest } from './manifest';
import { planResidentRound, postRoundAdvanceMs } from './roundSchedule';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyState } from './types';

const MIN = 60_000;
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
type Calls = readonly (readonly [string, Record<string, unknown>])[];

/** A town driven the way the runners drive it: plan, advance as told, run a round, charge cadence. */
function town(options: Parameters<typeof createOpenSocietyManifest>[0]) {
  const root = mkdtempSync(join(tmpdir(), 'round-schedule-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const r = new OpenSocietyRuntime(
    root,
    createOpenSocietyManifest({ continuity: true, ...options }),
  );
  clean.push(() => r.close());
  let n = 0;
  const plan = (limit = 10, inFlight?: ReadonlySet<string>) =>
    planResidentRound(r.state, r.manifest.policy, limit, inFlight);
  const advance = (ms: number) => expect(r.advanceTime(ms, `t${++n}`).ok).toBe(true);
  /** Everyone begins on the same world, then acts, then finishes, as in a parallel round. */
  const round = (actorIds: readonly string[], script: (actorId: string) => Calls = () => []) => {
    for (const id of actorIds) r.beginTurn(id);
    for (const id of actorIds)
      for (const [name, args] of script(id)) {
        const result = r.invoke(id, { name, arguments: args, requestId: `c${++n}` });
        expect(result.ok, `${name}: ${result.error}`).toBe(true);
      }
    for (const id of actorIds) r.finishTurn(id, { summary: 'test' });
    const cadence = postRoundAdvanceMs(r.manifest.policy);
    if (cadence !== undefined) advance(cadence);
  };
  const nextRound = (limit = 10) => {
    for (;;) {
      const next = plan(limit);
      if (next.kind === 'idle' || next.kind === 'busy') throw new Error(next.kind);
      if (next.kind === 'round') return { at: r.state.world.clock.now, ...next };
      advance(next.deltaMs);
    }
  };
  const ids = r.manifest.residents.map((x) => x.id).sort((x, y) => x.localeCompare(y));
  return { r, ids, plan, round, nextRound };
}
const waitUntil = (until: number): Calls => [['schedule.wait', { until, summary: 'later' }]];

test('residents with scattered wakes act together at the next grid instant', () => {
  const waits = [7 * MIN + 3000, 8 * MIN, 10 * MIN - 1000];
  const grid = town({ count: 3, wakeGrid: true });
  expect(grid.nextRound()).toMatchObject({ at: 0, actorIds: grid.ids, due: 3 });
  grid.round(grid.ids, (id) => waitUntil(waits[grid.ids.indexOf(id)]!));
  expect(grid.plan()).toEqual({ kind: 'advance', deltaMs: 10 * MIN });
  expect(grid.nextRound()).toMatchObject({ at: 10 * MIN, actorIds: grid.ids, due: 3 });

  // The same waits without the grid: one resident per round, at the exact wake plus cadence.
  const exact = town({ count: 3 });
  const [a, b, c] = exact.ids;
  exact.round(exact.nextRound().actorIds, (id) => waitUntil(waits[exact.ids.indexOf(id)]!));
  expect(exact.nextRound()).toMatchObject({ at: waits[0], actorIds: [a], due: 1 });
  exact.round([a!]);
  expect(exact.nextRound()).toMatchObject({ at: waits[0]! + MIN, actorIds: [b], due: 1 });
  exact.round([b!]);
  expect(exact.nextRound()).toMatchObject({ at: waits[2], actorIds: [c], due: 1 });
});

test('nobody gets two opportunities at one instant; a message after their turn waits for the next', () => {
  // No message pacing: the message wakes its recipient immediately, i.e. at the current instant.
  const t = town({ count: 2, wakeGrid: true });
  const [a, b] = t.ids as [string, string];
  expect(t.nextRound(1)).toMatchObject({ at: 0, actorIds: [a], due: 2 });
  t.round([a]);
  expect(t.nextRound(1)).toMatchObject({ at: 0, actorIds: [b], due: 1 });
  t.round([b], () => [['messages.send', { recipientId: a, content: 'hi' }]]);
  expect(t.r.state.residents[a]!.nextWakeAt).toBe(0);
  expect(t.r.state.residents[a]!.wakeReason).toMatch(/^message:/);
  expect(t.r.nextResident()).toBeUndefined();
  expect(t.plan()).toEqual({ kind: 'advance', deltaMs: 5 * MIN });
  expect(t.nextRound()).toMatchObject({ at: 5 * MIN, actorIds: [a], due: 1 });
});

test('more due residents than slots are all served at the same instant, longest-waiting first', () => {
  const t = town({ count: 5, wakeGrid: true, messagePacing: true });
  const [r1, r2, r3, r4, r5] = t.ids;
  // r5 had the first opportunity at this instant, so waits longest for the next one.
  t.round([r5!]);
  const served: (readonly string[])[] = [];
  for (let next = t.plan(2); next.kind === 'round'; next = t.plan(2)) {
    served.push(next.actorIds);
    t.round(next.actorIds);
  }
  expect(served).toEqual([
    [r1, r2],
    [r3, r4],
  ]);
  expect(t.r.state.world.clock.now).toBe(0);
  expect(t.nextRound(2)).toMatchObject({ at: 15 * MIN, actorIds: [r5, r1], due: 5 });
});

test('a message during a round wakes its recipient at a later grid instant, after pacing', () => {
  const t = town({
    count: 2,
    wakeGrid: true,
    policy: {
      ...DEFAULT_OPEN_AGENT_POLICY,
      messageWake: { ...RESIDENT_MESSAGE_PACING_POLICY, minIntervalMs: 7 * MIN },
    },
  });
  const [a, b] = t.ids as [string, string];
  expect(t.nextRound()).toMatchObject({ at: 0, actorIds: [a, b] });
  t.round([a, b], (id) => (id === a ? [['messages.send', { recipientId: b, content: 'hi' }]] : []));
  expect(t.r.state.residents[b]!.nextWakeAt).toBe(7 * MIN);
  expect(t.plan()).toEqual({ kind: 'advance', deltaMs: 10 * MIN });
  expect(t.nextRound()).toMatchObject({ at: 10 * MIN, actorIds: [b], due: 1 });
  expect(t.r.state.residents[b]!.wakeReason).toMatch(/^message:/);
});

test('an interrupted turn stays due at its instant and a handed-back turn is retried there', () => {
  const t = town({ count: 2, wakeGrid: true });
  const [a, b] = t.ids as [string, string];
  const interrupted = t.r.beginTurn(a);
  expect(t.plan()).toMatchObject({ kind: 'round', actorIds: [b, a] });
  expect(t.r.beginTurn(a).id).toBe(interrupted.id);
  t.r.finishTurn(a, { status: 'provider-error', summary: 'socket closed', requeue: true });
  expect(t.plan()).toMatchObject({ kind: 'round', actorIds: [b, a] });
});

/** The schedule before resident-wake-grid-v1: runtime.nextResident and residentWake.ts. */
function historical(state: OpenSocietyState) {
  const now = state.world.clock.now;
  const next = Object.values(state.residents)
    .filter((r) => r.nextWakeAt <= now && state.world.agents[r.actorId] !== undefined)
    .sort(
      (x, y) => x.lastTurnOrdinal - y.lastTurnOrdinal || x.actorId.localeCompare(y.actorId),
    )[0]?.actorId;
  const future = [
    ...Object.values(state.residents)
      .filter((r) => state.world.agents[r.actorId])
      .map((r) => r.nextWakeAt),
    ...Object.values(state.reminders)
      .filter((r) => !r.done)
      .map((r) => r.at),
    ...Object.values(state.world.activityTimeByAgent).map((x) => x.availableAt),
  ].filter((at) => Number.isSafeInteger(at) && at > now);
  return { next, delta: future.length ? Math.min(86400000, Math.min(...future) - now) : undefined };
}

test('a town without the policy is scheduled exactly as before', () => {
  const t = town({ count: 3, messagePacing: true });
  expect(t.r.manifest.policy.wakeGrid).toBeUndefined();
  expect(postRoundAdvanceMs(t.r.manifest.policy)).toBe(60_000);
  // Messages, an off-minute activity, an exact wait, a reminder and a plain look around.
  const scripts: ((now: number, turn: number) => Calls)[] = [
    () => [['messages.send', { recipientId: t.ids[1]!, content: 'hello' }]],
    () => [['world.sleep', { durationSeconds: 1234 }]],
    (now) => waitUntil(now + 7 * MIN + 1),
    (now, turn) => [['schedule.remind', { id: `r${turn}`, at: now + 3 * MIN + 7, text: 'look' }]],
    () => [['world.observe', { view: 'self' }]],
  ];
  let advances = 0;
  for (let step = 0, turns = 0; turns < 24; step++) {
    const expected = historical(t.r.state);
    const next = t.plan(1);
    if (expected.next === undefined) {
      advances++;
      expect(next).toEqual({ kind: 'advance', deltaMs: expected.delta });
      t.r.advanceTime(next.kind === 'advance' ? next.deltaMs : 1, `step-${step}`);
      continue;
    }
    expect(next).toMatchObject({ kind: 'round', actorIds: [expected.next] });
    expect(t.r.nextResident()).toBe(expected.next);
    const script = scripts[turns % scripts.length]!(t.r.state.world.clock.now, turns++);
    t.round([expected.next], () => script);
  }
  expect(advances).toBeGreaterThan(5);
});

test('a rolling pool plans with its running turns named: they are not due and the clock waits for them', () => {
  const t = town({ count: 3, wakeGrid: true });
  const [a, b, c] = t.ids as [string, string, string];
  t.r.beginTurn(a);
  // Unnamed, a's running turn is an interrupted one and stays due (beginTurn resumes it).
  expect(t.plan(10)).toMatchObject({ kind: 'round', actorIds: [b, c, a] });
  expect(t.plan(10, new Set([a]))).toMatchObject({ kind: 'round', actorIds: [b, c], due: 2 });
  t.r.beginTurn(b);
  t.r.finishTurn(b, { summary: 'test' });
  t.r.beginTurn(c);
  t.r.finishTurn(c, { summary: 'test' });
  // Nobody else is due at this instant, but a is still running: no advance.
  expect(t.plan(10, new Set([a]))).toEqual({ kind: 'busy' });
  t.r.finishTurn(a, { summary: 'test' });
  expect(t.plan(10)).toMatchObject({ kind: 'advance' });
  // A town without the grid holds the same barrier.
  const exact = town({ count: 1 });
  const [x] = exact.ids as [string];
  exact.r.beginTurn(x);
  expect(exact.plan(10, new Set([x]))).toEqual({ kind: 'busy' });
});

test('round planning uses the same authoritative clock: 19:00 plans to the 20:00 reflection', () => {
  const HOUR = 3_600_000;
  const t = town({ body: true, interrupts: true, messagePacing: true, wakeGrid: true });
  const now = 19 * HOUR;
  const residents = Object.fromEntries(
    Object.entries(t.r.state.residents).map(([id, resident]) => [
      id,
      { ...resident, nextWakeAt: 23 * HOUR },
    ]),
  );
  const state: OpenSocietyState = {
    ...t.r.state,
    residents,
    world: { ...t.r.state.world, clock: { ...t.r.state.world.clock, now } },
  };
  const plan = planResidentRound(state, t.r.manifest.policy, 10);
  expect(plan.kind).toBe('advance');
  if (plan.kind === 'advance') expect(plan.deltaMs).toBe(HOUR);
});
