import { createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import type { TownCalendarPolicy } from '@aivilization/society';
import {
  applyWorldEvent,
  createWorldProjection,
  dispatchWorldCommand,
  type WorldCommandPolicies,
  type WorldProjection,
} from './index';

const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
};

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
