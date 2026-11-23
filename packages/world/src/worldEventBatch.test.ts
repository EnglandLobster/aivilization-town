import {
  asAgentId,
  asLocationId,
  createCommandEnvelope,
  createEventEnvelope,
  type CoreCommandType,
} from '@aivilization/sim-core';
import { RESIDENT_REST_POLICY } from '@aivilization/society';
import { expect, test } from 'vitest';
import {
  applyWorldEvent,
  applyWorldEvents,
  createWorldProjection,
  dispatchWorldCommand,
  isPassiveResidentTimeEvent,
  WorldEventBatch,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
  sleep: { energyRecoveryPerSecond: 0.1, maxEnergy: 100 },
  sleepDeprivation: { energyThreshold: 20, healthDecayPerSecond: 0.01, minHealth: 0 },
  calendar: {
    policyVersion: 'town-calendar-v1',
    dayLengthMs: 86400000,
    phases: [{ phase: 'night', startFraction: 0 }],
    physiologicalDecay: { energyPerHour: 36, satietyPerHour: 18 },
  },
};
const ids = ['a', 'b', 'c', 'd', 'e'];

/** Five residents, three of them asleep for different lengths; one advance that ends two sleeps. */
function sleepingTown() {
  let w: WorldProjection = createWorldProjection({
    agents: ids.map((id) => ({
      agentId: asAgentId(id),
      locationId: asLocationId('home'),
      physiology: { energy: 10, satiety: 80, health: 90 },
      educationScore: 0,
      balance: 100,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
    moneySupply: 500,
    locations: [
      {
        locationId: asLocationId('home'),
        name: 'Home',
        kind: 'residence',
        activityAffinities: [],
        capacity: 10,
      },
    ],
  });
  let sequence = 0;
  const commit = (events: readonly WorldEvent[]) => {
    for (const e of events) w = applyWorldEvent(w, e);
    sequence += events.length;
    return events;
  };
  commit([
    createEventEnvelope({
      id: 'enable',
      simulationId: 'test',
      type: 'ResidentRestEnabled',
      payload: { policy: RESIDENT_REST_POLICY },
      occurredAt: w.clock.now,
      sequence: 1,
    }),
  ]);
  const act = (type: CoreCommandType, payload: unknown, actorId?: string) =>
    dispatchWorldCommand({
      projection: w,
      policies,
      nextSequence: sequence + 1,
      command: createCommandEnvelope({
        id: `cmd-${sequence}`,
        simulationId: 'test',
        type,
        payload,
        issuedAt: w.clock.now,
        ...(actorId === undefined ? { source: 'system' as const } : { actorId }),
      }),
    });
  commit(act('AgentSleep', { durationSeconds: 125 }, 'a'));
  commit(act('AgentSleep', { durationSeconds: 3600 }, 'b'));
  commit(act('AgentSleep', { durationSeconds: 200 }, 'd'));
  const before = w;
  const events = act('AdvanceSimulationTime', { deltaMs: 5 * 60_000 });
  return { before, events };
}

test('a batch ends exactly where applying the events one by one ends', () => {
  const { before, events } = sleepingTown();
  expect(events.filter(isPassiveResidentTimeEvent).length).toBeGreaterThan(ids.length * 5);
  const sequential = events.reduce(applyWorldEvent, before);
  const batched = applyWorldEvents(before, events);
  expect(batched).toEqual(sequential);
  // Same entries in the same order, not just the same contents.
  expect(JSON.stringify(batched)).toBe(JSON.stringify(sequential));
  expect(Object.keys(batched.residentRest!.activeByActor)).toEqual(['b']);
});

test('a batch never changes what it was given or what it returned', () => {
  const { before, events } = sleepingTown();
  const given = structuredClone(before);
  const half = Math.floor(events.length / 2);
  const batch = new WorldEventBatch(before);
  const first = batch.apply(events.slice(0, half)).done();
  const kept = structuredClone(first);
  const end = batch.apply(events.slice(half)).done();
  expect(before).toEqual(given);
  expect(first).toEqual(kept);
  expect(first).toEqual(events.slice(0, half).reduce(applyWorldEvent, before));
  expect(end).toEqual(events.reduce(applyWorldEvent, before));
});

test('an event that is invalid one by one is invalid in a batch', () => {
  const { before, events } = sleepingTown();
  const rest = events.find((e) => e.type === 'ResidentRestSessionChanged')!;
  // Replaying a progress event twice: its revision no longer follows the session's.
  const twice = [...events.slice(0, events.indexOf(rest) + 1), rest];
  expect(() => twice.reduce(applyWorldEvent, before)).toThrow('invalid-rest-transition');
  expect(() => applyWorldEvents(before, twice)).toThrow('invalid-rest-transition');
});
