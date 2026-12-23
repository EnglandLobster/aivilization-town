import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';
import type { WorldEvent } from '@aivilization/world';
import { createOpenSocietyManifest } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyState } from './types';
import { TOWN_BODY_TERMS } from './townBodyTerms';
import { nextBodyBoundary, nextCheckpointAt } from './interrupts/checkpoints';
import {
  consumeDeliveredInterrupts,
  owedWake,
  withInterruptSignals,
} from './interrupts/interruptDelivery';
import { bodyThresholdSource } from './interrupts/sources';
import { firstAxisCrossing, firstThresholdInstant } from './interrupts/thresholdInstant';
import { SMALL_COUNTY_TEST_DEFINITION } from './testFixtures/smallTownDefinition';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const QUANTUM = 300_000;
const MINUTE = 60_000;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

type World = OpenSocietyState['world'];
type MutableWorld = Omit<
  { -readonly [K in keyof World]: World[K] },
  'clock' | 'agents' | 'activityTimeByAgent' | 'publicTransit' | 'transitByAgent' | 'publicLabor'
> & {
  clock: { -readonly [K in keyof World['clock']]: World['clock'][K] };
  agents: Record<string, World['agents'][string]>;
  activityTimeByAgent: Record<string, World['activityTimeByAgent'][string]>;
  publicTransit?: NonNullable<World['publicTransit']>;
  transitByAgent?: NonNullable<World['transitByAgent']>;
  publicLabor?: NonNullable<World['publicLabor']>;
};
type MutableState = Omit<OpenSocietyState, 'world' | 'residents'> & {
  world: MutableWorld;
  residents: Record<string, OpenSocietyState['residents'][string]>;
};

type TownOptions = {
  readonly interrupts?: boolean;
  readonly addressedWake?: boolean;
  readonly policy?: OpenAgentInterruptsPolicy;
};

function town(options: TownOptions = {}) {
  const root = mkdtempSync(join(tmpdir(), 'resident-interrupts-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const interrupts = options.interrupts ?? true;
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 3,
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    addressedWake: options.addressedWake ?? true,
    ...(interrupts ? { interrupts: options.policy ?? true } : {}),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const [a, b, c] = manifest.residents.map((resident) => resident.id) as [string, string, string];
  let call = 0;
  const now = () => runtime.state.world.clock.now;
  const turn = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `i${++call}` });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    runtime.finishTurn(actor, { summary: 'test' });
    return result;
  };
  const advance = (ms: number) => {
    const result = runtime.advanceTime(ms, `a${++call}`);
    expect(result.ok, result.error).toBe(true);
    return result;
  };
  const wake = (id: string) => runtime.state.residents[id]!;
  const clock = () => ({
    wakeGridQuantumMs: QUANTUM,
    dayLengthMs: DAY,
    physiology: {
      decay: { energyPerHour: 1, satietyPerHour: 2 },
      deprivation: { energyThreshold: 20, healthDecayPerSecond: 2 / 3600, minHealth: 10 },
    },
  });
  return { root, manifest, runtime, a, b, c, now, turn, advance, wake, clock };
}

const mutable = (state: OpenSocietyState): MutableState => structuredClone(state);

const setResident = (
  state: MutableState,
  id: string,
  value: OpenSocietyState['residents'][string],
) => {
  state.residents = { ...state.residents, [id]: value };
};
const setAgent = (
  state: MutableState,
  id: string,
  value: OpenSocietyState['world']['agents'][string],
) => {
  state.world.agents = { ...state.world.agents, [id]: value };
};
const setActivity = (
  state: MutableState,
  id: string,
  value: OpenSocietyState['world']['activityTimeByAgent'][string],
) => {
  state.world.activityTimeByAgent = { ...state.world.activityTimeByAgent, [id]: value };
};
const clearActivity = (state: MutableState, id: string) => {
  const activities = { ...state.world.activityTimeByAgent };
  delete activities[id];
  state.world.activityTimeByAgent = activities;
};

const activity = (
  agentId: World['activityTimeByAgent'][string]['agentId'],
  settlementTiming: 'effects-during-activity' | 'effects-at-completion' | 'effects-at-commit',
  startedAt: number,
  availableAt: number,
): World['activityTimeByAgent'][string] => ({
  agentId,
  activity: 'sleep' as const,
  commandType: 'AgentSleep' as const,
  policyVersion: 'resident-activity-progress-v1' as const,
  settlementTiming,
  startedAt,
  durationSeconds: (availableAt - startedAt) / 1000,
  availableAt,
  committedAt: startedAt,
});

function arrears(agentId: string, index: number, previous: number, next: number): WorldEvent {
  return {
    type: 'EnterpriseWageArrearsUpdated',
    payload: {
      enterpriseId: `enterprise-${index}`,
      agentId,
      wageAmount: next,
      paidAmount: 0,
      previousArrears: previous,
      nextArrears: next,
    },
  } as unknown as WorldEvent;
}

describe('checkpoint rule', () => {
  test('idle, resting, labouring, waiting, riding and old commit-once activities', () => {
    const t = town();
    const state = mutable(t.runtime.state);
    const now = 3_600_000;
    state.world.clock.now = now;

    expect(nextCheckpointAt(state, t.a, now, t.clock())).toBe(now);

    setActivity(state, t.a, {
      ...activity(
        t.a as World['activityTimeByAgent'][string]['agentId'],
        'effects-during-activity',
        now,
        now + 4 * HOUR,
      ),
      agentId: t.a as World['activityTimeByAgent'][string]['agentId'],
    });
    expect(nextCheckpointAt(state, t.a, now, t.clock())).toBe(now + HOUR);

    // A checkpoint that is not on the grid is aligned up to it.
    setActivity(state, t.a, {
      ...activity(
        t.a as World['activityTimeByAgent'][string]['agentId'],
        'effects-during-activity',
        now - 7 * MINUTE,
        now + 4 * HOUR,
      ),
      agentId: t.a as World['activityTimeByAgent'][string]['agentId'],
    });
    expect(nextCheckpointAt(state, t.a, now, t.clock())).toBe(6_900_000);

    setActivity(state, t.a, {
      ...activity(
        t.a as World['activityTimeByAgent'][string]['agentId'],
        'effects-at-completion',
        now,
        now + 2 * HOUR,
      ),
      agentId: t.a as World['activityTimeByAgent'][string]['agentId'],
    });
    expect(nextCheckpointAt(state, t.a, now, t.clock())).toBe(now + HOUR);

    setActivity(state, t.a, {
      ...activity(
        t.a as World['activityTimeByAgent'][string]['agentId'],
        'effects-at-commit',
        now,
        now + 2 * HOUR,
      ),
      agentId: t.a as World['activityTimeByAgent'][string]['agentId'],
    });
    expect(nextCheckpointAt(state, t.a, now, t.clock())).toBe(now + 2 * HOUR);

    clearActivity(state, t.a);
    state.world.publicTransit = {
      rides: { [t.a]: { departureAt: now + 30 * MINUTE } },
    } as unknown as NonNullable<OpenSocietyState['world']['publicTransit']>;
    expect(nextCheckpointAt(state, t.a, now, t.clock())).toBe(now);

    delete state.world.publicTransit;
    state.world.transitByAgent = {
      [t.a]: { arrivesAt: now + 42 * MINUTE },
    } as unknown as NonNullable<OpenSocietyState['world']['transitByAgent']>;
    expect(nextCheckpointAt(state, t.a, now, t.clock())).toBe(now + 45 * MINUTE);
  });

  test('every next-checkpoint signal is delivered within one interval plus a grid quantum', () => {
    const t = town();
    const now = 3_600_000;
    const states: { name: string; setup: (state: MutableState) => void }[] = [
      { name: 'idle', setup: () => {} },
      {
        name: 'rest',
        setup: (state) =>
          setActivity(state, t.a, {
            ...activity(
              t.a as World['activityTimeByAgent'][string]['agentId'],
              'effects-during-activity',
              now,
              now + 8 * HOUR,
            ),
          }),
      },
      {
        name: 'waiting',
        setup: (state) => {
          state.world.publicTransit = {
            rides: { [t.a]: { departureAt: now + 30 * MINUTE } },
          } as unknown as NonNullable<OpenSocietyState['world']['publicTransit']>;
        },
      },
      {
        name: 'riding',
        setup: (state) => {
          state.world.transitByAgent = {
            [t.a]: { arrivesAt: now + 42 * MINUTE },
          } as unknown as NonNullable<OpenSocietyState['world']['transitByAgent']>;
        },
      },
    ];
    for (const entry of states) {
      const state = mutable(t.runtime.state);
      state.world.clock.now = now;
      state.residents[t.a] = { ...state.residents[t.a]!, nextWakeAt: now + 30 * HOUR };
      entry.setup(state);
      const out = withInterruptSignals(
        state,
        t.manifest.policy,
        { worldEvents: [arrears(t.a, 0, 0, 1)] },
        'system',
        now,
        undefined,
        t.clock(),
      );
      const signal = out.residents!.find((resident) => resident.actorId === t.a)!.attention!
        .pending[0]!;
      const bound = entry.name === 'riding' ? 42 * MINUTE + QUANTUM : 3_600_000 + QUANTUM;
      expect(signal.deliverAt - signal.detectedAt, entry.name).toBeLessThanOrEqual(bound);
    }
  });

  test('without the policy the checkpoint is undefined, so scheduling is unchanged', () => {
    const t = town({ interrupts: false });
    expect(nextCheckpointAt(t.runtime.state, t.a, t.now())).toBeUndefined();
    expect(nextBodyBoundary(t.runtime.state)).toBeUndefined();
  });
});

describe('signal delivery', () => {
  test('an 8-hour sleep receives a private message at the next checkpoint, not at waking', () => {
    const t = town();
    const started = t.now();
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(10 * MINUTE);
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'are you awake' });
    const messageId = Object.keys(t.runtime.state.information.messages).at(-1)!;
    const signal = t
      .wake(t.b)
      .attention!.pending.find(
        (entry) => entry.type === 'addressed' && entry.key === `message:${messageId}`,
      );
    expect(signal).toBeDefined();
    expect(signal!.deliverAt).toBe(started + HOUR);
    expect(signal!.deliverAt - signal!.detectedAt).toBeLessThanOrEqual(HOUR + QUANTUM);
    expect(t.wake(t.b).nextWakeAt).toBe(started + HOUR);
    expect(t.wake(t.b).wakeReason).toBe(`interrupt:addressed:message:${messageId}`);

    // Reaching the checkpoint stops the clock at it; the next opportunity consumes it once.
    t.advance(50 * MINUTE);
    expect(t.now()).toBe(started + HOUR);
    t.runtime.beginTurn(t.b);
    expect(t.wake(t.b).attention!.pending).toHaveLength(0);
    expect(t.wake(t.b).attention!.delivered).toContain(`addressed:message:${messageId}`);
    const experience = t.runtime.state.memories[t.b]?.recent.at(-1);
    expect(experience?.summary).toContain('Addressed to you');
    t.runtime.finishTurn(t.b, { summary: 'read it' });
  });

  test('a town without the hook still waits for sleep to end', () => {
    const t = town({ interrupts: false, addressedWake: false });
    const started = t.now();
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(10 * MINUTE);
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'hi' });
    expect(t.wake(t.b).nextWakeAt).toBe(started + 8 * HOUR);
    expect(t.wake(t.b).wakeReason).not.toMatch(/^interrupt:/);
  });

  test('wage arrears and lapsed public pay become checkpoint signals', () => {
    const t = town();
    const now = t.now();
    const state = mutable(t.runtime.state);
    state.world.clock.now = now;
    setResident(state, t.a, { ...state.residents[t.a]!, nextWakeAt: now + 10 * HOUR });
    const effects = { worldEvents: [arrears(t.a, 0, 0, 5), arrears(t.a, 1, 0, 3)] };
    const out = withInterruptSignals(
      state,
      t.manifest.policy,
      effects,
      'system',
      now,
      undefined,
      t.clock(),
    );
    const resident = out.residents!.find((entry) => entry.actorId === t.a)!;
    expect(resident.nextWakeAt).toBe(now);
    expect(resident.wakeReason).toMatch(/^interrupt:wage-unpaid:claim:/);
    expect(resident.attention!.pending.map((entry) => entry.type)).toEqual([
      'wage-unpaid',
      'wage-unpaid',
    ]);

    const lapsed = mutable(state);
    lapsed.world.publicLabor = {
      process: { sessions: {}, activeByActor: {} },
    } as unknown as NonNullable<OpenSocietyState['world']['publicLabor']>;
    const session = {
      id: 'session-1',
      actorId: t.a,
      locationId: 'town-square',
      revision: 1,
      startedAt: now - HOUR,
      until: now + HOUR,
      settledAt: now,
      elapsedMs: HOUR,
      earnedCents: 10,
      paidCents: 5,
      withheldCents: 1,
      refundedCents: 0,
      lapsedCents: 4,
      status: 'active' as const,
      terms: { energyCostPerHour: 5, satietyCostPerHour: 3 },
    };
    const publicPay = {
      type: 'PublicLaborCommitted',
      payload: {
        actorId: 'system',
        policyVersion: 'resident-public-labor-v2',
        events: [{ type: 'PublicLaborSessionChanged', previousRevision: 0, session }],
        transactions: [],
      },
    } as unknown as WorldEvent;
    const voided = withInterruptSignals(
      lapsed,
      t.manifest.policy,
      { worldEvents: [publicPay] },
      'system',
      now,
      undefined,
      t.clock(),
    );
    const after = voided.residents!.find((entry) => entry.actorId === t.a)!;
    const notice = after.attention!.pending.find((entry) => entry.type === 'wage-voided');
    expect(notice?.key).toBe('session:session-1');
    expect(notice?.summary).toContain('4 in total');

    // A later, larger lapse of the same session is the same signal, not a new key.
    const applied = mutable(lapsed);
    for (const resident of voided.residents ?? []) setResident(applied, resident.actorId, resident);
    const larger = {
      ...publicPay,
      payload: {
        ...publicPay.payload,
        events: [
          {
            type: 'PublicLaborSessionChanged',
            previousRevision: 1,
            session: { ...session, revision: 2, lapsedCents: 9 },
          },
        ],
      },
    } as unknown as WorldEvent;
    const again = withInterruptSignals(
      applied,
      t.manifest.policy,
      { worldEvents: [larger] },
      'system',
      now,
      undefined,
      t.clock(),
    );
    const againResident =
      again.residents?.find((entry) => entry.actorId === t.a) ?? applied.residents[t.a]!;
    expect(
      againResident.attention!.pending.filter((entry) => entry.type === 'wage-voided'),
    ).toHaveLength(1);
  });

  test('a full notice queue still accepts an immediate signal and stops the body', () => {
    const t = town({
      policy: { ...TOWN_BODY_TERMS.interrupts, maxPendingSignals: 1 },
    });
    const now = t.now();
    const state = mutable(t.runtime.state);
    state.world.clock.now = now;
    setResident(state, t.a, { ...state.residents[t.a]!, nextWakeAt: now + 10 * HOUR });
    const notice = withInterruptSignals(
      state,
      t.manifest.policy,
      { worldEvents: [arrears(t.a, 0, 0, 5)] },
      'system',
      now,
      undefined,
      t.clock(),
    );
    const filled = mutable(state);
    for (const resident of notice.residents ?? []) setResident(filled, resident.actorId, resident);
    expect(filled.residents[t.a]!.attention!.pending).toHaveLength(1);

    const before = mutable(filled);
    const after = mutable(filled);
    setAgent(before, t.a, {
      ...before.world.agents[t.a]!,
      physiology: { energy: 100, satiety: 100, health: 100 },
    });
    setAgent(after, t.a, {
      ...after.world.agents[t.a]!,
      physiology: { energy: 10, satiety: 10, health: 10 },
    });
    const out = withInterruptSignals(
      before,
      t.manifest.policy,
      {},
      'system',
      now,
      after,
      t.clock(),
    );
    const resident = out.residents!.find((entry) => entry.actorId === t.a)!;
    expect(
      resident.attention!.pending.filter((entry) => entry.urgency === 'immediate'),
    ).toHaveLength(3);
    expect(resident.attention!.suppressed).toBe(0);
    expect(resident.attention!.pending.some((entry) => entry.urgency === 'immediate')).toBe(true);
  });

  test('the same key is delivered once; a new day of the same kind is a new signal', () => {
    const t = town();
    const now = t.now();
    const state = mutable(t.runtime.state);
    state.world.clock.now = now;
    setResident(state, t.a, { ...state.residents[t.a]!, nextWakeAt: now + 10 * HOUR });
    const effects = { worldEvents: [arrears(t.a, 0, 0, 5)] };
    const first = withInterruptSignals(
      state,
      t.manifest.policy,
      effects,
      'system',
      now,
      undefined,
      t.clock(),
    );
    const applied = mutable(state);
    for (const resident of first.residents ?? []) setResident(applied, resident.actorId, resident);
    const second = withInterruptSignals(
      applied,
      t.manifest.policy,
      effects,
      'system',
      now,
      undefined,
      t.clock(),
    );
    expect(second).toBe(effects);

    const before = mutable(state);
    const after = mutable(state);
    setAgent(before, t.a, {
      ...before.world.agents[t.a]!,
      physiology: { energy: 100, satiety: 100, health: 100 },
    });
    setAgent(after, t.a, {
      ...after.world.agents[t.a]!,
      physiology: { energy: 10, satiety: 10, health: 10 },
    });
    const day0 = bodyThresholdSource.detect({
      state: before,
      effects: {},
      after,
      actorId: 'system',
      at: 0,
      policy: t.manifest.policy,
      clock: t.clock(),
    });
    after.world.clock.now = DAY + 1;
    const day1 = bodyThresholdSource.detect({
      state: before,
      effects: {},
      after,
      actorId: 'system',
      at: DAY + 1,
      policy: t.manifest.policy,
      clock: t.clock(),
    });
    expect(day0.map((hit) => hit.signal.key)).toContain('satiety:day-0');
    expect(day1.map((hit) => hit.signal.key)).toContain('satiety:day-1');
  });

  test('a Stage 1 town keeps the pinned cap-one checkpoint coalescing and cached revisions', () => {
    const t = town({
      policy: { ...TOWN_BODY_TERMS.interrupts, maxCheckpointWakesPerDay: 1 },
    });
    const now = 3_600_000;
    const state = mutable(t.runtime.state);
    state.world.clock.now = now;
    setResident(state, t.a, { ...state.residents[t.a]!, nextWakeAt: now + 10 * HOUR });
    const out = withInterruptSignals(
      state,
      t.manifest.policy,
      { worldEvents: [arrears(t.a, 1, 0, 1), arrears(t.a, 2, 0, 1)] },
      'system',
      now,
      undefined,
      t.clock(),
    );
    const resident = out.residents!.find((entry) => entry.actorId === t.a)!;
    // The pinned Stage 1 code counted the already-reserved instant and suppressed the second.
    expect(resident.attention!.suppressed).toBe(1);
    for (const pending of resident.attention!.pending)
      expect(Object.hasOwn(pending, 'budgetSuppressed')).toBe(false);

    const first = t.runtime.advanceTime(1_000, 'stage1-cached');
    const second = t.runtime.advanceTime(1_000, 'stage1-cached');
    expect(second).toEqual(first);
  });

  test('the daily checkpoint budget throttles only next-checkpoint signals', () => {
    const t = town({
      policy: { ...TOWN_BODY_TERMS.interrupts, maxCheckpointWakesPerDay: 2 },
    });
    const now = 3_600_000;
    const state = mutable(t.runtime.state);
    state.world.clock.now = now;
    setResident(state, t.a, { ...state.residents[t.a]!, nextWakeAt: now + 10 * HOUR });
    const effects = { worldEvents: [0, 1, 2, 3].map((i) => arrears(t.a, i, 0, i + 1)) };
    const out = withInterruptSignals(
      state,
      t.manifest.policy,
      effects,
      'system',
      now,
      undefined,
      t.clock(),
    );
    const resident = out.residents!.find((entry) => entry.actorId === t.a)!;
    // Four notices at one instant are one checkpoint wake, not four budget units.
    expect(resident.attention!.pending).toHaveLength(4);
    expect(resident.attention!.suppressed).toBe(0);
    expect(resident.attention!.deliveredToday.count).toBe(0);
    expect(resident.nextWakeAt).toBe(now);

    // Once the day's actual checkpoint wakes are spent, further notices are held back.
    const spent = mutable(state);
    setResident(spent, t.a, {
      ...spent.residents[t.a]!,
      attention: {
        pending: [],
        suppressed: 0,
        delivered: [],
        deliveredToday: { day: 0, count: 2 },
        reflection: { dayFraction: 20 / 24 },
      },
    });
    const throttled = withInterruptSignals(
      spent,
      t.manifest.policy,
      { worldEvents: [arrears(t.a, 9, 0, 1)] },
      'system',
      now,
      undefined,
      t.clock(),
    );
    const throttledResident = throttled.residents!.find((entry) => entry.actorId === t.a)!;
    expect(throttledResident.attention!.suppressed).toBe(1);

    // An immediate signal is never throttled by the checkpoint budget.
    const before = mutable(state);
    const after = mutable(state);
    for (const id of [t.a, t.b, t.c])
      setAgent(before, id, {
        ...before.world.agents[id]!,
        physiology: { energy: 100, satiety: 100, health: 100 },
      });
    setAgent(after, t.a, {
      ...after.world.agents[t.a]!,
      physiology: { energy: 10, satiety: 10, health: 10 },
    });
    const immediate = withInterruptSignals(
      before,
      t.manifest.policy,
      {},
      'system',
      now,
      after,
      t.clock(),
    );
    const immediateResident = immediate.residents!.find((entry) => entry.actorId === t.a)!;
    expect(immediateResident.attention!.pending).toHaveLength(3);
    expect(immediateResident.attention!.suppressed).toBe(0);
    expect(immediateResident.wakeReason).toMatch(/^interrupt:body-threshold:/);
  });
});

describe('reflection point', () => {
  test('once per day, and a long shift hands back at the next checkpoint', () => {
    const t = town({
      policy: {
        ...TOWN_BODY_TERMS.interrupts,
        bodyThresholds: { satiety: 0, energy: 0, health: 0 },
      },
    });
    t.turn(t.a, 'schedule.wait', { until: 30 * HOUR, summary: 'later' });
    // Day 0's reflection is at 20 sim hours.
    while (t.now() < 20 * HOUR) t.advance(20 * HOUR - t.now());
    expect(t.now()).toBe(20 * HOUR);
    expect(t.wake(t.a).wakeReason).toMatch(/^interrupt:daily-reflection:day-0$/);
    t.runtime.beginTurn(t.a);
    expect(t.wake(t.a).attention!.reflection.lastDay).toBe(0);
    expect(t.wake(t.a).attention!.delivered).toContain('daily-reflection:day-0');
    t.runtime.finishTurn(t.a, { summary: 'same as usual' });
    t.runtime.beginTurn(t.b);
    t.runtime.finishTurn(t.b, { summary: 'same as usual' });
    t.runtime.beginTurn(t.c);
    t.runtime.finishTurn(t.c, { summary: 'same as usual' });

    while (t.now() < 44 * HOUR) t.advance(44 * HOUR - t.now());
    expect(t.now()).toBe(44 * HOUR);
    t.runtime.beginTurn(t.a);
    t.runtime.finishTurn(t.a, { summary: 'same as usual' });
    while (t.now() < 68 * HOUR) t.advance(68 * HOUR - t.now());
    expect(t.now()).toBe(68 * HOUR);
    t.runtime.beginTurn(t.a);
    expect(t.wake(t.a).attention!.reflection.lastDay).toBe(2);
    expect(
      t.wake(t.a).attention!.delivered.filter((key) => key.startsWith('daily-reflection:')),
    ).toEqual(['daily-reflection:day-0', 'daily-reflection:day-1', 'daily-reflection:day-2']);
    t.runtime.finishTurn(t.a, { summary: 'same as usual' });
  });

  test('a shift that crosses the reflection point delivers it at the next checkpoint', () => {
    const t = town({
      policy: {
        ...TOWN_BODY_TERMS.interrupts,
        bodyThresholds: { satiety: 0, energy: 0, health: 0 },
      },
    });
    t.turn(t.a, 'schedule.wait', { until: 22 * HOUR, summary: 'later' });
    while (t.now() < 19 * HOUR + 30 * MINUTE) t.advance(19 * HOUR + 30 * MINUTE - t.now());
    expect(t.now()).toBe(19 * HOUR + 30 * MINUTE);
    t.turn(t.a, 'world.sleep', { durationSeconds: 2 * 3600 });
    t.advance(HOUR);
    expect(t.now()).toBe(20 * HOUR);
    expect(t.wake(t.a).nextWakeAt).toBe(20 * HOUR + 30 * MINUTE);
    expect(t.wake(t.a).wakeReason).toBe('interrupt:daily-reflection:day-0');
  });
});

describe('body-threshold prediction', () => {
  test('the halving search agrees with a quantum-step walk', () => {
    const ratePerHour = 12;
    const line = 20;
    const probe = (at: number) => 100 - (ratePerHour * at) / HOUR;
    const crossing = firstAxisCrossing({ from: 0, until: 8 * HOUR, line, probe })!;
    let stepped: number | undefined;
    for (let at = 0; at <= 8 * HOUR; at += QUANTUM)
      if (probe(at) < line) {
        stepped = at;
        break;
      }
    expect(stepped).toBeDefined();
    expect(Math.ceil(crossing / QUANTUM) * QUANTUM).toBe(stepped);
    const all = firstThresholdInstant({
      from: 0,
      until: 8 * HOUR,
      thresholds: { satiety: line, energy: line, health: line },
      probe: (at) => ({ satiety: probe(at), energy: 100, health: 100 }),
    });
    expect(all).toBe(crossing);
  });

  test('time advancement stops at the predicted crossing, not past it', () => {
    const root = mkdtempSync(join(tmpdir(), 'resident-threshold-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const manifest = createOpenSocietyManifest({
      definition: SMALL_COUNTY_TEST_DEFINITION,
      count: 3,
      continuity: true,
      elapsedRest: true,
      messagePacing: true,
      wakeGrid: true,
      addressedWake: true,
      vitality: true,
      publicGovernance: true,
      residentProvision: true,
      interrupts: {
        ...TOWN_BODY_TERMS.interrupts,
        bodyThresholds: { satiety: 20, energy: 0, health: 0 },
      },
    });
    const agentId = manifest.residents[0]!.id;
    const world = structuredClone(manifest.initialWorld) as unknown as MutableWorld;
    world.agents[agentId] = {
      ...world.agents[agentId]!,
      balance: 0,
      inventory: {},
      physiology: { energy: 100, satiety: 21.3, health: 100 },
    };
    const runtime = new OpenSocietyRuntime(root, { ...manifest, initialWorld: world });
    clean.push(() => runtime.close());
    runtime.beginTurn(agentId);
    const waiting = runtime.invoke(agentId, {
      name: 'schedule.wait',
      arguments: { until: runtime.state.world.clock.now + 6 * HOUR, summary: 'later' },
      requestId: 'threshold-wait',
    });
    expect(waiting.ok, waiting.error).toBe(true);
    runtime.finishTurn(agentId, { summary: 'waiting' });
    const before = runtime.state.world.clock.now;
    const advanced = runtime.advanceTime(4 * HOUR, 'threshold-advance');
    expect(advanced.ok, advanced.error).toBe(true);
    const satiety = runtime.state.world.agents[agentId]!.physiology.satiety;
    expect(satiety).toBeLessThan(20);
    // 21.3 -> 20 at 2/h is 0.65 h; the first grid point below it is 2.4 h.
    expect(runtime.state.world.clock.now - before).toBe(8 * QUANTUM);
    expect(runtime.state.residents[agentId]!.wakeReason).toBe(
      'interrupt:body-threshold:satiety:day-0',
    );
  });
});

describe('no-policy identity and replay', () => {
  test('without the policy the historical attention path is unchanged', () => {
    const t = town({ interrupts: false, addressedWake: false });
    const started = t.now();
    t.turn(t.b, 'world.sleep', { durationSeconds: 4 * 3600 });
    t.advance(30 * MINUTE + MINUTE);
    const effects = { experiences: [] };
    expect(withInterruptSignals(t.runtime.state, t.manifest.policy, effects, t.a, t.now())).toBe(
      effects,
    );
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'hi' });
    expect(t.wake(t.b).nextWakeAt).toBe(started + 4 * HOUR);
    expect(t.wake(t.b).wakeReason).not.toMatch(/^interrupt:/);
  });

  test('signals come only from the journal: reopening reproduces pending and delivered', () => {
    const t = town();
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(10 * MINUTE);
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'hello' });
    t.advance(50 * MINUTE);
    t.runtime.beginTurn(t.b);
    t.runtime.finishTurn(t.b, { summary: 'read it' });
    const saved = structuredClone(t.runtime.state);
    const journal = readFileSync(join(t.root, 'journal.jsonl'));
    t.runtime.close();
    const reopened = new OpenSocietyRuntime(t.root);
    clean.push(() => reopened.close());
    expect(reopened.state).toEqual(saved);
    expect(readFileSync(join(t.root, 'journal.jsonl'))).toEqual(journal);
    const consumed = consumeDeliveredInterrupts(
      reopened.state,
      t.b,
      reopened.state.world.clock.now,
      reopened.manifest.policy,
      'turn-replay',
      t.clock(),
    );
    expect(consumed).toBeUndefined();
  });

  test('an immediate signal stops an active body intent without touching body files', () => {
    const t = town();
    const now = t.now();
    const state = mutable(t.runtime.state);
    state.world.clock.now = now;
    setResident(state, t.a, {
      ...state.residents[t.a]!,
      nextWakeAt: now + 10 * HOUR,
      body: {
        intent: {
          version: 'resident-body-v1',
          id: 'intent-1',
          origin: { kind: 'resident' },
          note: 'go',
          createdAt: now,
          createdRevision: 1,
          validUntil: now + DAY,
          legs: [],
          bound: [],
          leg: 0,
          step: 0,
          status: 'active',
          stage: 'leaving',
          stageSince: now,
        },
      },
    });
    const before = mutable(state);
    const after = mutable(state);
    for (const id of [t.a, t.b, t.c])
      setAgent(before, id, {
        ...before.world.agents[id]!,
        physiology: { energy: 100, satiety: 100, health: 100 },
      });
    setAgent(after, t.a, {
      ...after.world.agents[t.a]!,
      physiology: { energy: 10, satiety: 10, health: 10 },
    });
    const out = withInterruptSignals(
      before,
      t.manifest.policy,
      {},
      'system',
      now,
      after,
      t.clock(),
    );
    const resident = out.residents!.find((entry) => entry.actorId === t.a)!;
    expect(resident.body!.intent!.status).toBe('stopped');
    expect(resident.body!.intent!.stop).toMatchObject({ reason: 'interrupted', leg: 0 });
  });
});

describe('nextBodyBoundary', () => {
  test('reports a pending checkpoint, the reflection point and a predicted crossing', () => {
    const t = town();
    const state = mutable(t.runtime.state);
    const now = 3_600_000;
    state.world.clock.now = now;
    setAgent(state, t.a, {
      ...state.world.agents[t.a]!,
      physiology: { energy: 100, satiety: 100, health: 100 },
    });
    setResident(state, t.a, {
      ...state.residents[t.a]!,
      attention: {
        pending: [
          {
            type: 'addressed',
            key: 'message:m1',
            urgency: 'next-checkpoint',
            detectedAt: now,
            deliverAt: now + 30 * MINUTE,
            summary: 'Addressed to you.',
            sourceIds: ['m1'],
          },
        ],
        suppressed: 0,
        deliveredToday: { day: 0, count: 0 },
        delivered: [],
        reflection: { dayFraction: 20 / 24 },
      },
    });
    expect(nextBodyBoundary(state, t.a, t.clock())).toBe(now + 30 * MINUTE);

    setResident(state, t.a, {
      ...state.residents[t.a]!,
      attention: {
        pending: [],
        suppressed: 0,
        deliveredToday: { day: 0, count: 0 },
        delivered: [],
        reflection: { dayFraction: 20 / 24 },
      },
    });
    const clock = {
      ...t.clock(),
      physiology: { decay: { energyPerHour: 0, satietyPerHour: 12 } },
    };
    setAgent(state, t.a, {
      ...state.world.agents[t.a]!,
      physiology: { energy: 100, satiety: 21, health: 100 },
    });
    const crossing = nextBodyBoundary(state, t.a, clock)!;
    expect(crossing).toBeGreaterThan(now);
    expect(crossing).toBeLessThanOrEqual(now + 10 * MINUTE);
    expect(crossing).toBeLessThan(20 * HOUR);
  });
});

test('one batch keeps the latest cumulative wage summary for the same session', () => {
  const t = town();
  const now = t.now();
  const state = mutable(t.runtime.state);
  state.world.clock.now = now;
  setResident(state, t.a, { ...state.residents[t.a]!, nextWakeAt: now + 10 * HOUR });
  state.world.publicLabor = {
    process: { sessions: {}, activeByActor: {} },
  } as unknown as NonNullable<OpenSocietyState['world']['publicLabor']>;
  const session = {
    id: 'session-batch',
    actorId: t.a,
    locationId: 'town-square',
    revision: 1,
    startedAt: now - HOUR,
    until: now + HOUR,
    settledAt: now,
    elapsedMs: HOUR,
    earnedCents: 20,
    paidCents: 5,
    withheldCents: 1,
    refundedCents: 0,
    lapsedCents: 4,
    status: 'active' as const,
    terms: { energyCostPerHour: 5, satietyCostPerHour: 3 },
  };
  const event = (lapsedCents: number, revision: number) =>
    ({
      type: 'PublicLaborCommitted',
      payload: {
        actorId: 'system',
        policyVersion: 'resident-public-labor-v2',
        events: [
          {
            type: 'PublicLaborSessionChanged',
            previousRevision: revision - 1,
            session: { ...session, revision, lapsedCents },
          },
        ],
        transactions: [],
      },
    }) as unknown as WorldEvent;
  const out = withInterruptSignals(
    state,
    t.manifest.policy,
    { worldEvents: [event(4, 1), event(9, 2)] },
    'system',
    now,
    undefined,
    t.clock(),
  );
  const resident = out.residents!.find((entry) => entry.actorId === t.a)!;
  const notices = resident.attention!.pending.filter((entry) => entry.type === 'wage-voided');
  expect(notices).toHaveLength(1);
  expect(notices[0]!.summary).toContain('9 in total');
});

test('a next-day notice does not reset the current day budget before it is consumed', () => {
  const t = town();
  const now = 23 * HOUR + 30 * MINUTE;
  const nextDay = 24 * HOUR + 30 * MINUTE;
  const state = mutable(t.runtime.state);
  state.world.clock.now = now;
  state.world.activityTimeByAgent[t.a] = {
    activity: 'sleep',
    agentId: t.a,
    startedAt: 22 * HOUR + 30 * MINUTE,
    availableAt: 26 * HOUR,
    settlementTiming: 'effects-during-activity',
    commandType: 'AgentSleep',
    durationSeconds: 3 * 3600,
    policyVersion: 'resident-activity-progress-v1',
    committedAt: 22 * HOUR + 30 * MINUTE,
  } as never;
  setResident(state, t.a, {
    ...state.residents[t.a]!,
    nextWakeAt: 26 * HOUR,
    attention: {
      pending: [],
      suppressed: 0,
      delivered: [],
      deliveredToday: { day: 0, count: 12 },
      reflection: { dayFraction: 20 / 24 },
    },
  });
  const first = withInterruptSignals(
    state,
    t.manifest.policy,
    { worldEvents: [arrears(t.a, 0, 0, 5)] },
    'system',
    now,
    undefined,
    t.clock(),
  );
  const afterFirst = first.residents!.find((entry) => entry.actorId === t.a)!;
  expect(afterFirst.attention!.pending[0]!.deliverAt).toBe(nextDay);
  expect(afterFirst.attention!.deliveredToday).toEqual({ day: 0, count: 12 });

  // Stop resting and try another notice on the same day; today's 12/12 is still spent.
  const applied = mutable(state);
  for (const resident of first.residents ?? []) setResident(applied, resident.actorId, resident);
  const { [t.a]: _removed, ...idleActivities } = applied.world.activityTimeByAgent;
  void _removed;
  applied.world.activityTimeByAgent = idleActivities;
  applied.world.clock.now = 23 * HOUR + 35 * MINUTE;
  const second = withInterruptSignals(
    applied,
    t.manifest.policy,
    { worldEvents: [arrears(t.a, 1, 0, 3)] },
    'system',
    applied.world.clock.now,
    undefined,
    t.clock(),
  );
  const afterSecond = second.residents!.find((entry) => entry.actorId === t.a)!;
  expect(afterSecond.attention!.suppressed).toBe(1);
  expect(afterSecond.attention!.deliveredToday).toEqual({ day: 0, count: 12 });
  expect(afterSecond.nextWakeAt).toBe(nextDay);
});

test('an interrupt-only town still sees a legacy work commit cross its threshold', () => {
  const t = town();
  const a = t.a;
  const state = t.runtime.state as unknown as {
    world: { agents: Record<string, { job: string | null; physiology: Record<string, number> }> };
  };
  state.world.agents[a] = {
    ...state.world.agents[a]!,
    job: '农民',
    physiology: { energy: 25, satiety: 100, health: 100 },
  };
  t.runtime.beginTurn(a);
  const result = t.runtime.invoke(a, {
    name: 'world.work',
    arguments: { occupationName: '农民', laborSeconds: 28_800 },
    requestId: 'interrupt-only-work',
  });
  t.runtime.finishTurn(a, { summary: 'work' });
  expect(result.ok, result.error).toBe(true);
  const pending = t.runtime.state.residents[a]!.attention?.pending ?? [];
  expect(pending.some((signal) => signal.type === 'body-threshold')).toBe(true);
});

test('what stopped their journey still wakes a resident who chose to wait; what they handled does not', () => {
  const signal = (type: string, key: string) =>
    ({
      type,
      key,
      urgency: 'immediate',
      detectedAt: HOUR,
      deliverAt: 2 * HOUR,
      summary: '',
      sourceIds: [],
    }) as const;
  const resident = (stoppedBy: string) =>
    ({
      attention: {
        pending: [signal('illness', 'illness:i1'), signal('body-threshold', 'satiety')],
      },
      body: { intent: { status: 'stopped', stop: { reason: 'interrupted', signal: stoppedBy } } },
    }) as unknown as Parameters<typeof owedWake>[0];
  expect(owedWake(resident('illness:illness:i1'), [], HOUR)).toEqual({
    at: 2 * HOUR,
    reason: 'interrupt:illness:illness:i1',
  });
  expect(owedWake(resident('something:else'), [], HOUR)).toBeUndefined();
});
