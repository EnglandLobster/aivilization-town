import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { WorldEvent } from '@aivilization/world';
import { asLocationId } from '@aivilization/sim-core';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { TOWN_BODY_TERMS } from './townBodyTerms';
import { TOWN_LIFE_BODY, TOWN_LIFE_INTERRUPTS, TOWN_LIFE_ROUTINES } from './townLifeTerms';
import type { OpenSocietyEffects, OpenSocietyState } from './types';
import { consumeDeliveredInterrupts, withInterruptSignals } from './interrupts/interruptDelivery';
import { ToolRefusal } from './arguments';
import { parseActionPlanStep } from './actionPlans';

/**
 * Town G real-model experience hotfix (`脚本` evidence). It fixes the mechanical friction the
 * 2026-12 soak run exposed without changing any historical town: sleep is no longer cut per hour by
 * remote private messages, social wakes get their own daily cap, purely mechanical arguments get a
 * default/refusal example, and a completed order or consultation points its own party at the
 * reviewable fact. Every scripted assertion here is about the mechanism, not about what a model
 * resident would choose.
 */
const HOUR = 3_600_000;
const MINUTE = 60_000;
const QUANTUM = 300_000;
const DAY = 24 * HOUR;
const HINT = 'Call this single-step action directly instead of placing it in a plan.';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

const directory = () => {
  const root = mkdtempSync(join(tmpdir(), 'town-g-ux-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

function harness(manifest: ReturnType<typeof createOpenSocietyManifest>) {
  const runtime = new OpenSocietyRuntime(directory(), manifest);
  clean.push(() => runtime.close());
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `ux-${++n}` });
    runtime.finishTurn(actor, { summary: 'town G ux hotfix' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  return {
    runtime,
    ids: manifest.residents.map((resident) => resident.id),
    call,
    ok,
    now: () => runtime.state.world.clock.now,
  };
}

type MutableState = Omit<OpenSocietyState, 'world' | 'residents'> & {
  world: Omit<OpenSocietyState['world'], 'clock' | 'agents'> & {
    clock: {
      -readonly [K in keyof OpenSocietyState['world']['clock']]: OpenSocietyState['world']['clock'][K];
    };
    agents: Record<string, OpenSocietyState['world']['agents'][string]>;
  };
  residents: Record<string, OpenSocietyState['residents'][string]>;
};
const mutable = (state: OpenSocietyState): MutableState => structuredClone(state);

/** A `--life` town: the life interrupt terms, presence and mood on. */
function lifeTown(
  count = 3,
  options: {
    readonly addressedWake?: boolean;
    readonly interrupts?: typeof TOWN_LIFE_INTERRUPTS;
  } = {},
) {
  const t = harness(
    createOpenSocietyManifest({
      count,
      seed: 'town-g-ux-life',
      simulationId: 'town-g-ux-life',
      continuity: true,
      elapsedRest: true,
      messagePacing: true,
      wakeGrid: true,
      ...(options.addressedWake === false ? {} : { addressedWake: true }),
      interrupts: options.interrupts ?? TOWN_LIFE_INTERRUPTS,
      nearby: true,
      mood: true,
    }),
  );
  const [a, b, c] = t.ids as [string, string, string];
  const turn = (actor: string, name: string, args: Record<string, unknown> = {}) =>
    t.ok(actor, name, args);
  const advance = (ms: number) => {
    const result = t.runtime.advanceTime(ms, `ux-advance-${t.runtime.state.revision}`);
    expect(result.ok, result.error).toBe(true);
  };
  const advanceTo = (at: number) => advance(at - t.runtime.state.world.clock.now);
  const finish = (actor: string) => {
    t.runtime.beginTurn(actor);
    t.runtime.finishTurn(actor, { summary: 'ux' });
  };
  const wake = (id: string) => t.runtime.state.residents[id]!;
  const clock = () => ({
    wakeGridQuantumMs: QUANTUM,
    dayLengthMs: DAY,
    physiology: {
      decay: { energyPerHour: 1, satietyPerHour: 2 },
      deprivation: { energyThreshold: 20, healthDecayPerSecond: 2 / 3600, minHealth: 10 },
    },
  });
  return { ...t, a, b, c, turn, advance, advanceTo, finish, wake, clock };
}

const lastMessageId = (state: OpenSocietyState) => Object.keys(state.information.messages).at(-1)!;

const illnessEvent = (agentId: string, at: number): WorldEvent =>
  ({
    id: 'illness-event-1',
    type: 'ResidentIllnessChanged',
    occurredAt: at,
    payload: {
      agentId,
      status: 'started',
      illness: {
        id: 'illness-1',
        startedAt: at,
        trigger: 'overwork',
        severity: 0.5,
        healthDecayPerSecond: 2 / 3600,
        recoverAtMs: at + DAY,
      },
      policyVersion: 'resident-mood-v1',
      settledAt: at,
      reason: 'onset',
    },
  }) as unknown as WorldEvent;

describe('sleep is not cut by remote private messages, but emergencies still wake', () => {
  test('a message waits for the end of an eight-hour sleep; thresholds and illness do not', () => {
    const t = lifeTown();
    const started = t.now();
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(10 * MINUTE);
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'are you awake' });
    const messageId = lastMessageId(t.runtime.state);
    const signal = t
      .wake(t.b)
      .attention!.pending.find(
        (entry) => entry.type === 'addressed' && entry.key === `message:${messageId}`,
      );
    expect(signal).toBeDefined();
    // The town's grid is five minutes; eight hours is already on it.
    expect(signal!.deliverAt).toBe(started + 8 * HOUR);
    expect(t.wake(t.b).nextWakeAt).toBe(started + 8 * HOUR);
    // The message does not cause the wake: the sleep's own end does, and the message is read then.
    expect(t.wake(t.b).wakeReason).not.toMatch(/^interrupt:/);

    // The hourly checkpoint comes and goes without waking the sleeper.
    t.advance(50 * MINUTE);
    expect(t.now()).toBe(started + HOUR);
    expect(t.wake(t.b).attention!.pending).toHaveLength(1);
    expect(t.wake(t.b).attention!.delivered).not.toContain(`addressed:message:${messageId}`);
    expect(t.wake(t.b).nextWakeAt).toBe(started + 8 * HOUR);

    // Emergency signals in the middle of that sleep are immediate and are not deferred.
    const at = t.now();
    const before = mutable(t.runtime.state);
    const after = structuredClone(before);
    before.world.clock.now = at;
    after.world.clock.now = at;
    before.world.agents[t.b] = {
      ...before.world.agents[t.b]!,
      physiology: { energy: 100, satiety: 100, health: 100 },
    };
    after.world.agents[t.b] = {
      ...after.world.agents[t.b]!,
      physiology: { energy: 10, satiety: 10, health: 10 },
    };
    const threshold = withInterruptSignals(
      before,
      t.runtime.manifest.policy,
      {},
      'system',
      at,
      after,
      t.clock(),
    );
    const woken = threshold.residents!.find((entry) => entry.actorId === t.b)!;
    const emergency = woken.attention!.pending.filter((entry) => entry.type === 'body-threshold');
    expect(emergency).toHaveLength(3);
    for (const entry of emergency) {
      expect(entry.deliverAt).toBe(at);
      expect(entry.urgency).toBe('immediate');
    }
    expect(woken.wakeReason).toMatch(/^interrupt:body-threshold:/);
    // The deferred message keeps its sleep-end instant.
    expect(woken.attention!.pending.find((entry) => entry.type === 'addressed')!.deliverAt).toBe(
      started + 8 * HOUR,
    );

    // `illness` is immediate too, even in the same sleep.
    const ill = mutable(before);
    ill.world.clock.now = at;
    ill.residents[t.b] = {
      ...ill.residents[t.b]!,
      attention: { ...woken.attention!, pending: [], delivered: [] },
    };
    const illOut = withInterruptSignals(
      ill,
      t.runtime.manifest.policy,
      { worldEvents: [illnessEvent(t.b, at)] },
      'system',
      at,
      undefined,
      t.clock(),
    );
    const illResident = illOut.residents!.find((entry) => entry.actorId === t.b)!;
    const illness = illResident.attention!.pending.find((entry) => entry.type === 'illness')!;
    expect(illness.urgency).toBe('immediate');
    expect(illness.deliverAt).toBe(at);
    expect(illResident.wakeReason).toBe(`interrupt:illness:illness:illness-1`);

    // Waking at the natural end delivers the message exactly once.
    t.advance(7 * HOUR);
    expect(t.now()).toBe(started + 8 * HOUR);
    t.runtime.beginTurn(t.b);
    expect(t.wake(t.b).attention!.pending).toHaveLength(0);
    expect(t.wake(t.b).attention!.delivered).toContain(`addressed:message:${messageId}`);
    t.runtime.finishTurn(t.b, { summary: 'read it' });
  });

  test('a stage 1 --body town keeps the hourly checkpoint (no drift)', () => {
    const t = harness(
      createOpenSocietyManifest({
        count: 3,
        seed: 'town-g-ux-body',
        simulationId: 'town-g-ux-body',
        continuity: true,
        elapsedRest: true,
        messagePacing: true,
        wakeGrid: true,
        addressedWake: true,
        interrupts: true,
      }),
    );
    const [a, b] = t.ids as [string, string, string];
    const started = t.now();
    const stage1 = t.ok(b, 'world.sleep', { durationSeconds: 8 * 3600 });
    void stage1;
    t.runtime.advanceTime(10 * MINUTE, 'body-advance-1');
    t.ok(a, 'messages.send', { recipientId: b, content: 'hi' });
    const messageId = lastMessageId(t.runtime.state);
    const signal = t.runtime.state.residents[b]!.attention!.pending.find(
      (entry) => entry.type === 'addressed' && entry.key === `message:${messageId}`,
    )!;
    // `TOWN_BODY_TERMS.interrupts` carries neither new option, so the old 1 h safe point stands.
    expect(TOWN_BODY_TERMS.interrupts).not.toHaveProperty('deferRemoteMessagesDuringSleep');
    expect(signal.deliverAt).toBe(started + HOUR);
    expect(t.runtime.state.residents[b]!.nextWakeAt).toBe(started + HOUR);
  });
});

describe('social wake budget', () => {
  test('five social wakes and the reflection keep separate daily counters', () => {
    const t = lifeTown();
    t.finish(t.b);
    for (let index = 0; index < 5; index++) {
      t.turn(t.a, 'messages.send', { recipientId: t.b, content: `note ${index}` });
      expect(t.wake(t.b).wakeReason).toMatch(/^interrupt:addressed:message:/);
      t.finish(t.b);
    }
    expect(t.wake(t.b).attention!.socialDeliveredToday).toEqual({ day: 0, count: 5 });
    expect(t.wake(t.b).attention!.deliveredToday.count).toBe(0);

    // The reflection turn spends its own counter, never a social slot.
    t.advanceTo(20 * HOUR);
    expect(t.now()).toBe(20 * HOUR);
    const reflectionState = mutable(t.runtime.state);
    const reflected = consumeDeliveredInterrupts(
      reflectionState,
      t.b,
      20 * HOUR,
      t.runtime.manifest.policy,
      'turn-reflection',
      t.clock(),
      'interrupt:daily-reflection:day-0',
    )!;
    expect(reflected.attention.deliveredToday).toEqual({ day: 0, count: 1 });
    expect(reflected.attention.socialDeliveredToday).toEqual({ day: 0, count: 5 });

    // The sixth social wake is still inside the day's cap after the reflection.
    t.advanceTo(21 * HOUR);
    expect(t.now()).toBe(21 * HOUR);
    t.finish(t.b);
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'the sixth' });
    const sixth = t.wake(t.b).attention!.pending.filter((entry) => entry.type === 'addressed');
    expect(sixth).toHaveLength(1);
    expect(sixth[0]!.budgetSuppressed).toBeUndefined();
    const messageKey = `interrupt:addressed:${sixth[0]!.key}`;
    const state = mutable(t.runtime.state);
    const consumed = consumeDeliveredInterrupts(
      state,
      t.b,
      21 * HOUR,
      t.runtime.manifest.policy,
      'turn-sixth',
      t.clock(),
      messageKey,
    )!;
    expect(consumed.attention.socialDeliveredToday).toEqual({ day: 0, count: 6 });
  });

  test('twenty messages inside a sleep do not evict the 20:00 reflection', () => {
    const t = lifeTown();
    t.finish(t.b);
    t.advanceTo(18 * HOUR);
    expect(t.now()).toBe(18 * HOUR);
    const slept = 18 * HOUR;
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(15 * MINUTE);
    for (let index = 0; index < 20; index++)
      t.turn(t.a, 'messages.send', { recipientId: t.b, content: `note ${index}` });
    const messages = t.wake(t.b).attention!.pending.filter((entry) => entry.type === 'addressed');
    expect(messages).toHaveLength(20);
    for (const message of messages) expect(message.deliverAt).toBe(slept + 8 * HOUR);

    t.advanceTo(20 * HOUR);
    expect(t.now()).toBe(20 * HOUR);
    const attention = t.wake(t.b).attention!;
    const reflection = attention.pending.find((entry) => entry.type === 'daily-reflection')!;
    // Its own reserved slot: a full notice queue may not drop the day's reflection.
    expect(reflection).toBeDefined();
    expect(reflection.deliverAt).toBe(20 * HOUR);
    expect(attention.pending).toHaveLength(21);
    expect(attention.suppressed).toBe(0);
    expect(t.wake(t.b).nextWakeAt).toBe(20 * HOUR);

    t.finish(t.b);
    expect(t.wake(t.b).attention!.deliveredToday.count).toBe(1);
    expect(t.wake(t.b).attention!.socialDeliveredToday).toBeUndefined();
    expect(
      t.wake(t.b).attention!.pending.filter((entry) => entry.type === 'addressed'),
    ).toHaveLength(20);
  });

  test('a life town without addressed-wake still defers and counts remote messages', () => {
    const t = lifeTown(3, { addressedWake: false });
    t.finish(t.b);
    const started = t.now();
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(10 * MINUTE);
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'are you awake' });
    const signal = t
      .wake(t.b)
      .attention!.pending.find(
        (entry) => entry.type === 'addressed' && entry.key.startsWith('message:'),
      )!;
    // The historical direct-wake path is off: the hook defers the message to the sleep end.
    expect(signal).toBeDefined();
    expect(signal.deliverAt).toBe(started + 8 * HOUR);
    expect(t.wake(t.b).nextWakeAt).toBe(started + 8 * HOUR);
    expect(t.wake(t.b).wakeReason).not.toMatch(/^interrupt:addressed:message:/);
  });

  test('suppressed messages do not starve a wake-eligible order checkpoint', () => {
    const t = lifeTown();
    // A remote service the buyer can order while the seller sleeps.
    t.ok(t.b, 'offers.publish', {
      id: 'service-offer',
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: 'A plain service.',
      unitPrice: 1,
      maxQuantity: 5,
    });
    t.finish(t.b);
    // Spend the whole social allowance before the sleep.
    for (let index = 0; index < 6; index++) {
      t.turn(t.a, 'messages.send', { recipientId: t.b, content: `note ${index}` });
      expect(t.wake(t.b).wakeReason).toMatch(/^interrupt:addressed:message:/);
      t.finish(t.b);
    }
    expect(t.wake(t.b).attention!.socialDeliveredToday).toEqual({ day: 0, count: 6 });

    // Sleep 14:00-22:00 so the deferred delivery day is still today: the social allowance is spent.
    t.advanceTo(14 * HOUR);
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(15 * MINUTE);
    for (let index = 0; index < 20; index++)
      t.turn(t.a, 'messages.send', { recipientId: t.b, content: `sleep ${index}` });
    const suppressed = t.wake(t.b).attention!.pending.filter((entry) => entry.type === 'addressed');
    expect(suppressed).toHaveLength(20);
    expect(suppressed.every((entry) => entry.budgetSuppressed === true)).toBe(true);

    // An ordinary order notice is wake-eligible; it takes the slot of an evicted suppressed DM.
    t.turn(t.a, 'orders.create', {
      id: 'order-1',
      offerId: 'service-offer',
      offerRevision: 1,
      quantity: 1,
    });
    const pending = t.wake(t.b).attention!.pending;
    const order = pending.find((entry) => entry.key.startsWith('addressed-order:'))!;
    expect(order).toBeDefined();
    expect(order.budgetSuppressed).toBeUndefined();
    expect(pending.filter((entry) => entry.budgetSuppressed === true)).toHaveLength(19);
    // It brings the wake to the next safe point instead of being dropped.
    expect(t.wake(t.b).nextWakeAt).toBe(14 * HOUR + HOUR);
    expect(t.wake(t.b).wakeReason).toMatch(/^interrupt:addressed:addressed-order:/);
  });

  test('a lower maxCheckpointWakesPerDay also bounds the social counter', () => {
    const t = lifeTown(3, {
      interrupts: { ...TOWN_LIFE_INTERRUPTS, maxCheckpointWakesPerDay: 2 },
    });
    t.finish(t.b);
    for (let index = 0; index < 2; index++) {
      t.turn(t.a, 'messages.send', { recipientId: t.b, content: `note ${index}` });
      expect(t.wake(t.b).wakeReason).toMatch(/^interrupt:addressed:message:/);
      t.finish(t.b);
    }
    expect(t.wake(t.b).attention!.socialDeliveredToday).toEqual({ day: 0, count: 2 });
    // The third social wake of the day is over the lower checkpoint allowance (min(2, 6)).
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: 'third' });
    const third = t.wake(t.b).attention!.pending.find((entry) => entry.type === 'addressed')!;
    expect(third.budgetSuppressed).toBe(true);
    expect(t.wake(t.b).attention!.suppressed).toBe(1);
    expect(t.wake(t.b).attention!.socialDeliveredToday).toEqual({ day: 0, count: 2 });
  });

  test('the sixth remote message still reserves a wake, the seventh is queued, reflection is free', () => {
    const t = lifeTown();
    const now = t.now();
    let state = mutable(t.runtime.state);
    state.world.clock.now = now;
    state.residents[t.b] = { ...state.residents[t.b]!, nextWakeAt: now + 30 * HOUR };
    const messageAt = (index: number): OpenSocietyEffects => ({
      informationEvents: [
        {
          type: 'MessageSent',
          message: {
            id: `msg-${index}`,
            senderId: t.a,
            recipientId: t.b,
            content: `note ${index}`,
            sentAt: now + index * HOUR,
          },
        },
      ],
    });
    let resident = state.residents[t.b]!;
    for (let index = 0; index < 7; index++) {
      const at = now + index * HOUR;
      state = { ...state, residents: { ...state.residents, [t.b]: resident } };
      const out = withInterruptSignals(
        state,
        t.runtime.manifest.policy,
        messageAt(index),
        t.a,
        at,
        undefined,
        t.clock(),
      );
      resident = out.residents?.find((entry) => entry.actorId === t.b) ?? resident;
    }
    const social = resident.attention!.pending.filter(
      (entry) => entry.type === 'addressed' && entry.key.startsWith('message:'),
    );
    expect(social).toHaveLength(7);
    expect(social.slice(0, 6).every((entry) => entry.budgetSuppressed !== true)).toBe(true);
    expect(social[6]!.budgetSuppressed).toBe(true);
    expect(resident.attention!.suppressed).toBe(1);
    expect(resident.attention!.deliveredToday.count).toBe(0);
    // The first notice set the wake at once; the queued seventh is not a new instant.
    expect(resident.nextWakeAt).toBe(now);

    // The day's own reflection point is not social: it still wakes within its own budget.
    state = { ...state, residents: { ...state.residents, [t.b]: resident } };
    const reflectionAt = now + 20 * HOUR;
    const out = withInterruptSignals(
      state,
      t.runtime.manifest.policy,
      {},
      'system',
      reflectionAt,
      undefined,
      t.clock(),
    );
    const reflected = out.residents!.find((entry) => entry.actorId === t.b)!;
    const reflection = reflected.attention!.pending.find(
      (entry) => entry.type === 'daily-reflection',
    )!;
    expect(reflection).toBeDefined();
    expect(reflection.budgetSuppressed).toBeUndefined();
    // The earlier social wake is untouched; the reflection itself is not throttled.
    expect(reflected.nextWakeAt).toBe(now);
  });
});

/** A settlement with the body/routine layer; the friendly input tier is an explicit option. */
function bodyTown(
  districts = 1,
  options: { readonly stage1?: boolean; readonly transit?: boolean } = {},
) {
  const t = harness(
    createTownManifest({
      profile: TOWN_INTERDEPENDENT_PROFILE,
      count: 3,
      districts,
      seed: `town-g-ux-body-${districts}-${options.stage1 === true ? 'stage1' : 'life'}-${options.transit === false ? 'walk' : 'default'}`,
      ...(options.stage1 === true
        ? { body: true as const, routines: true as const, interrupts: true as const }
        : {
            body: TOWN_LIFE_BODY,
            routines: TOWN_LIFE_ROUTINES,
            interrupts: TOWN_LIFE_INTERRUPTS,
          }),
      readableTime: true,
      ...((options.transit ?? districts >= 2) ? { transit: true, transitRideCancel: true } : {}),
    }),
  );
  return { ...t, a: t.ids[0]! };
}

describe('mechanical argument shapes', () => {
  test('a one-district town defaults routine and go legs to walking, with copyable examples', () => {
    const t = bodyTown();
    const now = t.now();
    const sleep = t.ok(t.a, 'routines.set', {
      kind: 'sleep',
      triggerAt: '23:00',
      until: '07:00',
    });
    expect((sleep.routine as { spec: { travel: unknown } }).spec.travel).toEqual({ mode: 'walk' });
    const commute = t.ok(t.a, 'routines.set', {
      kind: 'commute-work',
      leaveAt: '08:00',
      workUntil: '17:00',
      occupationName: 'maker',
      placeId: 'workshop',
    });
    expect((commute.routine as { spec: { travel: unknown } }).spec.travel).toEqual({
      mode: 'walk',
    });
    const plan = t.ok(t.a, 'body.plan', {
      note: 'walk over',
      validUntil: now + HOUR,
      legs: [{ go: { to: 'market' } }],
    });
    const intent = plan.intent as { legs: { kind: string; to?: string; travel?: unknown }[] };
    expect(intent.legs[0]).toMatchObject({
      kind: 'go',
      to: 'market',
      travel: { mode: 'walk' },
    });

    // A missing term still refuses, and now names a shape the model can copy.
    const missing = t.call(t.a, 'routines.set', { kind: 'watch' });
    expect(missing.ok).toBe(false);
    expect(missing.error).toBe('routine-spec-incomplete');
    expect(missing.data).toMatchObject({ example: { kind: 'watch' } });
  });

  test('a transit town still requires the resident to choose the travel mode', () => {
    const t = bodyTown(2);
    // The two-district town has transit, so walking is not assumed for anyone.
    const sleep = t.call(t.a, 'routines.set', {
      kind: 'sleep',
      triggerAt: '23:00',
      until: '07:00',
    });
    expect(sleep.ok).toBe(false);
    expect(sleep.error).toBe('routine-spec-incomplete');
    expect((sleep.data as { missing: string[] }).missing).toContain('travelMode');
    expect(sleep.data).toMatchObject({ example: { kind: 'sleep' } });
    const commute = t.call(t.a, 'routines.set', {
      kind: 'commute-work',
      leaveAt: '08:00',
      workUntil: '17:00',
      occupationName: 'maker',
      placeId: 'workshop',
    });
    expect(commute.error).toBe('routine-spec-incomplete');
    const plan = t.call(t.a, 'body.plan', {
      note: 'walk over',
      validUntil: t.now() + HOUR,
      legs: [{ go: { to: 'market' } }],
    });
    expect(plan.ok).toBe(false);
    expect(plan.error).toBe('body-intent-incomplete');
    expect((plan.data as { missing: string[] }).missing).toContain('legs[0].travel');
    const example = (plan.data as { example: { legs: unknown[] } }).example;
    expect(example.legs.length).toBeGreaterThan(0);
  });

  test('a two-settlement town without transit still requires the travel mode', () => {
    // Two settlements and no transit: walking is not the only way around, so nothing is assumed.
    const t = bodyTown(2, { transit: false });
    const sleep = t.call(t.a, 'routines.set', {
      kind: 'sleep',
      triggerAt: '23:00',
      until: '07:00',
    });
    expect(sleep.ok).toBe(false);
    expect(sleep.error).toBe('routine-spec-incomplete');
    expect((sleep.data as { missing: string[] }).missing).toContain('travelMode');
    const plan = t.call(t.a, 'body.plan', {
      note: 'walk over',
      validUntil: t.now() + HOUR,
      legs: [{ go: { to: 'market' } }],
    });
    expect(plan.ok).toBe(false);
    expect(plan.error).toBe('body-intent-incomplete');
    // The shorthand is accepted, but `travel` is still the resident's term to name.
    expect((plan.data as { missing: string[] }).missing).toEqual(['legs[0].travel']);
  });

  test('a plain stage 1 town keeps the strict leg and routine shapes', () => {
    const t = bodyTown(1, { stage1: true, transit: false });
    expect(t.runtime.manifest.policy.body).toEqual(TOWN_BODY_TERMS.body);
    expect(t.runtime.manifest.policy.routines).toEqual(TOWN_BODY_TERMS.routines);
    const sleep = t.call(t.a, 'routines.set', {
      kind: 'sleep',
      triggerAt: '23:00',
      until: '07:00',
    });
    expect(sleep.ok).toBe(false);
    expect((sleep.data as { missing: string[] }).missing).toContain('travelMode');
    const shorthand = t.call(t.a, 'body.plan', {
      note: 'walk over',
      validUntil: t.now() + HOUR,
      legs: [{ go: { to: 'market' } }],
    });
    expect(shorthand.ok).toBe(false);
    expect(shorthand.error).toBe('body-intent-incomplete');
    expect((shorthand.data as { missing: string[] }).missing).toContain('legs[0].kind');
    const noTravel = t.call(t.a, 'body.plan', {
      note: 'walk over',
      validUntil: t.now() + HOUR,
      legs: [{ kind: 'go', to: 'market' }],
    });
    expect(noTravel.error).toBe('body-intent-incomplete');
    expect((noTravel.data as { missing: string[] }).missing).toContain('legs[0].travel');
  });

  test('the refusal example is a single always-valid go leg', () => {
    const t = bodyTown(1, { stage1: true, transit: false });
    const plan = t.call(t.a, 'body.plan', {
      note: 'x',
      validUntil: t.now() + HOUR,
      legs: [{ kind: 'go' }],
    });
    const example = (
      plan.data as {
        example: { validUntil: unknown; legs: { kind: string; to: string }[] };
      }
    ).example;
    expect(example.legs).toEqual([{ kind: 'go', to: 'market', travel: { mode: 'walk' } }]);
    // A one-hour future deadline in the town's own clock reading, valid at any instant.
    expect(typeof example.validUntil).toBe('string');
    expect(example.validUntil as string).toMatch(/^Day \d+ · \d\d:\d\d$/);
  });

  test('an unplannable step carries a neutral hint', () => {
    let refusal: ToolRefusal | undefined;
    try {
      parseActionPlanStep(
        'town offers publish --id o --commodity Bread',
        'resident-action-plans-v1',
      );
    } catch (error) {
      refusal = error as ToolRefusal;
    }
    expect(refusal).toBeInstanceOf(ToolRefusal);
    expect(refusal!.reason).toMatch(/^plan-step-not-plannable:/);
    expect(refusal!.data).toEqual({ hint: HINT });
  });
});

/** A town whose residents are all standing at the workshop unless `at` says otherwise. */
function nearbyTown(count: number, places: Readonly<Record<string, string>> = {}) {
  const base = createOpenSocietyManifest({
    count,
    seed: 'town-g-ux-nearby',
    simulationId: 'town-g-ux-nearby',
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    addressedWake: true,
    interrupts: true,
    nearby: true,
  });
  const agents = Object.fromEntries(
    Object.entries(base.initialWorld.agents).map(([id, agent]) => [
      id,
      { ...agent, locationId: asLocationId(places[id] ?? 'workshop') },
    ]),
  );
  const initialWorld = { ...base.initialWorld, agents };
  const t = harness({
    ...base,
    initialWorld,
    worldPolicies: serializableWorldPolicy(base.seed, initialWorld, base.rhythm),
  });
  return { ...t, a: t.ids[0]! };
}

describe('face-to-face recipients', () => {
  test('omitting recipientIds speaks to everyone here, and refuses clearly otherwise', () => {
    const four = nearbyTown(4);
    const spoken = four.ok(four.a, 'nearby.speak', { content: 'Good morning' });
    expect((spoken.recipientIds as string[]).sort()).toEqual(four.ids.slice(1).sort());

    const five = nearbyTown(5);
    const tooMany = five.call(five.a, 'nearby.speak', { content: 'Good morning' });
    expect(tooMany.ok).toBe(false);
    expect(tooMany.error).toBe('nearby-speak-recipients-required');
    expect((tooMany.data as { nearbyResidentIds: string[] }).nearbyResidentIds.sort()).toEqual(
      five.ids.slice(1).sort(),
    );

    // A resident walking away is not "here", so there is nobody to speak to.
    const nobody = nearbyTown(2);
    nobody.ok(nobody.ids[1]!, 'world.move', { targetLocationId: 'school' });
    const noOne = nobody.call(nobody.a, 'nearby.speak', { content: 'Anyone?' });
    expect(noOne.ok).toBe(false);
    expect(noOne.error).toBe('no-one-nearby');
    // An explicit empty list is still a refusal, not "everyone".
    const empty = nobody.call(nobody.a, 'nearby.speak', { recipientIds: [], content: 'Anyone?' });
    expect(empty.ok).toBe(false);
    expect(empty.error).toMatch(/recipientIds|no-recipients/);

    const long = nearbyTown(2);
    const tooLong = long.call(long.a, 'nearby.speak', {
      recipientIds: [long.ids[1]!],
      content: 'x'.repeat(501),
    });
    expect(tooLong.error).toBe('statement-too-long');
    expect(tooLong.data).toEqual({ currentChars: 501, maxSpokenChars: 500, overBy: 1 });
  });
});

/** A town with the market and review surfaces on, for the neutral fact hints. */
function reviewTown(attested: boolean) {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 4,
    seed: `town-g-ux-reviews-${attested}`,
    initialization: 'settled',
    addressedWake: true,
    publicPayments: true,
    publicOffices: true,
    publicRegistries: true,
    marketStreet: true,
    ...(attested ? { attestedReviews: true } : {}),
  });
  const [buyer, seller, worker, other] = m.residents.map((resident) => resident.id) as [
    string,
    string,
    string,
    string,
  ];
  const places: Record<string, string> = { [buyer]: 'clinic', [seller]: 'market' };
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: asLocationId(places[id] ?? 'workshop'),
          balance: 1_000,
          job: null,
          physiology: { energy: 100, satiety: 100, health: id === buyer ? 50 : 100 },
        },
      ]),
    ),
  };
  const runtime = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  clean.push(() => runtime.close());
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `rev-${++n}` });
    runtime.finishTurn(actor, { summary: 'town G ux hotfix' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = call(actor, name, args);
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  return { runtime, ids: { buyer, seller, worker, other }, call, ok };
}

describe('neutral review facts', () => {
  test('a completed order or visit points its own party at reviews.attach', () => {
    const t = reviewTown(true);
    const { buyer, seller } = t.ids;
    t.ok(seller, 'offers.publish', {
      id: 'service-offer',
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: 'A plain service.',
      unitPrice: 8,
      maxQuantity: 10,
    });
    t.ok(buyer, 'orders.create', {
      id: 'order-1',
      offerId: 'service-offer',
      offerRevision: 1,
      quantity: 1,
    });
    t.ok(seller, 'orders.accept', { id: 'order-1', expectedRevision: 1 });
    t.ok(buyer, 'orders.pay', { id: 'order-1', expectedRevision: 2 });
    t.ok(seller, 'orders.deliver', { id: 'order-1', expectedRevision: 3, content: 'Done.' });
    const confirmed = t.ok(buyer, 'orders.confirm', { id: 'order-1', expectedRevision: 4 });
    expect(confirmed.reviewFact).toEqual({
      kind: 'order',
      sourceId: 'order-1',
      attachWith: 'reviews.attach',
    });
    t.ok(buyer, 'reviews.attach', {
      kind: 'order',
      sourceId: (confirmed.reviewFact as { sourceId: string }).sourceId,
      content: 'Arrived as described.',
    });

    const visit = t.ok(buyer, 'world.doctor', { durationSeconds: 600 });
    const fact = visit.reviewFact as { kind: string; sourceId: string; attachWith: string };
    expect(fact).toMatchObject({ kind: 'medical', attachWith: 'reviews.attach' });
    t.ok(buyer, 'reviews.attach', {
      kind: 'medical',
      sourceId: fact.sourceId,
      content: 'The clinic was careful.',
    });
  });

  test('a town without attestedReviews keeps the exact old return shape', () => {
    const t = reviewTown(false);
    const { buyer, seller } = t.ids;
    t.ok(seller, 'offers.publish', {
      id: 'service-offer',
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: 'A plain service.',
      unitPrice: 8,
      maxQuantity: 10,
    });
    t.ok(buyer, 'orders.create', {
      id: 'order-1',
      offerId: 'service-offer',
      offerRevision: 1,
      quantity: 1,
    });
    t.ok(seller, 'orders.accept', { id: 'order-1', expectedRevision: 1 });
    t.ok(buyer, 'orders.pay', { id: 'order-1', expectedRevision: 2 });
    t.ok(seller, 'orders.deliver', { id: 'order-1', expectedRevision: 3, content: 'Done.' });
    const confirmed = t.ok(buyer, 'orders.confirm', { id: 'order-1', expectedRevision: 4 });
    expect(confirmed).not.toHaveProperty('reviewFact');
    const visit = t.ok(buyer, 'world.doctor', { durationSeconds: 600 });
    expect(visit).not.toHaveProperty('reviewFact');
  });
});
