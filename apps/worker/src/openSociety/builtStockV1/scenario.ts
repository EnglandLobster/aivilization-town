/**
 * The `built-stock-v1` golden-town v2 scenario (Track B script evidence).
 *
 * It opens the 24-person W2a county fixture, derives a mixed-use shop-over-home from a structural
 * law, settles depreciation lazily, renovates, adds a floor, changes a use and demolishes, then
 * replays the committed facts into a fresh projection with one final settlement and compares the
 * bytes. It also records the refusals: area above the spec, area above the parcel, and any change
 * that is not the completion of a process.
 *
 * Script evidence only: no model, no resident turn, no claim about a mature run.
 */
import { createHash } from 'node:crypto';
import {
  applyWorldEvent,
  builtStockCapacity,
  builtStockDemolitionStreams,
  builtStockLedgerOf,
  completeBuiltStockProcessInWorld,
  createWorldProjection,
  enableBuiltStock,
  settleBuiltStockProjection,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import {
  builtFloorArea,
  createPremisesPolicy,
  emptyPremisesState,
  openBuiltStockProcess,
  recordBuiltStockWork,
  type BuiltFloor,
  type BuiltStockLaw,
  type BuiltStockProcess,
  type PremisesPolicy,
} from '@aivilization/premises';
import { asAgentId, createEventEnvelope, replayEvents } from '@aivilization/sim-core';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const BUILT_STOCK_SCENARIO_VERSION = 'built-stock-v1-scenario' as const;

export type BuiltStockScenarioStep = {
  readonly step: string;
  readonly at: number;
  readonly outcome: 'accepted' | 'refused';
  readonly detail: string;
};

export type BuiltStockScenario = {
  readonly version: typeof BUILT_STOCK_SCENARIO_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly people: number;
  readonly law: BuiltStockLaw;
  readonly live: WorldProjection;
  readonly replayed: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly steps: readonly BuiltStockScenarioStep[];
  readonly liveDigest: string;
  readonly replayDigest: string;
  readonly mixedUseCapacity: {
    readonly commercial: number;
    readonly residential: number;
  };
  readonly demolition: {
    readonly recoveredGoods: Readonly<Record<string, number>>;
    readonly wasteGoods: Readonly<Record<string, number>>;
  };
};

function premisesPolicy(): PremisesPolicy {
  return createPremisesPolicy({
    maxSites: 64,
    maxProjects: 256,
    maxProjectsPerController: 16,
    maxFloorArea: 2_000,
    maxWorkers: 30,
    maxReservations: 20,
    maxShiftMs: 8 * HOUR,
    settlementIntervalMs: HOUR,
    areaPerOccupant: 4,
    maxStoragePerArea: 100,
    baseMaterialsPerArea: { 'material-a': 1 },
    fixtureMaterials: {
      workstations: { 'material-a': 1 },
      careStations: { 'material-a': 1 },
      teachingStations: { 'material-a': 1 },
      storageUnits: { 'material-a': 1 },
    },
    workMsPerArea: HOUR,
    fixtureWorkMs: {
      workstations: HOUR,
      careStations: HOUR,
      teachingStations: HOUR,
      storageUnits: 100,
    },
    energyPerWorkHour: 10,
    satietyPerWorkHour: 5,
    maintenanceFraction: 0.25,
    refitFraction: 0.1,
    demolitionWorkFraction: 0.5,
    salvageFraction: 0.5,
    wearIntervalMs: DAY,
    wearPerInterval: 1,
  });
}

/** The fixture's own goods tables are the definition data; the scenario names no good itself. */
function scenarioLaw(goods: readonly string[]): BuiltStockLaw {
  const brick = goods[3] ?? goods[0] ?? 'material-a';
  const binder = goods[1] ?? goods[0] ?? 'material-b';
  return {
    version: 'built-stock-v1',
    specs: [
      {
        specId: 'shop-over-home',
        materialCosts: { [brick]: 4, [binder]: 1 },
        maxFloors: 3,
        maxFloorAreaM2: 60,
        designLifeMs: 90 * DAY,
        costPerM2: 50,
        capacityPerM2: { commercial: 0.25, residential: 0.05, storage: 0.5 },
        demolitionRecoveryBps: 6_000,
      },
    ],
  };
}

function seededProjection(
  law: BuiltStockLaw,
  parcelAreaM2: Readonly<Record<string, number>>,
): WorldProjection {
  const fixture = w2aCountyFixture();
  const base = {
    agents: fixture.people.map((person) => ({
      agentId: asAgentId(person.id),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 0,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
    clock: { now: 0, tickDurationMs: HOUR },
  } as const;
  const projection = createWorldProjection(base);
  const premises = emptyPremisesState(premisesPolicy(), {
    version: 'public-construction-use-v1',
    revision: 1,
    mode: 'open-with-funded-project',
    maxActiveProjectsPerController: 5,
    provenance: 'w2a-track-b-built-stock-scenario',
  });
  return enableBuiltStock({ ...projection, premises }, law, parcelAreaM2);
}

function eventOf(
  fact: {
    readonly type: 'BuiltStockCompleted' | 'BuiltStockRenovated' | 'BuiltStockDemolished';
    readonly buildingId: string;
    readonly parcelId: string;
    readonly at: number;
    readonly change: 'completed' | 'renovated' | 'added-floor' | 'use-changed' | 'demolished';
    readonly floors?: readonly BuiltFloor[];
    readonly condition?: number;
    readonly use?: BuiltFloor['use'];
    readonly recoveredGoods?: Readonly<Record<string, number>>;
    readonly wasteGoods?: Readonly<Record<string, number>>;
    readonly specId?: string;
    readonly processId?: string;
  },
  sequence: number,
): WorldEvent {
  const base = {
    buildingId: fact.buildingId,
    parcelId: fact.parcelId,
    at: fact.at,
    change: fact.change,
    ...(fact.floors === undefined ? {} : { floors: fact.floors }),
    ...(fact.condition === undefined ? {} : { condition: fact.condition }),
    ...(fact.use === undefined ? {} : { use: fact.use }),
    ...(fact.recoveredGoods === undefined ? {} : { recoveredGoods: fact.recoveredGoods }),
    ...(fact.wasteGoods === undefined ? {} : { wasteGoods: fact.wasteGoods }),
    ...(fact.specId === undefined ? {} : { specId: fact.specId }),
    ...(fact.processId === undefined ? {} : { processId: fact.processId }),
  };
  return createEventEnvelope({
    id: `${fact.type}:${fact.processId ?? fact.buildingId}`,
    simulationId: 'w2a-track-b-built-stock',
    type: fact.type,
    occurredAt: fact.at,
    sequence,
    payload: base,
  });
}

function process(input: {
  readonly processId: string;
  readonly buildingId: string;
  readonly parcelId: string;
  readonly openedAt: number;
  readonly plan: BuiltStockProcess['plan'];
}): BuiltStockProcess {
  const opened = openBuiltStockProcess({ ...input, requiredWorkMs: 2 * HOUR });
  return recordBuiltStockWork(opened, 2 * HOUR);
}

/** SHA-256 of the canonical JSON bytes. */
export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function runBuiltStockScenario(): BuiltStockScenario {
  const fixture = w2aCountyFixture();
  const law = scenarioLaw(fixture.nameTables.goods);
  const parcelAreaM2: Record<string, number> = {
    'parcel-noodle-shop': 160,
    'parcel-tea-house': 100,
    'parcel-inn': 200,
  };
  const initial = seededProjection(law, parcelAreaM2);
  const steps: BuiltStockScenarioStep[] = [];
  const events: WorldEvent[] = [];
  let live = initial;
  let sequence = 0;

  const advanceTo = (at: number): void => {
    live = settleBuiltStockProjection(live, at);
  };
  const record = (
    step: string,
    at: number,
    outcome: 'accepted' | 'refused',
    detail: string,
  ): void => {
    steps.push({ step, at, outcome, detail });
  };
  const complete = (candidate: BuiltStockProcess, at: number): void => {
    const result = completeBuiltStockProcessInWorld(live, candidate, at);
    if (!result.accepted) {
      record(candidate.plan.kind, at, 'refused', result.reason);
      return;
    }
    live = result.projection;
    sequence += 1;
    events.push(eventOf(result.event, sequence));
    record(candidate.plan.kind, at, 'accepted', result.event.change);
  };

  // 1. A mixed-use building: shop below, home above.
  complete(
    process({
      processId: 'p-noodle-build',
      buildingId: 'b-noodle',
      parcelId: 'parcel-noodle-shop',
      openedAt: 0,
      plan: {
        kind: 'new-build',
        specId: 'shop-over-home',
        floors: [
          { level: 0, areaM2: 60, use: 'commercial' },
          { level: 1, areaM2: 40, use: 'residential' },
        ],
      },
    }),
    0,
  );
  const mixedUseCapacity = {
    commercial: builtStockCapacity(live, 'b-noodle', 'commercial'),
    residential: builtStockCapacity(live, 'b-noodle', 'residential'),
  };

  // 2. Lazy daily settlement to day 5, then a renovation restores the shop.
  for (let day = 1; day <= 5; day += 1) advanceTo(day * DAY);
  complete(
    process({
      processId: 'p-noodle-renovate',
      buildingId: 'b-noodle',
      parcelId: 'parcel-noodle-shop',
      openedAt: 5 * DAY,
      plan: { kind: 'renovate', targetCondition: 0.98 },
    }),
    5 * DAY,
  );

  // 3. Daily settlement to day 12, then an added floor (inside the parcel ceiling).
  for (let day = 6; day <= 12; day += 1) advanceTo(day * DAY);
  complete(
    process({
      processId: 'p-noodle-add-floor',
      buildingId: 'b-noodle',
      parcelId: 'parcel-noodle-shop',
      openedAt: 12 * DAY,
      plan: { kind: 'add-floor', floor: { level: 2, areaM2: 30, use: 'storage' } },
    }),
    12 * DAY,
  );

  // 4. Daily settlement to day 18, then a use change (storage becomes a workshop).
  for (let day = 13; day <= 18; day += 1) advanceTo(day * DAY);
  complete(
    process({
      processId: 'p-noodle-use-change',
      buildingId: 'b-noodle',
      parcelId: 'parcel-noodle-shop',
      openedAt: 18 * DAY,
      plan: {
        kind: 'change-use',
        floors: [
          { level: 0, areaM2: 60, use: 'commercial' },
          { level: 1, areaM2: 40, use: 'residential' },
          { level: 2, areaM2: 30, use: 'commercial' },
        ],
      },
    }),
    18 * DAY,
  );

  // 5. Daily settlement to day 30, then demolition: recovered goods plus waste.
  for (let day = 19; day <= 30; day += 1) advanceTo(day * DAY);
  complete(
    process({
      processId: 'p-noodle-demolish',
      buildingId: 'b-noodle',
      parcelId: 'parcel-noodle-shop',
      openedAt: 30 * DAY,
      plan: { kind: 'demolish' },
    }),
    30 * DAY,
  );
  const demolition = builtStockDemolitionStreams(live);

  // 6. Refusals: area above the spec, area above the parcel, and a fact with no process.
  complete(
    process({
      processId: 'p-over-spec',
      buildingId: 'b-over-spec',
      parcelId: 'parcel-inn',
      openedAt: 0,
      plan: {
        kind: 'new-build',
        specId: 'shop-over-home',
        floors: [{ level: 0, areaM2: 61, use: 'commercial' }],
      },
    }),
    0,
  );
  complete(
    process({
      processId: 'p-over-parcel',
      buildingId: 'b-over-parcel',
      parcelId: 'parcel-tea-house',
      openedAt: 0,
      plan: {
        kind: 'new-build',
        specId: 'shop-over-home',
        floors: [
          { level: 0, areaM2: 60, use: 'commercial' },
          { level: 1, areaM2: 41, use: 'residential' },
        ],
      },
    }),
    0,
  );
  try {
    applyWorldEvent(live, {
      ...eventOf(
        {
          type: 'BuiltStockRenovated',
          buildingId: 'b-noodle',
          parcelId: 'parcel-noodle-shop',
          at: 0,
          change: 'renovated',
          condition: 1,
        },
        sequence + 1,
      ),
    });
    record('no-process', 0, 'refused', 'accepted-without-process');
  } catch (error) {
    record('no-process', 0, 'refused', error instanceof Error ? error.message : String(error));
  }

  // 7. Genesis replay: apply the committed facts only, then settle once at the final instant.
  const replayed = settleBuiltStockProjection(
    replayEvents(initial, events, applyWorldEvent),
    30 * DAY,
  );

  return {
    version: BUILT_STOCK_SCENARIO_VERSION,
    evidence: 'scripted-fixture',
    people: fixture.people.length,
    law,
    live,
    replayed,
    events,
    steps,
    liveDigest: digest(live),
    replayDigest: digest(replayed),
    mixedUseCapacity,
    demolition,
  };
}

/** The built stock ledger of a scenario's live projection; a convenience for reports and tests. */
export function liveLedger(scenario: BuiltStockScenario) {
  const ledger = builtStockLedgerOf(scenario.live);
  if (ledger === undefined) throw new Error('scenario-built-stock-missing');
  return ledger;
}

/** Total floor area of a building in the live projection, for area assertions. */
export function liveFloorArea(scenario: BuiltStockScenario, buildingId: string): number {
  const building = liveLedger(scenario).buildings[buildingId];
  if (building === undefined) throw new Error(`scenario-building-missing:${buildingId}`);
  return builtFloorArea(building);
}
