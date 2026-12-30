import { expect, test } from 'vitest';
import { readCivPresence, writeCivPresence } from '@aivilization/world';
import { ToolRefusal } from './arguments';
import { digest } from './journal';
import { applyOpenSocietyEffects, initialOpenSocietyState } from './state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from './types';
import type { BodyIntent } from './body/bodyTypes';
import type { ResidentRoutine, RoutineSpec } from './routines/routineTypes';
import { executeRoutineTool } from './routines/routineTools';
import { fireDueRoutines, occurrenceFor } from './routines/routineScheduler';
import {
  foodOutInterruptSource,
  nextRoutineBoundary,
  routinesContext,
  selfConditionInterruptSource,
} from './routines/routineSignals';
import { foundingRoutineDrafts } from './routines/routineSpec';
import { smallCounty } from './testFixtures/smallTownDefinition';
import { createOpenSocietyManifest } from './testFixtures/manifests';

/**
 * `resident-routines-v1` scripted evidence (no model, no body executor). The scheduler is driven
 * through its own ports so T3 stays decoupled from T1: firing compiles and commits an ordinary
 * `BodyIntent`; it never executes it.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (day: number, hour: number) => day * DAY + hour * HOUR;

const eat = (overrides: Partial<Extract<RoutineSpec, { kind: 'eat' }>> = {}) =>
  ({
    kind: 'eat',
    whenSatietyBelow: 40,
    foods: [{ commodity: '大米' }],
    quantityPerMeal: 1,
    ...overrides,
  }) as RoutineSpec;
const sleep = (overrides: Partial<Extract<RoutineSpec, { kind: 'sleep' }>> = {}) =>
  ({
    kind: 'sleep',
    trigger: { at: '22:00' },
    until: '06:00',
    where: 'residence',
    travel: { mode: 'walk' },
    ...overrides,
  }) as RoutineSpec;
const commute = (overrides: Partial<Extract<RoutineSpec, { kind: 'commute-work' }>> = {}) =>
  ({
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '17:00',
    occupationName: '农民',
    placeId: 'county-workshop-1',
    travel: { mode: 'walk' },
    returnHome: true,
    ...overrides,
  }) as RoutineSpec;
const watch = (overrides: Partial<Extract<RoutineSpec, { kind: 'watch' }>> = {}) =>
  ({
    kind: 'watch',
    commodity: '大米',
    side: 'sell',
    crosses: 'above',
    // A price line in cents (12 yuan): what routines.set stores.
    value: 1_200,
    ...overrides,
  }) as RoutineSpec;

const routine = (
  ownerId: string,
  id: string,
  spec: RoutineSpec,
  overrides: Partial<ResidentRoutine> = {},
): ResidentRoutine => ({
  id,
  ownerId,
  revision: 1,
  spec,
  status: 'active',
  origin: 'resident',
  ...overrides,
});

const intent = (now: number): BodyIntent => ({
  version: 'resident-body-v1',
  id: 'running-intent',
  origin: { kind: 'resident' },
  note: 'already running',
  createdAt: now,
  createdRevision: 0,
  validUntil: now + DAY,
  legs: [],
  bound: [],
  leg: 0,
  step: 0,
  status: 'active',
  stage: 'idle',
  stageSince: now,
});

function town() {
  const manifest: OpenSocietyManifest = createOpenSocietyManifest({
    definition: smallCounty(2),
    body: true,
    routines: true,
    interrupts: true,
  });
  const [a, b] = manifest.residents.map((resident) => resident.id) as [string, string];
  let state: OpenSocietyState = initialOpenSocietyState(manifest);
  const commits: {
    readonly actorId: string;
    readonly requestId: string;
    readonly capability: string;
    readonly effects: OpenSocietyEffects;
    readonly data: unknown;
  }[] = [];
  const fireFingerprints = new Map<string, string>();
  const applied: OpenSocietyEffects[] = [];
  const apply = (effects: OpenSocietyEffects) => {
    applied.push(effects);
    state = applyOpenSocietyEffects(state, effects);
  };
  const setNow = (now: number) => {
    state = { ...state, world: { ...state.world, clock: { ...state.world.clock, now } } };
  };
  const tool = (
    actorId: string,
    name: string,
    args: Readonly<Record<string, unknown>> = {},
    requestId = `routine-${name}-${commits.length}`,
  ) => {
    const execution = executeRoutineTool(state, manifest, actorId, name, args, requestId);
    apply(execution.effects);
    return execution as {
      readonly data: Record<string, unknown>;
      readonly effects: OpenSocietyEffects;
    };
  };
  const refusal = (fn: () => unknown): ToolRefusal => {
    try {
      fn();
    } catch (error) {
      if (error instanceof ToolRefusal) return error;
      throw error;
    }
    throw new Error('expected a ToolRefusal');
  };
  const fire = (now?: number) => {
    if (now !== undefined) setNow(now);
    fireDueRoutines({
      state,
      manifest,
      invoke: () => {
        throw new Error('the routine scheduler must not execute intents');
      },
      commit: (actorId, requestId, capability, effects, data) => {
        // Mirror the journal's idempotency check: one request id cannot name two different facts.
        const key = JSON.stringify([actorId, requestId]);
        const fingerprint = digest({ capability, effects });
        const previous = fireFingerprints.get(key);
        if (previous !== undefined && previous !== fingerprint)
          throw new Error('request-id-conflict');
        fireFingerprints.set(key, fingerprint);
        commits.push({ actorId, requestId, capability, effects, data });
        apply(effects);
        return { capability };
      },
    });
  };
  const setRoutines = (actorId: string, routines: readonly ResidentRoutine[]) =>
    apply({ residents: [{ ...state.residents[actorId]!, routines }] });
  const setBody = (
    actorId: string,
    body: NonNullable<OpenSocietyState['residents'][string]['body']>,
  ) => apply({ residents: [{ ...state.residents[actorId]!, body }] });
  const setSatietyAndInventory = (
    actorId: string,
    satiety: number,
    inventory: Record<string, number>,
  ) => {
    const agent = state.world.agents[actorId]!;
    state = {
      ...state,
      world: {
        ...state.world,
        agents: {
          ...state.world.agents,
          [actorId]: { ...agent, inventory, physiology: { ...agent.physiology, satiety } },
        },
      },
    };
  };
  const setMarket = (commodity: string, currencyReserve: number, commodityReserve: number) => {
    const pool = state.world.marketPools[commodity]!;
    state = {
      ...state,
      world: {
        ...state.world,
        marketPools: {
          ...state.world.marketPools,
          [commodity]: { ...pool, currencyReserve, commodityReserve },
        },
      },
    };
  };
  const replay = () => {
    let next = initialOpenSocietyState(manifest);
    for (const effects of applied) next = applyOpenSocietyEffects(next, effects);
    return next;
  };
  const setPresence = (actorId: string, present: boolean) => {
    const residents = { ...(readCivPresence(state.world)?.residents ?? {}) };
    if (present) delete residents[actorId];
    else
      residents[actorId] = {
        status: 'away',
        townId: 'other-town',
        journeyId: `journey-${actorId}`,
        since: state.world.clock.now,
      };
    state = { ...state, world: writeCivPresence(state.world, { residents }) };
  };
  return {
    manifest,
    a,
    b,
    state: () => state,
    commits: () => commits,
    fire,
    tool,
    refusal,
    setNow,
    setRoutines,
    setBody,
    setSatietyAndInventory,
    setMarket,
    replay,
    setPresence,
  };
}

test('a founding draft never runs; confirming it makes the next window fire', () => {
  const t = town();
  const drafts = foundingRoutineDrafts(t.a, [sleep()]);
  t.setRoutines(t.a, drafts);
  const draftId = drafts[0]!.id;
  expect(drafts[0]).toMatchObject({ status: 'draft', origin: 'founding-draft', revision: 1 });
  for (const day of [0, 1, 2]) t.fire(at(day, 12));
  expect(t.commits()).toHaveLength(0);
  expect(t.state().residents[t.a]!.body).toBeUndefined();

  // 3 days later, the resident confirms it themselves; the next 22:00 window fires.
  t.tool(t.a, 'routines.confirm', { id: draftId, expectedRevision: 1 });
  const confirmed = t.state().residents[t.a]!.routines![0]!;
  expect(confirmed).toMatchObject({ status: 'active', revision: 2 });
  expect(confirmed.confirmedAt).toBe(at(2, 12));

  t.fire(at(3, 22));
  expect(t.commits().map((commit) => commit.capability)).toEqual(['routine.fired']);
  const fired = t.state().residents[t.a]!.body!.intent!;
  expect(fired.origin).toEqual({
    kind: 'routine',
    routineId: draftId,
    routineRevision: 2,
    occurrence: 'day-3',
  });
  expect(fired.legs.map((leg) => leg.kind)).toEqual(['go', 'sleep']);
  expect(fired.legs[1]).toMatchObject({ until: at(4, 6) });
});

test('the hours a contract sets at a workplace are the draft of the opening, begun', () => {
  const t = town();
  const [draft] = foundingRoutineDrafts(t.a, [commute()]);
  t.setRoutines(t.a, [draft!]);
  t.tool(t.a, 'routines.set', {
    kind: 'commute-work',
    placeId: 'county-workshop-1',
    leaveAt: '08:00',
    workUntil: '15:00',
    occupationName: '农民',
  });
  expect(t.state().residents[t.a]!.routines).toMatchObject([
    { id: draft!.id, status: 'active', spec: { workUntil: '15:00' } },
  ]);
});

test('only the owner may write a routine; a foreign ID is not-found without leaking it', () => {
  const t = town();
  const created = t.tool(t.a, 'routines.set', {
    kind: 'sleep',
    triggerAt: '22:00',
    until: '06:00',
    travelMode: 'walk',
  });
  const id = (created.data.routine as ResidentRoutine).id;

  for (const name of ['routines.pause', 'routines.resume', 'routines.cancel'])
    expect(t.refusal(() => t.tool(t.b, name, { id })).reason).toBe('not-found');
  expect(
    t.refusal(() =>
      t.tool(t.b, 'routines.set', {
        id,
        expectedRevision: 1,
        kind: 'sleep',
        triggerAt: '22:00',
        until: '06:00',
        travelMode: 'walk',
      }),
    ).reason,
  ).toBe('not-found');
  expect(t.refusal(() => t.tool(t.b, 'routines.confirm', { id, expectedRevision: 1 })).reason).toBe(
    'not-found',
  );

  const own = t.state().residents[t.a]!.routines![0]!;
  expect(own).toMatchObject({ id, revision: 1, status: 'active' });
  expect(t.state().residents[t.b]!.routines ?? []).toHaveLength(0);
});

test('eating with no own food costs nothing and produces a food-out signal', () => {
  const t = town();
  t.setRoutines(t.a, [routine(t.a, 'eat', eat())]);
  t.setSatietyAndInventory(t.a, 10, {});
  const balance = t.state().world.agents[t.a]!.balance;
  const now = at(0, 12);

  t.fire(now);
  expect(t.commits().map((commit) => commit.capability)).toEqual(['routine.skipped']);
  expect(t.state().residents[t.a]!.body).toBeUndefined();
  expect(t.state().world.agents[t.a]!.balance).toBe(balance);
  expect(t.commits()[0]!.effects.worldEvents).toBeUndefined();
  expect(t.state().residents[t.a]!.routines![0]!.lastOccurrence).toMatchObject({
    key: 'day-0',
    outcome: 'skipped',
    reason: 'food-out',
  });

  const signals = foodOutInterruptSource.detect({
    state: t.state(),
    effects: {},
    actorId: 'system',
    at: now,
    policy: t.manifest.policy,
    clock: { dayLengthMs: DAY },
  });
  expect(foodOutInterruptSource.type).toBe('food-out');
  expect(foodOutInterruptSource.urgency).toBe('immediate');
  expect(signals).toHaveLength(1);
  expect(signals[0]!.residentId).toBe(t.a);
  expect(signals[0]!.signal.key).toBe('food-out:eat:day-0');
});

test('sleep fires at its clock time, defers while a body intent runs, and resumes next window', () => {
  const t = town();
  t.setRoutines(t.a, [routine(t.a, 'sleep-own', sleep())]);
  t.fire(at(0, 21) + 59 * 60_000);
  expect(t.commits()).toHaveLength(0);

  t.fire(at(0, 22));
  expect(t.commits().map((commit) => commit.capability)).toEqual(['routine.fired']);
  const sleeping = t.state().residents[t.a]!.body!.intent!;
  expect(sleeping.legs).toMatchObject([
    { kind: 'go', to: 'county-home-1', travel: { mode: 'walk' } },
    { kind: 'sleep', until: at(1, 6) },
  ]);

  // The fired occurrence is consumed: another pass at 22:30 changes nothing.
  t.fire(at(0, 22) + 30 * 60_000);
  expect(t.commits()).toHaveLength(1);
  expect(t.state().residents[t.a]!.body!.intent).toBe(sleeping);

  // A pause while sleeping touches only future occurrences; the intent object is unchanged.
  t.tool(t.a, 'routines.pause', { id: 'sleep-own', expectedRevision: 1 });
  expect(t.state().residents[t.a]!.body!.intent).toBe(sleeping);

  t.setBody(t.a, { intent: { ...sleeping, status: 'completed' } });
  t.fire(at(1, 22));
  expect(t.commits()).toHaveLength(1);

  t.tool(t.a, 'routines.resume', { id: 'sleep-own', expectedRevision: 2 });
  t.fire(at(2, 22));
  expect(t.commits().at(-1)?.capability).toBe('routine.fired');
});

test('a watch routine produces a self-condition signal and never an intent', () => {
  const t = town();
  t.setRoutines(t.a, [routine(t.a, 'watch-apple', watch())]);
  const now = at(0, 12);
  expect(selfConditionInterruptSource.type).toBe('self-condition');
  expect(selfConditionInterruptSource.urgency).toBe('next-checkpoint');

  // Apple is 100_000/100 = 1_000 cents (10 yuan), below the 12-yuan line.
  expect(
    selfConditionInterruptSource.detect({
      state: t.state(),
      effects: {},
      actorId: 'system',
      at: now,
      policy: t.manifest.policy,
      clock: { dayLengthMs: DAY },
    }),
  ).toHaveLength(0);

  t.setMarket('大米', 150_000, 100);
  const signals = selfConditionInterruptSource.detect({
    state: t.state(),
    effects: {},
    actorId: 'system',
    at: now,
    policy: t.manifest.policy,
    clock: { dayLengthMs: DAY },
  });
  expect(signals).toHaveLength(1);
  expect(signals[0]!.signal).toMatchObject({ key: 'self-condition:watch-apple:above:day-0' });
  expect(signals[0]!.signal.summary).toContain('15');

  // The scheduler never compiles a watch occurrence into a body intent.
  t.fire(now);
  expect(t.commits()).toHaveLength(0);
  expect(t.state().residents[t.a]!.body).toBeUndefined();
});

test('routine context and next boundary expose only the resident own facts', () => {
  const t = town();
  t.setNow(at(0, 12));
  t.setRoutines(t.a, [routine(t.a, 'work', commute({ leaveAt: '09:15' }))]);
  t.setRoutines(t.b, [routine(t.b, 'watch', watch())]);
  const context = routinesContext(t.state(), t.a)!;
  expect(context.count).toBe(1);
  expect(context.routines[0]).toMatchObject({ id: 'work', kind: 'commute-work' });
  expect(context.listWith).toBe('routines.list');

  expect(nextRoutineBoundary(t.state(), t.a, DAY)).toBe(at(1, 9) + 15 * 60_000);
  expect(nextRoutineBoundary(t.state(), t.b, DAY)).toBeUndefined();
});

test('a routine revised later does not revive an older missed window over a newer deferral', () => {
  const t = town();
  t.setRoutines(t.a, [routine(t.a, 'work', commute({ workUntil: '16:00' }))]);
  t.setBody(t.a, { intent: intent(at(5, 8)) });

  t.fire(at(5, 8));
  expect(t.commits().map((commit) => commit.capability)).toEqual(['routine.deferred']);
  expect(t.state().residents[t.a]!.routines![0]!.lastOccurrence).toMatchObject({
    key: 'day-5',
    outcome: 'deferred',
    at: at(5, 8),
  });

  // The resident moves the shift later during the day (live-run-35): the new window is not due
  // yet, so a naive pass reports yesterday's missed window and overwrites today's deferral.
  const current = t.state().residents[t.a]!.routines![0]!;
  t.setRoutines(t.a, [
    { ...current, revision: 2, spec: commute({ leaveAt: '09:00', workUntil: '16:00' }) },
  ]);
  t.fire(at(5, 8) + 25 * 60_000);
  expect(t.commits()).toHaveLength(1);
  expect(t.state().residents[t.a]!.routines![0]!.lastOccurrence).toMatchObject({
    key: 'day-5',
    outcome: 'deferred',
    at: at(5, 8),
  });

  // Still busy when the revised window opens: the already recorded deferral stands, no conflict.
  t.fire(at(5, 9));
  expect(t.commits()).toHaveLength(1);
  expect(t.state().residents[t.a]!.routines![0]!.lastOccurrence?.key).toBe('day-5');
  expect(t.replay().residents[t.a]!.routines).toEqual(t.state().residents[t.a]!.routines);
});

test('a retry after an overwritten lastOccurrence gets a fresh request id and replay matches', () => {
  const t = town();
  const now = at(5, 9);
  // State from a town that already deferred day-5 at its old 08:00 window, then overwrote its
  // lastOccurrence with day-4's window-passed outcome before the retry at 09:00.
  t.setRoutines(t.a, [
    routine(t.a, 'work', commute({ leaveAt: '09:00', workUntil: '16:00' }), {
      revision: 2,
      lastOccurrence: {
        key: 'day-4',
        outcome: 'skipped',
        reason: 'window-passed',
        at: now - 15 * 60_000,
      },
    }),
  ]);
  t.setBody(t.a, { intent: intent(now) });
  const historicalDeferredId = `routine-${digest([t.a, 'work', 'day-5', 'deferred']).slice(0, 32)}`;

  t.fire(now);
  expect(t.commits().map((commit) => commit.capability)).toEqual(['routine.deferred']);
  expect(t.commits()[0]!.requestId).not.toBe(historicalDeferredId);
  expect(t.state().residents[t.a]!.routines![0]!.lastOccurrence).toMatchObject({
    key: 'day-5',
    outcome: 'deferred',
    at: now,
  });
  expect(t.replay().residents[t.a]!.routines).toEqual(t.state().residents[t.a]!.routines);

  // Once recorded again, later busy passes keep the one deferral for this occurrence.
  t.fire(now + 60_000);
  expect(t.commits()).toHaveLength(1);
});

test('an overnight window keeps the previous day key until its wake time', () => {
  const t = town();
  t.setRoutines(t.a, [routine(t.a, 'sleep-own', sleep())]);
  const owner = t.state().residents[t.a]!;
  const occurrence = occurrenceFor(t.state(), t.a, owner.routines![0]!, at(1, 5), DAY)!;
  expect(occurrence).toMatchObject({
    key: 'day-0',
    status: 'due',
    dueAt: at(0, 22),
    validUntil: at(1, 6),
  });

  // At 06:01 the previous window has closed; a pass records it skipped, then points at day 1.
  const closed = occurrenceFor(t.state(), t.a, owner.routines![0]!, at(1, 6) + 60_000, DAY)!;
  expect(closed).toMatchObject({ key: 'day-0', status: 'expired' });
  t.setNow(at(1, 6) + 60_000);
  t.fire();
  expect(t.state().residents[t.a]!.routines![0]!.lastOccurrence).toMatchObject({
    key: 'day-0',
    outcome: 'skipped',
    reason: 'window-passed',
  });
  const next = occurrenceFor(
    t.state(),
    t.a,
    t.state().residents[t.a]!.routines![0]!,
    at(1, 6) + 60_000,
    DAY,
  )!;
  expect(next).toMatchObject({ key: 'day-1', status: 'future', dueAt: at(1, 22) });
});

test('a resident away from town fires no routine until returning', () => {
  const t = town();
  t.setRoutines(t.a, [routine(t.a, 'sleep-own', sleep())]);
  t.setNow(at(1, 22));
  t.setPresence(t.a, false);
  t.fire();
  expect(t.commits()).toHaveLength(0);
  expect(t.state().residents[t.a]!.body?.intent).toBeUndefined();

  t.setPresence(t.a, true);
  t.fire();
  expect(t.commits().map((commit) => commit.capability)).toEqual(['routine.fired']);
});
