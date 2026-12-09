import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  createPremisesPolicy,
  emptyPremisesState,
  type EnvironmentFieldLaw,
  type UtilityNetworkLaw,
} from '@aivilization/premises';
import {
  applyWorldEvent,
  createEnvironmentFieldPort,
  createNetworkAvailabilityPort,
  createWorldProjection,
  enableEnvironmentFields,
  enableUtilityNetwork,
  enableWasteStock,
  environmentFieldSettlementFact,
  wasteGeneratedFact,
  wastePileSources,
  wasteRemovalFact,
  type WorldEvent,
  type WorldEventPayloadByType,
  type WorldProjection,
} from '../index';

const HOUR = 3_600_000;
const DAY = 86_400_000;

function town(withPremises = true): WorldProjection {
  const projection = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('r-a'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 1_000,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    clock: { now: 0, tickDurationMs: HOUR },
    moneySupply: 1_000,
  });
  if (!withPremises) return projection;
  return {
    ...projection,
    premises: emptyPremisesState(
      createPremisesPolicy({
        maxSites: 8,
        maxProjects: 8,
        maxProjectsPerController: 4,
        maxFloorArea: 1_000,
        maxWorkers: 8,
        maxReservations: 4,
        maxShiftMs: 8 * HOUR,
        settlementIntervalMs: HOUR,
        areaPerOccupant: 2,
        maxStoragePerArea: 50,
        baseMaterialsPerArea: { material: 1 },
        fixtureMaterials: {
          workstations: { material: 1 },
          careStations: { material: 1 },
          teachingStations: { material: 1 },
          storageUnits: { material: 1 },
        },
        workMsPerArea: HOUR,
        fixtureWorkMs: {
          workstations: HOUR,
          careStations: HOUR,
          teachingStations: HOUR,
          storageUnits: 10,
        },
        energyPerWorkHour: 1,
        satietyPerWorkHour: 1,
        maintenanceFraction: 0.1,
        refitFraction: 0.1,
        demolitionWorkFraction: 0.5,
        salvageFraction: 0.5,
        wearIntervalMs: DAY,
        wearPerInterval: 1,
      }),
      {
        version: 'public-construction-use-v1',
        revision: 1,
        mode: 'open-with-funded-project',
        maxActiveProjectsPerController: 2,
        provenance: 'track-u-handler-test',
      },
    ),
  };
}

const networkLaw = (): UtilityNetworkLaw => ({
  version: 'utility-network-v1',
  terms: {
    version: 'utility-network-v1',
    carriers: [{ commodity: 'carrier', storable: false, lossRate: 0.1 }],
    assets: [
      {
        assetId: 'asset',
        areaId: 'area',
        carrier: 'carrier',
        capacity: 10,
        connectionPoints: 1,
        condition: 1,
      },
    ],
    connections: [
      {
        connectionId: 'conn',
        accountId: 'r-a',
        carrier: 'carrier',
        mode: 'flat-rate',
        monthlyPrice: 10,
      },
    ],
    meters: [],
    rationing: [{ ruleId: 'rule', carrier: 'carrier', priorityOrder: [], publishedAt: 0 }],
  },
  tariffs: [{ carrier: 'carrier', meteredUnitPrice: 1, flatMonthlyPrice: 10, outsideUnitPrice: 5 }],
  depreciationPerDay: 0.01,
  maintenanceRestore: 100,
  periodDays: 30,
});

const fieldLaw = (): EnvironmentFieldLaw => ({
  version: 'environment-field-v1',
  readings: [
    { locationId: 'law', kind: 'noise', reading: 0, ceiling: 5, decayPerDay: 0.5, at: 0 },
    { locationId: 'law', kind: 'waste-pile', reading: 0, ceiling: 5, decayPerDay: 0.5, at: 0 },
  ],
  doseResponses: [
    { fieldKind: 'noise', threshold: 1, maxEffect: 0.5, diffusion: 'none' },
    { fieldKind: 'waste-pile', threshold: 1, maxEffect: 0.5, diffusion: 'none' },
  ],
});

const envelope = <T extends WorldEvent['type']>(
  type: T,
  payload: WorldEventPayloadByType[T],
  sequence: number,
  at: number,
): WorldEvent =>
  createEventEnvelope({
    id: `${type}:${sequence}`,
    simulationId: 'track-u-handler-test',
    type,
    occurredAt: at,
    sequence,
    payload,
  }) as WorldEvent;

describe('Track U world handlers', () => {
  test('enable helpers refuse a second activation and the real ports answer zero when off', () => {
    const bare = town();
    expect(createNetworkAvailabilityPort(bare).available('conn', 0)).toBe(0);
    expect(createEnvironmentFieldPort(bare).readingAt('place', 'noise', 0)).toBe(0);
    const enabled = enableWasteStock(bare);
    expect(() => enableWasteStock(enabled)).toThrow('already-enabled');
    const utility = enableUtilityNetwork(bare, networkLaw(), { conn: 'household' });
    expect(() => enableUtilityNetwork(utility, networkLaw(), { conn: 'household' })).toThrow(
      'already-enabled',
    );
    const fields = enableEnvironmentFields(bare, fieldLaw());
    expect(() => enableEnvironmentFields(fields, fieldLaw())).toThrow('already-enabled');
  });

  test('waste facts build only against a real stock and the pile is what remains', () => {
    let projection = enableWasteStock(town());
    const generated = wasteGeneratedFact(projection, {
      locationId: 'place',
      at: 0,
      commodity: 'scrap',
      quantity: 5,
      source: 'consumption',
    });
    projection = applyWorldEvent(
      projection,
      envelope(
        'WasteGenerated',
        {
          locationId: generated.locationId,
          at: generated.at,
          change: 'generated',
          commodity: generated.commodity,
          quantity: generated.quantity,
          source: generated.source,
        },
        1,
        0,
      ),
    );
    const collected = wasteRemovalFact(projection, {
      change: 'collected',
      locationId: 'place',
      at: DAY,
      commodity: 'scrap',
      quantity: 2,
    });
    projection = applyWorldEvent(
      projection,
      envelope(
        'WasteCollected',
        {
          locationId: collected.locationId,
          at: collected.at,
          change: 'collected',
          commodity: collected.commodity,
          quantity: collected.quantity,
        },
        2,
        DAY,
      ),
    );
    expect(wastePileSources(projection)).toEqual([{ locationId: 'place', magnitude: 3 }]);
    expect(() =>
      wasteRemovalFact(projection, {
        change: 'processed',
        locationId: 'place',
        at: DAY,
        commodity: 'scrap',
        quantity: 99,
      }),
    ).toThrow('removal-above-stock');
  });

  test('a settlement fact reads the waste pile and the field port is place-local', () => {
    let projection = enableWasteStock(town());
    projection = enableEnvironmentFields(projection, fieldLaw());
    projection = applyWorldEvent(
      projection,
      envelope(
        'WasteGenerated',
        {
          locationId: 'place',
          at: 0,
          change: 'generated',
          commodity: 'scrap',
          quantity: 4,
          source: 'consumption',
        },
        1,
        0,
      ),
    );
    const fact = environmentFieldSettlementFact(projection, {
      locationId: 'place',
      kind: 'waste-pile',
      at: DAY,
    });
    projection = applyWorldEvent(
      projection,
      envelope(
        'EnvironmentFieldSettled',
        { locationId: fact.locationId, kind: fact.kind, at: fact.at, reading: fact.reading },
        2,
        DAY,
      ),
    );
    expect(createEnvironmentFieldPort(projection).readingAt('place', 'waste-pile', DAY)).toBe(4);
    expect(createEnvironmentFieldPort(projection).readingAt('other', 'waste-pile', DAY)).toBe(0);
  });
});
