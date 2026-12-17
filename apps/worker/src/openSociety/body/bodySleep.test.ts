import { asAgentId, asLocationId } from '@aivilization/sim-core';
import { RESIDENT_REST_POLICY } from '@aivilization/society';
import {
  createWorldProjection,
  writeW3CityProjection,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { bodySleepForResident } from './bodySleep';

const rider = asAgentId('rider-1');
const gate = asLocationId('county-gate');
const market = asLocationId('county-market');
const now = 100_000;
const lineId = 'county-bus-1';

const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 20, health: 20 },
  sleep: { energyRecoveryPerSecond: 0.01, maxEnergy: 100 },
};

function state(booked: boolean): OpenSocietyState {
  const base = createWorldProjection({
    agents: [
      {
        agentId: rider,
        locationId: gate,
        physiology: { energy: 10, satiety: 70, health: 100 },
        educationScore: 0,
        balance: 1_000,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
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
    clock: { now, tickDurationMs: 1_000 },
  });
  const withRest = {
    ...base,
    residentRest: {
      policy: RESIDENT_REST_POLICY,
      sessions: {},
      activeByActor: {},
    },
  };
  const world = writeW3CityProjection(withRest, {
    districts: {
      districtIds: ['district-gate', 'district-market'],
      placeDistricts: { [gate]: 'district-gate', [market]: 'district-market' },
      areaDistricts: { 'area-gate': 'district-gate', 'area-market': 'district-market' },
      gateways: { 'district-gate': gate, 'district-market': market },
      adoptedAt: 0,
    },
    transit: {
      lines: {
        [lineId]: {
          version: 'cross-district-transit-v1',
          lineId,
          fromAreaId: 'area-gate',
          toAreaId: 'area-market',
          headwayMs: 60_000,
          seatCapacity: 4,
          farePerSegment: 100,
          rideSeconds: 60,
          publishedAt: 0,
        },
      },
      rides: booked
        ? {
            'ride-1': {
              rideId: 'ride-1',
              lineId,
              riderId: rider,
              fromDistrictId: 'district-gate',
              toDistrictId: 'district-market',
              departureAt: 120_000,
              fare: 100,
              bookedAt: 60_000,
              status: 'booked',
            },
          }
        : {},
    },
  });
  return {
    residents: { [rider]: { deceased: undefined } },
    world,
    worldSequence: 0,
  } as unknown as OpenSocietyState;
}

const manifest = { simulationId: 'sim-1', provenance: {} } as unknown as OpenSocietyManifest;

describe('body layer sleep and cross-district rides', () => {
  test('does not force a booked bus rider to sleep and miss the ride', () => {
    const input = {
      state: state(true),
      manifest,
      policies,
      residentId: rider,
      requestId: 'sleep-booked-rider',
    };
    expect(bodySleepForResident(input)).toBeUndefined();
  });

  test('still forces sleep for a tired rider with no booked bus', () => {
    const slept = bodySleepForResident({
      state: state(false),
      manifest,
      policies,
      residentId: rider,
      requestId: 'sleep-idle-rider',
    });
    expect(slept).toMatchObject({ outcome: 'slept' });
    expect(
      slept?.effects.worldEvents?.some((event) => event.type === 'ResidentRestSessionChanged'),
    ).toBe(true);
  });
});
