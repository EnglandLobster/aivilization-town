import { asAgentId, asLocationId, createEventEnvelope } from '@aivilization/sim-core';
import {
  INTER_TOWN_BODY_TRANSFER_VERSION,
  RESIDENT_REST_POLICY,
  portableDigest,
  type MigrationJourney,
} from '@aivilization/society';
import { expect, test } from 'vitest';
import { interTownArrival } from './interTownAccounting';
import {
  applyWorldEvent,
  createWorldProjection,
  residentTownAbsenceEvents,
  RESIDENT_ACTIVITY_PROGRESS_VERSION,
  type WorldAgentStateInput,
  type WorldEvent,
  type WorldProjection,
} from './index';

const agent = (overrides: Partial<WorldAgentStateInput> = {}): WorldAgentStateInput => ({
  agentId: asAgentId('lk:r028'),
  locationId: asLocationId('station'),
  physiology: { energy: 50, satiety: 60, health: 100 },
  educationScore: 0,
  balance: 10_000,
  residentialTier: 1,
  job: null,
  inventory: {},
  ...overrides,
});

function projection(): WorldProjection {
  const w = createWorldProjection({
    agents: [agent()],
    locations: [
      {
        locationId: asLocationId('station'),
        name: '客运站',
        kind: 'market',
        activityAffinities: [],
        capacity: null,
      },
    ],
    clock: { now: 1_000, tickDurationMs: 60_000 },
  });
  return {
    ...w,
    residentRest: {
      policy: RESIDENT_REST_POLICY,
      sessions: {
        rest: {
          id: 'rest',
          actorId: 'lk:r028',
          locationId: 'station',
          revision: 1,
          startedAt: 1_000,
          until: 3_601_000,
          settledAt: 1_000,
          elapsedMs: 0,
          energyPerSecond: 0.003,
          maximum: 100,
          status: 'active',
        },
      },
      activeByActor: { 'lk:r028': 'rest' },
    },
    activityTimeByAgent: {
      'lk:r028': {
        agentId: asAgentId('lk:r028'),
        activity: 'sleep',
        commandType: 'AgentSleep',
        policyVersion: RESIDENT_ACTIVITY_PROGRESS_VERSION,
        settlementTiming: 'effects-during-activity',
        startedAt: 1_000,
        durationSeconds: 3_600,
        availableAt: 3_601_000,
        committedAt: 1_000,
      },
    },
  };
}

function arrivalEvent(
  w: WorldProjection,
  options: { readonly bodyTransfer: boolean; readonly energy: number },
): WorldEvent {
  const portable = { licenses: [], skillTiers: {} };
  const journey: MigrationJourney = {
    journeyId: 'journey-return',
    actorId: 'lk:r028',
    fromTown: 'hewan',
    toTown: 'lingkou',
    mode: 'sojourn',
    returning: true,
    cashCents: 500,
    fareCents: 0,
    departsAt: 500,
    arrivesAt: w.clock.now,
    portable,
    portableDigest: portableDigest(portable),
    memorySummary: '',
    person: {
      displayName: '朱秀兰',
      background: '',
      physiology: { energy: options.energy, satiety: 57, health: 99 },
      educationScore: 0,
      residentialTier: 1,
    },
    ...(options.bodyTransfer ? { bodyTransfer: INTER_TOWN_BODY_TRANSFER_VERSION } : {}),
  };
  return createEventEnvelope({
    id: `return:${options.bodyTransfer ? 'new' : 'old'}`,
    simulationId: 'sim',
    sequence: 2,
    occurredAt: w.clock.now,
    type: 'ResidentArrivedFromTown' as const,
    payload: {
      envelopeId: 'envelope-return',
      journey,
      transactions: interTownArrival(journey),
      at: w.clock.now,
      locationId: w.agents['lk:r028']!.locationId!,
    },
  });
}

test('departure interrupts an active rest session at the boundary and clears its reservation', () => {
  const events = residentTownAbsenceEvents({
    projection: projection(),
    simulationId: 'sim',
    requestId: 'depart-1',
    nextSequence: 2,
    actorId: 'lk:r028',
  });
  expect(events).toHaveLength(1);
  expect(events[0]!.type).toBe('ResidentRestSessionChanged');
  const after = applyWorldEvent(projection(), events[0]!);
  expect(after.residentRest!.activeByActor['lk:r028']).toBeUndefined();
  expect(after.residentRest!.sessions.rest!.status).toBe('interrupted');
  expect(after.activityTimeByAgent['lk:r028']!.availableAt).toBe(1_000);
});

test('a new inter-town journey restores the arriving body; an older journey keeps the old record', () => {
  const base = projection();
  const restored = applyWorldEvent(base, arrivalEvent(base, { bodyTransfer: true, energy: 38 }));
  expect(restored.agents['lk:r028']!.physiology).toEqual({ energy: 38, satiety: 57, health: 99 });
  expect(restored.agents['lk:r028']!.balance).toBe(10_500);

  const legacy = applyWorldEvent(base, arrivalEvent(base, { bodyTransfer: false, energy: 38 }));
  expect(legacy.agents['lk:r028']!.physiology).toEqual({ energy: 50, satiety: 60, health: 100 });
  expect(legacy.agents['lk:r028']!.balance).toBe(10_500);
});
