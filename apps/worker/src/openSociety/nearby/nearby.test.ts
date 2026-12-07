import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { createOpenSocietyManifest, serializableWorldPolicy } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { ToolRefusal } from '../arguments';
import { nearbyAt, nearbyContext, presenceIndexFromResidents } from './nearbyIndex';
import { compareNearbyPresence, type InPersonStatement } from './nearbyTypes';
import { executeNearbyTool } from './nearbyTools';
import { defaultAttention, withInterruptSignals } from '../interrupts/interruptDelivery';
import { townDayIndex } from '../interrupts/checkpoints';
import { residentActivityStage } from '../body/activityStage';
import { TOWN_BODY_TERMS } from '../townBodyTerms';
import type { OpenAgentInterruptsPolicy } from '@aivilization/agent-runtime';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const QUANTUM = 300_000;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

type World = OpenSocietyState['world'];
type MutableWorld = Omit<
  { -readonly [K in keyof World]: World[K] },
  'clock' | 'agents' | 'activityTimeByAgent' | 'transitByAgent' | 'residentCommerce'
> & {
  clock: { -readonly [K in keyof World['clock']]: World['clock'][K] };
  agents: Record<string, World['agents'][string]>;
  activityTimeByAgent: Record<string, World['activityTimeByAgent'][string]>;
  transitByAgent?: NonNullable<World['transitByAgent']>;
  residentCommerce?: NonNullable<World['residentCommerce']>;
};
type MutableState = Omit<
  OpenSocietyState,
  'world' | 'residents' | 'information' | 'inPerson' | 'nearby' | 'presenceIndex'
> & {
  world: MutableWorld;
  residents: Record<string, OpenSocietyState['residents'][string]>;
  information: {
    spaces: Record<string, OpenSocietyState['information']['spaces'][string]>;
    documents: Record<string, OpenSocietyState['information']['documents'][string]>;
    history: OpenSocietyState['information']['history'];
    messages: OpenSocietyState['information']['messages'];
  };
  inPerson?: NonNullable<OpenSocietyState['inPerson']>;
  nearby?: NonNullable<OpenSocietyState['nearby']>;
  presenceIndex?: NonNullable<OpenSocietyState['presenceIndex']>;
};
const mutable = (state: OpenSocietyState): MutableState => structuredClone(state);

function town(input: { count?: number; at?: string; interrupts?: OpenAgentInterruptsPolicy } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'resident-nearby-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    count: input.count ?? 4,
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    addressedWake: true,
    interrupts: input.interrupts ?? true,
    nearby: true,
  });
  let manifest: OpenSocietyManifest = base;
  if (input.at !== undefined) {
    const agents = { ...base.initialWorld.agents };
    for (const resident of base.residents)
      agents[resident.id] = {
        ...agents[resident.id]!,
        locationId: input.at as never,
      };
    const initialWorld = { ...base.initialWorld, agents };
    manifest = {
      ...base,
      initialWorld,
      worldPolicies: serializableWorldPolicy(base.seed, initialWorld, base.rhythm),
    };
  }
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const ids = manifest.residents.map((resident) => resident.id);
  let calls = 0;
  const turn = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, {
      name,
      arguments: args,
      requestId: `n${++calls}`,
    });
    runtime.finishTurn(actor, { summary: 'test' });
    return result;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const result = turn(actor, name, args);
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  return { root, runtime, manifest, ids, turn, ok };
}

const fakeStatement = (over: Partial<InPersonStatement> = {}): InPersonStatement => ({
  id: 'spk-test',
  speakerId: 'a',
  recipientIds: ['b'],
  locationId: 'workshop',
  at: 0,
  chars: 4,
  content: 'text',
  ...over,
});

const transitRecord = (agentId: string, from: string, to: string, at: number) =>
  ({
    agentId,
    fromLocationId: from,
    toLocationId: to,
    routeLocationIds: [from, to],
    spatialPolicyVersion: 'test-spatial',
    baseTravelDurationSeconds: 60,
    congestionMultiplier: 1,
    travelDurationSeconds: 60,
    departedAt: at,
    arrivesAt: at + 60_000,
    reason: 'move',
  }) as never;

describe('nearby view', () => {
  test('caps each list with the exact total, orders by arrival then ID, and hides travellers', () => {
    const { runtime, ids } = town({ count: 5, at: 'workshop' });
    const [a, b, c, d, viewer] = ids as [string, string, string, string, string];
    const state = mutable(runtime.state);
    const loc = Object.keys(state.world.locations)[0]!;
    const other = Object.keys(state.world.locations)[1]!;
    const now = 10_000;
    state.world.clock.now = now;
    const arrivals: Record<string, number> = { [a]: 100, [b]: 100, [c]: 50, [d]: 200 };
    for (const id of [a, b, c, d, viewer]) {
      state.world.agents[id] = { ...state.world.agents[id]!, locationId: loc as never };
      state.residents[id] = {
        ...state.residents[id]!,
        presence: { locationId: loc, arrivedAt: arrivals[id] ?? 300 },
      };
    }
    state.nearby = { ...state.nearby!, maxPeople: 2, maxCounters: 1, maxPublicPosts: 1 };
    state.presenceIndex = presenceIndexFromResidents(state.residents);
    state.world.transitByAgent = { [d]: transitRecord(d, loc, other, now) };
    const publicSpace = {
      id: 'space-public',
      ownerId: a,
      title: 'Public',
      visibility: 'public' as const,
      posting: 'everyone' as const,
      members: [],
      revision: 1,
      createdAt: 0,
    };
    state.information.spaces[publicSpace.id] = publicSpace;
    state.information.spaces['space-private'] = {
      ...publicSpace,
      id: 'space-private',
      visibility: 'private',
    };
    const doc = (id: string, spaceId: string, at: number, content: string) => ({
      id,
      spaceId,
      path: `posts/${id}`,
      authorId: a,
      content,
      revision: 1,
      createdAt: at,
      updatedAt: at,
      deleted: false,
      relatedTo: loc,
    });
    state.information.documents['public-1'] = doc('public-1', publicSpace.id, 5, 'Public one');
    state.information.documents['public-2'] = doc('public-2', publicSpace.id, 6, 'Public two');
    state.information.documents['private-1'] = doc(
      'private-1',
      'space-private',
      7,
      'PRIVATE_SECRET',
    );
    const counter = (id: string, at: number, placeId: string, active = true) => ({
      id,
      sellerId: a,
      kind: 'goods' as const,
      commodity: 'Wheat',
      description: '',
      unitPrice: 2,
      maxQuantity: 10,
      revision: 1,
      active,
      at,
      placeId,
      counter: true as const,
      shelf: 1,
    });
    state.world.residentCommerce = {
      policy: {
        version: 'resident-commerce-v1',
        maxText: 100,
        maxParticipants: 10,
        maxAmount: 100,
      },
      offers: {
        'counter-1': counter('counter-1', 8, loc),
        'counter-2': counter('counter-2', 9, loc),
        'counter-off': counter('counter-off', 10, loc, false),
        'counter-other': counter('counter-other', 11, other),
      },
      orders: {},
      requests: {},
      deposits: {},
    } as never;
    state.inPerson = {
      version: 'resident-in-person-v1',
      statements: {
        'spk-1': fakeStatement({
          id: 'spk-1',
          speakerId: a,
          recipientIds: [b],
          locationId: loc,
          at: now,
          content: 'PRIVATE_WORDS',
        }),
      },
    };
    const view = nearbyAt(state, loc, viewer)!;
    expect(view.totalPeople).toBe(3);
    expect(view.people).toHaveLength(2);
    expect(view.people.map((person) => person.residentId)).toEqual(
      [
        { residentId: c, arrivedAt: 50 },
        { residentId: a, arrivedAt: 100 },
      ]
        .sort(compareNearbyPresence)
        .map((person) => person.residentId),
    );
    expect(view.totalCounters).toBe(2);
    expect(view.counters).toHaveLength(1);
    expect(view.totalPublicPosts).toBe(2);
    expect(view.publicPosts).toHaveLength(1);
    expect(view.publicPosts[0]!.summary).toBe('Public two');
    expect(view.people.find((person) => person.residentId === a)!.speakingWith).toEqual([b]);
    const json = JSON.stringify(view);
    expect(json).not.toContain('PRIVATE_WORDS');
    expect(json).not.toContain('PRIVATE_SECRET');
    expect(json).not.toContain('mood');
    expect(json).not.toContain('stress');
    expect(json).not.toContain('health');
    const elsewhere = nearbyAt(state, other, viewer)!;
    expect(elsewhere.totalPeople).toBe(0);
    expect(elsewhere.totalCounters).toBe(1);
    expect(elsewhere.totalPublicPosts).toBe(0);
    expect(nearbyContext(state, viewer)?.locationId).toBe(loc);
  });

  test('a travelling resident has no nearby context of their own', () => {
    const { runtime, ids } = town({ count: 2, at: 'workshop' });
    const [a] = ids;
    const state = mutable(runtime.state);
    expect(nearbyContext(state, a!)!.locationId).toBe('workshop');
    state.world.transitByAgent = {
      [a!]: transitRecord(a!, 'workshop', 'market', state.world.clock.now),
    };
    expect(nearbyContext(state, a!)).toBeUndefined();
  });
});

describe('presence and replay', () => {
  test('presence follows committed movement and reopening reproduces the index exactly', () => {
    const { root, runtime, ids, ok } = town({ count: 3, at: 'workshop' });
    const [a, b] = ids as [string, string, string];
    const opening = runtime.state.world.clock.now;
    expect(runtime.state.residents[a]!.presence).toEqual({
      locationId: 'workshop',
      arrivedAt: opening,
    });
    const target = Object.keys(runtime.state.world.locations).find(
      (locationId) => locationId !== 'workshop',
    )!;
    ok(b, 'world.move', { targetLocationId: target });
    for (let i = 0; i < 12 && runtime.state.world.agents[b]!.locationId !== target; i++)
      runtime.advanceTime(HOUR, `advance-${i}`);
    expect(runtime.state.world.agents[b]!.locationId).toBe(target);
    const moved = runtime.state.residents[b]!.presence!;
    expect(moved.locationId).toBe(target);
    expect(moved.arrivedAt).toBeGreaterThanOrEqual(opening);
    const snapshot = structuredClone(runtime.state);
    runtime.close();
    const reopened = new OpenSocietyRuntime(root);
    clean.push(() => reopened.close());
    expect(reopened.state.presenceIndex).toEqual(snapshot.presenceIndex);
    expect(reopened.state.residents).toEqual(snapshot.residents);
    expect(reopened.state.inPerson).toEqual(snapshot.inPerson);
  });
});

describe('face-to-face talk', () => {
  test('different place, travelling, too many, too long and empty are each refused precisely', () => {
    const { runtime, ids } = town({ count: 5, at: 'workshop' });
    const [a, b, c, d, e] = ids as [string, string, string, string, string];
    const state = mutable(runtime.state);
    const other = Object.keys(state.world.locations).find((id) => id !== 'workshop')!;
    state.world.agents[b] = { ...state.world.agents[b]!, locationId: other as never };
    state.world.transitByAgent = {
      [c]: transitRecord(c, 'workshop', other, state.world.clock.now),
    };
    const attempt = (args: Record<string, unknown>) => {
      try {
        executeNearbyTool(state, a, 'nearby.speak', args, 'r1');
        return undefined;
      } catch (error) {
        expect(error).toBeInstanceOf(ToolRefusal);
        return (error as ToolRefusal).reason;
      }
    };
    expect(attempt({ recipientIds: [b], content: 'hi' })).toBe(`recipient-not-here:${b}`);
    expect(attempt({ recipientIds: [c], content: 'hi' })).toBe(`recipient-in-transit:${c}`);
    expect(attempt({ recipientIds: [d, e, a], content: 'hi' })).toBe('cannot-speak-to-self');
    expect(attempt({ recipientIds: [], content: 'hi' })).toBe('no-recipients');
    expect(attempt({ recipientIds: [d], content: '' })).toBe('empty-statement');
    expect(attempt({ recipientIds: [d], content: 'x'.repeat(501) })).toBe('statement-too-long');
    expect(attempt({ recipientIds: [d, e], content: 'ok' })).toBeUndefined();
  });

  test('awake recipients are immediate, a sleeping recipient waits for a checkpoint, text stays private', () => {
    const { runtime, ids, turn } = town({ count: 4, at: 'workshop' });
    const [a, b, c, bystander] = ids as [string, string, string, string];
    const began = runtime.state.world.clock.now;
    expect(turn(b, 'world.sleep', { durationSeconds: 2 * 3600 }).ok).toBe(true);
    expect(runtime.state.residents[b]!.attention).toBeUndefined();
    const spoke = turn(a, 'nearby.speak', { recipientIds: [b, c], content: 'Hello there' });
    expect(spoke.ok, spoke.error).toBe(true);
    expect(
      runtime.state.inPerson!.statements[Object.keys(runtime.state.inPerson!.statements)[0]!],
    ).toMatchObject({
      speakerId: a,
      recipientIds: [b, c],
      locationId: 'workshop',
      chars: 11,
      content: 'Hello there',
    });
    const asleep = runtime.state.residents[b]!.attention!;
    const inPersonSignals = asleep.pending.filter((signal) => signal.type === 'in-person');
    expect(inPersonSignals).toHaveLength(1);
    expect(inPersonSignals[0]!.urgency).toBe('next-checkpoint');
    expect(inPersonSignals[0]!.deliverAt).toBeGreaterThanOrEqual(began);
    expect(inPersonSignals[0]!.deliverAt).toBeLessThanOrEqual(began + HOUR + QUANTUM);
    const awake = runtime.state.residents[c]!.attention!;
    const awakeSignal = awake.pending.find((signal) => signal.type === 'in-person')!;
    expect(awakeSignal.urgency).toBe('immediate');
    expect(awakeSignal.deliverAt).toBeGreaterThanOrEqual(began);
    expect(awakeSignal.deliverAt - began).toBeLessThanOrEqual(QUANTUM);
    const view = turn(bystander, 'nearby.look', {});
    expect(view.ok, view.error).toBe(true);
    const data = view.data as { people: { residentId: string; speakingWith?: string[] }[] };
    expect(data.people.find((person) => person.residentId === a)!.speakingWith).toEqual([b, c]);
    expect(JSON.stringify(view.data)).not.toContain('Hello there');
    const hidden = turn(bystander, 'nearby.speech', {});
    expect(hidden.ok).toBe(true);
    expect((hidden.data as { total: number }).total).toBe(0);
    const own = turn(b, 'nearby.speech', {});
    expect((own.data as { total: number }).total).toBe(1);
    expect(JSON.stringify(own.data)).toContain('Hello there');
    // The same speaker before delivery is one signal.
    expect(turn(a, 'nearby.speak', { recipientIds: [b], content: 'Again' }).ok).toBe(true);
    expect(
      runtime.state.residents[b]!.attention!.pending.filter(
        (signal) => signal.type === 'in-person',
      ),
    ).toHaveLength(1);
    // A direct message is a separate channel with its own count.
    expect(turn(a, 'messages.send', { recipientId: bystander, content: 'dm only' }).ok).toBe(true);
    expect(Object.keys(runtime.state.information.messages)).toHaveLength(1);
    expect(Object.keys(runtime.state.inPerson!.statements)).toHaveLength(2);
    expect(
      runtime.state.residents[bystander]!.attention!.pending.some(
        (signal) => signal.type === 'addressed',
      ),
    ).toBe(true);
    const snapshot = structuredClone(runtime.state);
    runtime.close();
    void snapshot;
  });

  test('a sleeping recipient over the shared daily checkpoint limit is suppressed, not woken', () => {
    const { runtime, ids, turn } = town({ count: 3, at: 'workshop' });
    const [a, b] = ids as [string, string, string];
    expect(turn(b, 'world.sleep', { durationSeconds: 2 * 3600 }).ok).toBe(true);
    const state = mutable(runtime.state);
    const policy = runtime.manifest.policy;
    const max = policy.interrupts!.maxCheckpointWakesPerDay;
    state.residents[b] = {
      ...state.residents[b]!,
      attention: {
        ...defaultAttention(policy),
        deliveredToday: { day: townDayIndex(state.world.clock.now, DAY) ?? 0, count: max },
      },
    };
    const statement = fakeStatement({
      id: 'spk-cap',
      speakerId: a,
      recipientIds: [b],
      locationId: 'workshop',
      at: state.world.clock.now,
      content: 'cap',
    });
    const out = withInterruptSignals(
      state,
      policy,
      { inPersonStatements: [statement], experiences: [] },
      a,
      state.world.clock.now,
      undefined,
      { wakeGridQuantumMs: QUANTUM, dayLengthMs: DAY },
    );
    const recipient = out.residents!.find((resident) => resident.actorId === b)!;
    expect(residentActivityStage(state, b).stage).toBe('sleeping');
    // A throttled notice stays queued for a wake that happens anyway; it must not cause one.
    expect(recipient.attention!.suppressed).toBe(1);
    expect(recipient.nextWakeAt).toBe(state.residents[b].nextWakeAt);
    expect(recipient.attention!.pending.some((signal) => signal.type === 'in-person')).toBe(true);
  });

  test('cap one: awake speech reserves the social instant and a later addressed notice is suppressed', () => {
    const { runtime, ids, ok } = town({
      count: 3,
      at: 'workshop',
      interrupts: { ...TOWN_BODY_TERMS.interrupts, maxCheckpointWakesPerDay: 1 },
    });
    const [a, b, c] = ids as [string, string, string];
    ok(b, 'nearby.speak', { recipientIds: [a], content: 'hi' });
    expect(runtime.advanceTime(5_000, 'cap-one-time').ok).toBe(true);
    ok(c, 'messages.send', { recipientId: a, content: 'addressed' });
    expect(runtime.state.residents[a]!.attention!.suppressed).toBe(1);
  });
});
