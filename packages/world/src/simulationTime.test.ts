import type { WorldAgentStateInput } from './projection';
import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import type { TownCalendarPolicy } from '@aivilization/society';
import {
  applyWorldEvent,
  assertAdvanceSimulationTimePayload,
  createWorldProjection,
  dispatchWorldCommand,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

/** A system `AdvanceSimulationTime` command in the test simulation `sim-1`. */
const advanceCommand = (id: string, deltaMs: number, issuedAt: number) =>
  createCommandEnvelope({
    id,
    simulationId: 'sim-1',
    source: 'system',
    type: 'AdvanceSimulationTime',
    payload: { deltaMs },
    issuedAt,
  });

/** A resident with the common defaults; each test states only what differs. */
const agentState = (
  id: string,
  overrides: Partial<WorldAgentStateInput> = {},
): WorldAgentStateInput => ({
  agentId: asAgentId(id),
  physiology: { energy: 100, satiety: 80, health: 100 },
  educationScore: 0,
  balance: 0,
  residentialTier: 1,
  job: null,
  inventory: {},
  ...overrides,
});

const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
};

describe('world simulation time', () => {
  test('creates a server-authoritative default clock on the world projection', () => {
    const projection = createWorldProjection({ agents: [] });

    expect(projection.clock).toEqual({ now: 0, tickDurationMs: 1000 });
  });

  test('allows simulations to seed the world projection clock', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 1000, tickDurationMs: 250 },
    });

    expect(projection.clock).toEqual({ now: 1000, tickDurationMs: 250 });
  });

  test('dispatches AdvanceSimulationTime into a replayable SimulationTimeAdvanced event', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 1000, tickDurationMs: 250 },
    });

    const events = dispatchWorldCommand({
      command: advanceCommand('command-time-1', 250, 1000),
      projection,
      policies,
      nextSequence: 7,
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: 'command-time-1:event:0',
      commandId: 'command-time-1',
      type: 'SimulationTimeAdvanced',
      payload: {
        previous: { now: 1000, tickDurationMs: 250 },
        next: { now: 1250, tickDurationMs: 250 },
        deltaMs: 250,
      },
      occurredAt: 1000,
      sequence: 7,
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.clock).toEqual({ now: 1250, tickDurationMs: 250 });
    expect(updated.agents).toEqual(projection.agents);
    expect(updated.rejectedActions).toEqual([]);
  });

  test('rejects invalid AdvanceSimulationTime payloads before mutating projection time', () => {
    expect(() => assertAdvanceSimulationTimePayload({ deltaMs: -1 })).toThrow(
      /AdvanceSimulationTime deltaMs/,
    );

    const projection = createWorldProjection({ agents: [] });
    expect(() =>
      dispatchWorldCommand({
        command: advanceCommand('command-time-invalid', Number.POSITIVE_INFINITY, 0),
        projection,
        policies,
        nextSequence: 1,
      }),
    ).toThrow(/AdvanceSimulationTime deltaMs/);
    expect(projection.clock).toEqual({ now: 0, tickDurationMs: 1000 });
  });
});

describe('town calendar and passive decay', () => {
  const DAY = 86_400_000;
  const calendarPolicy: TownCalendarPolicy = {
    policyVersion: 'town-calendar-v1',
    dayLengthMs: DAY,
    phases: [
      { phase: 'night', startFraction: 0 },
      { phase: 'dawn', startFraction: 0.175 },
      { phase: 'day', startFraction: 0.3 },
      { phase: 'dusk', startFraction: 0.8 },
      { phase: 'evening', startFraction: 0.875 },
    ],
    physiologicalDecay: { energyPerHour: 6.25, satietyPerHour: 12.5 },
  };
  const calendarPolicies: WorldCommandPolicies = { ...policies, calendar: calendarPolicy };

  function advanceCalendar(
    projection: WorldProjection,
    commandId: string,
    deltaMs: number,
    issuedAt: number,
    overridePolicies: WorldCommandPolicies = calendarPolicies,
  ) {
    return dispatchWorldCommand({
      command: createCommandEnvelope({
        id: commandId,
        simulationId: 'sim-1',
        source: 'system',
        type: 'AdvanceSimulationTime',
        payload: { deltaMs },
        issuedAt,
      }),
      projection,
      policies: overridePolicies,
      nextSequence: 1,
    });
  }

  test('emits one TownDayPhaseChanged per crossed phase start, in order, with exact times', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 0, tickDurationMs: DAY },
    });
    const events = advanceCalendar(projection, 'command-calendar-day', DAY, DAY);

    expect(events.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
    ]);
    const transitions = events.slice(1).map((event) => event.payload);
    expect(transitions).toEqual([
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'night',
        phase: 'dawn',
        startedAtMs: 15_120_000,
        endsAtMs: 25_920_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'dawn',
        phase: 'day',
        startedAtMs: 25_920_000,
        endsAtMs: 69_120_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'day',
        phase: 'dusk',
        startedAtMs: 69_120_000,
        endsAtMs: 75_600_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'dusk',
        phase: 'evening',
        startedAtMs: 75_600_000,
        endsAtMs: 86_400_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 1,
        previousPhase: 'evening',
        phase: 'night',
        startedAtMs: 86_400_000,
        endsAtMs: 101_520_000,
      },
    ]);

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.calendar).toEqual({ dayIndex: 1, phase: 'night', since: 86_400_000 });

    // Replaying the recorded stream reproduces the slice; redispatching the
    // same command regenerates the identical events (pure clock function).
    const replayed = events.reduce(
      applyWorldEvent,
      createWorldProjection({
        agents: [],
        clock: { now: 0, tickDurationMs: DAY },
      }),
    );
    expect(replayed.calendar).toEqual(updated.calendar);
    expect(
      advanceCalendar(
        createWorldProjection({ agents: [], clock: { now: 0, tickDurationMs: DAY } }),
        'command-calendar-day',
        DAY,
        DAY,
      ),
    ).toEqual(events);
  });

  test('treats phase boundaries as half-open: exact-at-to emits, exact-at-from does not', () => {
    const base = () =>
      createWorldProjection({ agents: [], clock: { now: 0, tickDurationMs: 1000 } });

    // Advance exactly onto the dawn boundary: the transition is reached.
    const onto = advanceCalendar(base(), 'command-calendar-boundary', 15_120_000, 15_120_000);
    expect(onto.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'TownDayPhaseChanged',
    ]);

    // Advance one millisecond short of it: nothing yet.
    const short = advanceCalendar(base(), 'command-calendar-short', 15_119_999, 15_119_999);
    expect(short.map((event) => event.type)).toEqual(['SimulationTimeAdvanced']);

    // A later advance starting exactly at the boundary does not re-emit it.
    const settled = onto.reduce(applyWorldEvent, base());
    const next = createWorldProjection({
      agents: [],
      clock: { now: 15_120_000, tickDurationMs: 1000 },
      ...(settled.calendar === undefined ? {} : { calendar: settled.calendar }),
    });
    const after = advanceCalendar(next, 'command-calendar-after', 1000, 15_121_000);
    expect(after.map((event) => event.type)).toEqual(['SimulationTimeAdvanced']);
  });
});
