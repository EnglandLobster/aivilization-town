import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import {
  HOUSING_OCCUPANCY_POLICY,
  PHYSICAL_HOUSING_REST_POLICY,
  RESIDENT_REST_POLICY,
  type PublishedCrossDistrictLine,
} from '@aivilization/society';
import { PUBLIC_LAND_USE_POLICY, emptyPremisesState } from '@aivilization/premises';
import { describe, expect, test } from 'vitest';
import {
  RESIDENT_ACTIVITY_PROGRESS_VERSION,
  applyWorldEvent,
  createWorldProjection,
  dispatchWorldCommand,
  planCrossDistrictDeparture,
  planCrossDistrictRide,
  writeW3CityProjection,
  type WorldAgentTransitState,
  type WorldAgentStateInput,
  type WorldCommandPolicies,
  type WorldProjection,
} from './index';
import { FIXTURE_PREMISES_POLICY } from './testFixtures/premisesPolicy';

const rider = asAgentId('rider-1');
const gate = asLocationId('county-gate');
const market = asLocationId('county-market');
const lineId = 'county-bus-1';
const publishedAt = 0;

const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
  sleep: { energyRecoveryPerSecond: 0.01, maxEnergy: 100 },
};

const line: PublishedCrossDistrictLine = {
  version: 'cross-district-transit-v1',
  lineId,
  fromAreaId: 'area-gate',
  toAreaId: 'area-market',
  headwayMs: 60_000,
  seatCapacity: 4,
  farePerSegment: 100,
  rideSeconds: 60,
  publishedAt,
};

const agent = (overrides: Partial<WorldAgentStateInput> = {}): WorldAgentStateInput => ({
  agentId: rider,
  locationId: gate,
  physiology: { energy: 60, satiety: 70, health: 100 },
  educationScore: 0,
  balance: 1_000,
  residentialTier: 1,
  job: null,
  inventory: {},
  ...overrides,
});

const ride = (
  overrides: Partial<{
    readonly rideId: string;
    readonly lineId: string;
    readonly riderId: string;
    readonly fromDistrictId: string;
    readonly toDistrictId: string;
    readonly departureAt: number;
    readonly fare: number;
    readonly bookedAt: number;
    readonly status: 'booked' | 'departed' | 'missed';
  }> = {},
) => ({
  rideId: 'ride-1',
  lineId,
  riderId: rider,
  fromDistrictId: 'district-gate',
  toDistrictId: 'district-market',
  departureAt: 120_000,
  fare: 100,
  bookedAt: 60_000,
  status: 'booked' as const,
  ...overrides,
});

function cityProjection(
  input: {
    readonly now?: number;
    readonly resting?: boolean;
    readonly ride?: ReturnType<typeof ride>;
    readonly transit?: WorldAgentTransitState;
  } = {},
): WorldProjection {
  const base = createWorldProjection({
    agents: [agent()],
    locations: [
      {
        locationId: gate,
        name: 'County Gate',
        kind: 'residence',
        activityAffinities: [],
        capacity: null,
      },
      {
        locationId: market,
        name: 'County Market',
        kind: 'market',
        activityAffinities: [],
        capacity: null,
      },
    ],
    clock: { now: input.now ?? 100_000, tickDurationMs: 1_000 },
    ...(input.transit === undefined ? {} : { transitByAgent: { [rider]: input.transit } }),
  });
  const withCity = writeW3CityProjection(base, {
    districts: {
      districtIds: ['district-gate', 'district-market'],
      placeDistricts: { [gate]: 'district-gate', [market]: 'district-market' },
      areaDistricts: { 'area-gate': 'district-gate', 'area-market': 'district-market' },
      gateways: { 'district-gate': gate, 'district-market': market },
      adoptedAt: 0,
    },
    transit: {
      lines: { [lineId]: line },
      rides: input.ride === undefined ? {} : { [input.ride.rideId]: input.ride },
    },
  });
  if (!input.resting)
    return {
      ...withCity,
      residentRest: {
        policy: RESIDENT_REST_POLICY,
        sessions: {},
        activeByActor: {},
      },
    };
  const now = input.now ?? 100_000;
  const session = {
    id: 'rest-1',
    actorId: rider,
    locationId: gate,
    revision: 1,
    startedAt: 0,
    until: 600_000,
    settledAt: now,
    elapsedMs: now,
    energyPerSecond: 0.01,
    maximum: 100,
    status: 'active' as const,
  };
  return {
    ...withCity,
    physicalHousingRest: { ...PHYSICAL_HOUSING_REST_POLICY },
    premises: emptyPremisesState(FIXTURE_PREMISES_POLICY, PUBLIC_LAND_USE_POLICY),
    housingOccupancy: { policy: HOUSING_OCCUPANCY_POLICY, revisions: {} },
    residentRest: {
      policy: RESIDENT_REST_POLICY,
      sessions: { [session.id]: session },
      activeByActor: { [rider]: session.id },
    },
    activityTimeByAgent: {
      [rider]: {
        agentId: rider,
        activity: 'sleep',
        commandType: 'AgentSleep',
        policyVersion: RESIDENT_ACTIVITY_PROGRESS_VERSION,
        settlementTiming: 'effects-during-activity',
        startedAt: session.startedAt,
        durationSeconds: 600,
        availableAt: session.until,
        committedAt: session.startedAt,
      },
    },
  };
}

describe('cross-district transit and rest', () => {
  test('a resting resident cannot book a cross-district ride, while an awake resident can', () => {
    const resting = planCrossDistrictRide({
      projection: cityProjection({ resting: true }),
      lineId,
      riderId: rider,
      rideId: 'ride-1',
    });
    expect(resting).toEqual({ accepted: false, reason: 'transit:rider-resting' });

    const awake = planCrossDistrictRide({
      projection: cityProjection(),
      lineId,
      riderId: rider,
      rideId: 'ride-1',
    });
    expect(awake.accepted).toBe(true);
  });

  test('a resting booked rider misses the departure instead of boarding the bus asleep', () => {
    const restingProjection = cityProjection({ resting: true, ride: ride() });
    const missed = planCrossDistrictDeparture({
      projection: restingProjection,
      lineId,
      departureAt: 120_000,
    });
    expect(missed.departed.riders).toEqual([]);
    expect(missed.departed.missedRideIds).toEqual(['ride-1']);
    expect(missed.journeys).toEqual([]);

    const awakeProjection = cityProjection({ ride: ride() });
    const boarded = planCrossDistrictDeparture({
      projection: awakeProjection,
      lineId,
      departureAt: 120_000,
    });
    expect(boarded.departed.riders).toHaveLength(1);
    expect(boarded.departed.missedRideIds).toEqual([]);
    expect(boarded.journeys).toMatchObject([
      { agentId: rider, fromLocationId: gate, toLocationId: market, arrivesAt: 180_000 },
    ]);
  });

  test('an in-transit rider cannot start sleeping during a cross-district ride', () => {
    const projection = cityProjection({
      now: 250_000,
      transit: {
        agentId: rider,
        fromLocationId: gate,
        toLocationId: market,
        routeLocationIds: [gate, market],
        spatialPolicyVersion: 'cross-district-transit-v1',
        baseTravelDurationSeconds: 50,
        congestionMultiplier: 1,
        travelDurationSeconds: 50,
        departedAt: 250_000,
        arrivesAt: 300_000,
        reason: 'cross-district-transit',
      },
    });
    const command = createCommandEnvelope({
      id: 'sleep-on-bus',
      simulationId: 'sim-1',
      actorId: rider,
      source: 'agent-runtime',
      type: 'AgentSleep',
      payload: { durationSeconds: 600 },
      issuedAt: 250_000,
    });
    const events = dispatchWorldCommand({
      command,
      projection,
      policies,
      nextSequence: 1,
    });
    expect(events[0]).toMatchObject({
      type: 'ActionRejected',
      payload: { reason: 'agent-in-transit' },
    });
  });

  test('advancing a legacy journal closes stale rest before a completed ride arrival settles', () => {
    const now = 300_000;
    const projection = cityProjection({
      now,
      resting: true,
      ride: ride({ departureAt: 200_000, bookedAt: 180_000 }),
      transit: {
        agentId: rider,
        fromLocationId: gate,
        toLocationId: market,
        routeLocationIds: [gate, market],
        spatialPolicyVersion: 'cross-district-transit-v1',
        baseTravelDurationSeconds: 50,
        congestionMultiplier: 1,
        travelDurationSeconds: 50,
        departedAt: 250_000,
        arrivesAt: 350_000,
        reason: 'cross-district-transit',
      },
    });
    const command = createCommandEnvelope({
      id: 'advance-legacy-conflict',
      simulationId: 'sim-1',
      source: 'system',
      type: 'AdvanceSimulationTime',
      payload: { deltaMs: 60_000 },
      issuedAt: now,
    });
    const events = dispatchWorldCommand({
      command,
      projection,
      policies,
      nextSequence: 1,
    });

    expect(events[0]).toMatchObject({
      type: 'ResidentRestSessionChanged',
      payload: { session: { status: 'interrupted', settledAt: now } },
    });
    expect(events[1]?.type).toBe('SimulationTimeAdvanced');
    expect(
      events.some(
        (event) =>
          event.type === 'PhysiologyChanged' && event.payload.elapsed?.restSessionId === 'rest-1',
      ),
    ).toBe(false);

    const replayed = events.reduce(applyWorldEvent, projection);
    expect(replayed.clock.now).toBe(now + 60_000);
    expect(replayed.agents[rider]?.locationId).toBe(market);
    expect(replayed.transitByAgent?.[rider]).toBeUndefined();
    expect(replayed.residentRest?.sessions['rest-1']).toMatchObject({
      status: 'interrupted',
      settledAt: now,
      elapsedMs: now,
    });
    expect(replayed.activityTimeByAgent[rider]).toMatchObject({
      availableAt: now,
      durationSeconds: now / 1000,
    });
    expect(replayed.agents[rider]?.balance).toBe(projection.agents[rider]?.balance);
    expect(() => events.reduce(applyWorldEvent, projection)).not.toThrow();
  });
});
