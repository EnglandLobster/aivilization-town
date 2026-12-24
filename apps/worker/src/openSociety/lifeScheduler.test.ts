/**
 * `life-scheduler-v1`: major events interrupt an awake resident promptly, ordinary events merge
 * into the regular wake window, sleep is protected while own/ward emergencies still wake, and
 * towns without the policy keep the historical delivery path.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import { TOWN_BODY_TERMS } from './townBodyTerms';
import { withInterruptSignals } from './interrupts/interruptDelivery';
import { isLifeEmergencySignal, isMajorLifeSignal } from './interrupts/lifeScheduler';
import { buildOpenResidentContext } from './context';
import type { WorldCommandPolicies } from '@aivilization/world';
import type { InformationEvent } from '@aivilization/information';
import type { OpenSocietyState } from './types';
import { SMALL_COUNTY_TEST_DEFINITION } from './testFixtures/smallTownDefinition';

const policies = {} as WorldCommandPolicies;

const HOUR = 3_600_000;
const QUANTUM = 300_000;
const MINUTE = 60_000;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

type MutableState = Omit<OpenSocietyState, 'world' | 'residents'> & {
  world: Omit<OpenSocietyState['world'], 'clock' | 'agents'> & {
    clock: {
      -readonly [K in keyof OpenSocietyState['world']['clock']]: OpenSocietyState['world']['clock'][K];
    };
    agents: Record<string, OpenSocietyState['world']['agents'][string]>;
  };
  residents: Record<string, OpenSocietyState['residents'][string]>;
};

const mutable = (state: OpenSocietyState) => structuredClone(state) as unknown as MutableState;

function town(lifeScheduler = true) {
  const root = mkdtempSync(join(tmpdir(), 'resident-life-scheduler-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 3,
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    // Private messages go through the hook, as in every town founded today.
    interrupts: { ...TOWN_BODY_TERMS.interrupts, maxSocialWakesPerDay: 99 },
  });
  const manifest = {
    ...base,
    policy: {
      ...base.policy,
      ...(lifeScheduler ? { lifeScheduler: { version: 'life-scheduler-v1' as const } } : {}),
    },
  };
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const [a, b, c] = manifest.residents.map((resident) => resident.id) as [string, string, string];
  let call = 0;
  const now = () => runtime.state.world.clock.now;
  const turn = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `s${++call}` });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    runtime.finishTurn(actor, { summary: 'test' });
    return result;
  };
  const advance = (ms: number) => {
    const result = runtime.advanceTime(ms, `sa${++call}`);
    expect(result.ok, result.error).toBe(true);
    return result;
  };
  const clock = () => ({
    wakeGridQuantumMs: QUANTUM,
    dayLengthMs: 24 * HOUR,
    physiology: {
      decay: { energyPerHour: 1, satietyPerHour: 2 },
      deprivation: { energyThreshold: 20, healthDecayPerSecond: 2 / 3600, minHealth: 10 },
    },
  });
  return { manifest, runtime, a, b, c, now, turn, advance, clock };
}

function messageSent(input: {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly at: number;
  readonly content?: string;
}): InformationEvent {
  return {
    type: 'MessageSent',
    message: {
      id: input.id,
      senderId: input.from,
      recipientId: input.to,
      content: input.content ?? '你好',
      sentAt: input.at,
    },
  };
}

describe('life-scheduler-v1 classification', () => {
  test('major/emergency versus ordinary sources are explicit and closed', () => {
    expect(
      isMajorLifeSignal({
        type: 'body-threshold',
        urgency: 'immediate',
        key: 'satiety:day-0',
      }),
    ).toBe(true);
    expect(
      isMajorLifeSignal({ type: 'in-person', urgency: 'immediate', key: 'speaker:x:spk-1' }),
    ).toBe(true);
    expect(
      isMajorLifeSignal({ type: 'in-person', urgency: 'next-checkpoint', key: 'speaker:x:spk-1' }),
    ).toBe(false);
    expect(
      isMajorLifeSignal({ type: 'addressed', urgency: 'next-checkpoint', key: 'message:m1' }),
    ).toBe(false);
    expect(
      isLifeEmergencySignal({
        type: 'household-care',
        category: 'ward-in-danger',
      }),
    ).toBe(true);
    expect(isLifeEmergencySignal({ type: 'illness', category: 'medical-emergency' })).toBe(true);
    expect(isLifeEmergencySignal({ type: 'addressed' })).toBe(false);
  });
});

describe('life-scheduler-v1 delivery', () => {
  test('ordinary events merge into the resident regular wake instead of creating a new wake', () => {
    const t = town();
    const now = 10 * HOUR;
    const state = mutable(t.runtime.state);
    state.world.clock.now = now;
    state.residents[t.b] = { ...state.residents[t.b]!, nextWakeAt: now + 4 * HOUR };
    const effects = {
      informationEvents: [messageSent({ id: 'm-merge', from: t.a, to: t.b, at: now })],
    };
    const out = withInterruptSignals(
      state,
      t.manifest.policy,
      effects,
      t.a,
      now,
      undefined,
      t.clock(),
    );
    const resident = out.residents!.find((entry) => entry.actorId === t.b)!;
    const signal = resident.attention!.pending.find((entry) => entry.type === 'addressed')!;
    expect(signal.deliverAt).toBe(now + 4 * HOUR);
    expect(resident.nextWakeAt).toBe(now + 4 * HOUR);

    // The same ordinary event without life-scheduler stays on the historical checkpoint instant.
    const legacy = town(false);
    const legacyState = mutable(legacy.runtime.state);
    legacyState.world.clock.now = now;
    legacyState.residents[legacy.b] = {
      ...legacyState.residents[legacy.b]!,
      nextWakeAt: now + 4 * HOUR,
    };
    const historical = withInterruptSignals(
      legacyState,
      legacy.manifest.policy,
      {
        informationEvents: [messageSent({ id: 'm-legacy', from: legacy.a, to: legacy.b, at: now })],
      },
      legacy.a,
      now,
      undefined,
      legacy.clock(),
    );
    const legacyResident = historical.residents!.find((entry) => entry.actorId === legacy.b)!;
    const legacySignal = legacyResident.attention!.pending.find(
      (entry) => entry.type === 'addressed',
    )!;
    expect(legacySignal.deliverAt).toBeLessThan(signal.deliverAt);
  });

  test('major events interrupt an awake resident promptly even with a far planned wake', () => {
    const t = town();
    const now = 10 * HOUR + 123_000;
    const before = mutable(t.runtime.state);
    before.world.clock.now = now;
    for (const id of [t.a, t.b, t.c])
      before.world.agents[id] = {
        ...before.world.agents[id]!,
        physiology: { satiety: 100, energy: 100, health: 100 },
      };
    before.residents[t.a] = { ...before.residents[t.a]!, nextWakeAt: now + 10 * HOUR };
    const after = mutable(before);
    after.world.agents[t.a] = {
      ...after.world.agents[t.a]!,
      physiology: { satiety: 10, energy: 100, health: 100 },
    };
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
    const signal = resident.attention!.pending.find((entry) => entry.type === 'body-threshold')!;
    expect(signal.deliverAt).toBe(Math.ceil(now / QUANTUM) * QUANTUM);
    expect(resident.nextWakeAt).toBe(Math.ceil(now / QUANTUM) * QUANTUM);
    expect(resident.wakeReason).toMatch(/^interrupt:body-threshold:/);
  });

  test('sleep protection holds ordinary events for natural waking and still wakes for own emergencies', () => {
    const t = town();
    const started = t.now();
    t.turn(t.b, 'world.sleep', { durationSeconds: 8 * 3600 });
    t.advance(10 * MINUTE);
    t.turn(t.a, 'messages.send', { recipientId: t.b, content: '睡着也别怕' });
    const messageId = Object.keys(t.runtime.state.information.messages).at(-1)!;
    const sleeping = t.runtime.state.residents[t.b]!;
    const held = sleeping.attention!.pending.find(
      (entry) => entry.type === 'addressed' && entry.key === `message:${messageId}`,
    )!;
    expect(held.filterBatch).toBe(true);
    expect(held.deliverAt).toBe(started + 8 * HOUR);
    expect(sleeping.nextWakeAt).toBe(started + 8 * HOUR);
    expect(sleeping.wakeReason).not.toMatch(/^interrupt:/);

    // A body crossing while asleep is still an emergency and wakes promptly.
    const before = mutable(t.runtime.state);
    const now = before.world.clock.now;
    for (const id of [t.a, t.b, t.c])
      before.world.agents[id] = {
        ...before.world.agents[id]!,
        physiology: { satiety: 100, energy: 100, health: 100 },
      };
    const after = mutable(before);
    after.world.agents[t.b] = {
      ...after.world.agents[t.b]!,
      physiology: { satiety: 10, energy: 100, health: 100 },
    };
    const out = withInterruptSignals(
      before,
      t.manifest.policy,
      {},
      'system',
      now,
      after,
      t.clock(),
    );
    const woken = out.residents!.find((entry) => entry.actorId === t.b)!;
    const emergency = woken.attention!.pending.find((entry) => entry.type === 'body-threshold')!;
    expect(emergency.filterBatch).toBeUndefined();
    expect(woken.nextWakeAt).toBe(Math.ceil(now / QUANTUM) * QUANTUM);
    expect(woken.wakeReason).toMatch(/^interrupt:body-threshold:/);
  });

  test('the context exposes life-scheduler only when the town was founded with it', () => {
    const scheduled = town(true);
    const on = buildOpenResidentContext(
      scheduled.runtime.state,
      scheduled.manifest,
      scheduled.a,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect(on.lifeScheduler).toEqual({ version: 'life-scheduler-v1' });
    const legacy = town(false);
    const off = buildOpenResidentContext(
      legacy.runtime.state,
      legacy.manifest,
      legacy.a,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect('lifeScheduler' in off).toBe(false);
  });
});
