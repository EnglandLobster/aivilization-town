/**
 * `utility-network-v1` + `waste-stock-v1` + `environment-field-v1` golden-town v2 scenario
 * (Track U script evidence).
 *
 * It opens the 24-person county fixture, gives one household a metered water connection, one
 * household and one firm a flat-rate connection on the same network and the same published tariff,
 * runs a normal billing period and a peak-shortage period with an outside fallback and a published
 * proportional brownout, then produces waste, collects and processes part of it, settles the
 * place-level waste-pile and pollution fields and records a resident's exposure dose. The journal
 * is replayed into a fresh projection from the same opening snapshot and compared byte for byte.
 *
 * Evidence level: script. No model, no resident turn, no claim about a mature run.
 */
import { createHash } from 'node:crypto';
import {
  applyWorldEvent,
  createNetworkAvailabilityPort,
  createWorldProjection,
  enableEnvironmentFields,
  enableUtilityNetwork,
  enableWasteStock,
  environmentExposureFact,
  environmentFieldSettlementFact,
  environmentReadingAt,
  networkRationingFromPublic,
  networkTariffsFromPublic,
  planUtilityPeriodInWorld,
  wastePileSources,
  type WorldEvent,
  type WorldEventPayloadByType,
  type WorldProjection,
} from '@aivilization/world';
import {
  applyEnvironmentFieldFact,
  createPremisesPolicy,
  emptyEnvironmentFieldLedger,
  emptyPremisesState,
  planFieldSettlement,
  type NetworkCustomerKind,
  type PremisesPolicy,
  type UtilityNetworkLaw,
  type EnvironmentFieldLaw,
  type WasteStockLedger,
} from '@aivilization/premises';
import {
  asAgentId,
  createEventEnvelope,
  replayEvents,
  type SimulationClock,
} from '@aivilization/sim-core';
import { settleWastePeriod } from '@aivilization/materials';
import type {
  PublicUtilityRationingTerms,
  PublicUtilityTariffTerms,
} from '@aivilization/governance';
import { w2aCountyFixture, type W2aCountyFixture } from '../goldenTown/w2aCountyFixture';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SIMULATION_ID = 'w2a-track-u-utility-environment';
const OPENING = 0;

export const UTILITY_ENVIRONMENT_SCENARIO_VERSION = 'utility-environment-scenario-v1' as const;

export type UtilityEnvironmentScenario = {
  readonly version: typeof UTILITY_ENVIRONMENT_SCENARIO_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly fixture: W2aCountyFixture;
  readonly opening: WorldProjection;
  readonly live: WorldProjection;
  readonly replayed: WorldProjection;
  readonly events: readonly WorldEvent[];
  readonly liveDigest: string;
  readonly replayDigest: string;
  readonly bytesEqual: boolean;
  readonly normalPeriod: {
    readonly used: number;
    readonly loss: number;
    readonly produced: number;
    readonly purchased: number;
    readonly bills: readonly { readonly connectionId: string; readonly amount: number }[];
  };
  readonly shortagePeriod: {
    readonly mode: string;
    readonly ruleId?: string;
    readonly produced: number;
    readonly purchased: number;
    readonly used: number;
    readonly loss: number;
    readonly outsideCost: number;
    readonly allocations: readonly { readonly connectionId: string; readonly allocated: number }[];
    readonly meteredAvailabilityAfter: number;
    readonly meteredAvailabilityBefore: number;
    readonly dependentProcessConstrained: boolean;
  };
  readonly waste: {
    readonly generated: number;
    readonly collected: number;
    readonly processed: number;
    readonly closing: number;
    readonly conservationOk: boolean;
    readonly pileAfter: number;
  };
  readonly fields: {
    readonly wastePileReading: number;
    readonly wastePileCeiling: number;
    readonly pollutionReading: number;
    readonly pollutionCeiling: number;
    readonly neighbourReading: number;
    readonly oneShotReading: number;
    readonly segmentedReading: number;
    readonly segmentedEquivalent: boolean;
  };
  readonly exposure: {
    readonly residentId: string;
    readonly reading: number;
    readonly dwellMs: number;
    readonly effect: number;
    readonly healthDelta: number;
    readonly sleepQualityDelta: number;
    readonly healthBefore: number;
    readonly healthAfter: number;
  };
  readonly money: {
    readonly openingSupply: number;
    readonly closingSupply: number;
    readonly outsideCost: number;
    readonly boundaryOutflow: number;
    readonly treasury: number;
    readonly billedTotal: number;
  };
};

function premisesPolicy(goods: readonly string[]): PremisesPolicy {
  const material = goods[0] ?? 'material';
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
    baseMaterialsPerArea: { [material]: 1 },
    fixtureMaterials: {
      workstations: { [material]: 1 },
      careStations: { [material]: 1 },
      teachingStations: { [material]: 1 },
      storageUnits: { [material]: 1 },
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

function openingProjection(fixture: W2aCountyFixture): WorldProjection {
  const clock: SimulationClock = { now: OPENING, tickDurationMs: HOUR };
  const agents = fixture.people.map((person) => ({
    agentId: asAgentId(person.id),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance: 500,
    residentialTier: 1,
    job: null,
    inventory: {},
  }));
  const projection = createWorldProjection({
    agents,
    clock,
    moneySupply: agents.length * 500,
  });
  return {
    ...projection,
    premises: emptyPremisesState(premisesPolicy(fixture.nameTables.goods), {
      version: 'public-construction-use-v1',
      revision: 1,
      mode: 'open-with-funded-project',
      maxActiveProjectsPerController: 5,
      provenance: 'w2a-track-u-utility-environment',
    }),
  };
}

function publicTariffTerms(carrier: string): PublicUtilityTariffTerms {
  return {
    version: 'public-utility-tariff-v1',
    currency: 'cash',
    items: [{ carrier, meteredUnitPrice: 2, flatMonthlyPrice: 40, outsideUnitPrice: 5 }],
  };
}

function publicRationingTerms(carrier: string): PublicUtilityRationingTerms {
  return {
    version: 'public-utility-rationing-v1',
    rules: [
      {
        ruleId: 'peak-brownout',
        carrier,
        mode: 'proportional',
        priorityOrder: [],
        publishedAt: 0,
        periodDays: 10,
      },
    ],
  };
}

function networkLaw(fixture: W2aCountyFixture): UtilityNetworkLaw {
  const carrier = fixture.nameTables.goods[4] ?? 'network-good';
  return {
    version: 'utility-network-v1',
    terms: {
      version: 'utility-network-v1',
      carriers: [{ commodity: carrier, storable: false, lossRate: 0.1 }],
      assets: [
        {
          assetId: 'asset-network',
          areaId: 'area-town',
          carrier,
          capacity: 100,
          connectionPoints: 4,
          condition: 1,
        },
      ],
      connections: [
        {
          connectionId: 'conn-house-meter',
          accountId: 'r-chen-dashan',
          carrier,
          mode: 'metered',
          meterId: 'meter-house',
        },
        {
          connectionId: 'conn-house-flat',
          accountId: 'r-lin-xiu',
          carrier,
          mode: 'flat-rate',
          monthlyPrice: 40,
        },
        {
          connectionId: 'conn-enterprise-flat',
          accountId: 'r-zhou-mianxiang',
          carrier,
          mode: 'flat-rate',
          monthlyPrice: 40,
        },
      ],
      meters: [
        { meterId: 'meter-house', connectionId: 'conn-house-meter', lastReading: 0, lastReadAt: 0 },
      ],
      rationing: networkRationingFromPublic(publicRationingTerms(carrier)),
    },
    tariffs: networkTariffsFromPublic(publicTariffTerms(carrier)),
    depreciationPerDay: 0.01,
    maintenanceRestore: 400,
    periodDays: 10,
  };
}

function fieldLaw(): EnvironmentFieldLaw {
  return {
    version: 'environment-field-v1',
    readings: [
      {
        locationId: 'law',
        kind: 'pollution',
        reading: 0,
        ceiling: 10,
        decayPerDay: 0.3,
        at: 0,
      },
      {
        locationId: 'law',
        kind: 'waste-pile',
        reading: 0,
        ceiling: 12,
        decayPerDay: 0.4,
        at: 0,
      },
      {
        locationId: 'law',
        kind: 'noise',
        reading: 0,
        ceiling: 8,
        decayPerDay: 0.6,
        at: 0,
      },
    ],
    doseResponses: [
      { fieldKind: 'waste-pile', threshold: 1, maxEffect: 0.5, diffusion: 'none' },
      { fieldKind: 'pollution', threshold: 2, maxEffect: 0.4, diffusion: 'none' },
      { fieldKind: 'noise', threshold: 3, maxEffect: 0.3, diffusion: 'none' },
    ],
  };
}

function enabledOpening(fixture: W2aCountyFixture): WorldProjection {
  let projection = openingProjection(fixture);
  projection = enableUtilityNetwork(projection, networkLaw(fixture), {
    'conn-house-meter': 'household',
    'conn-house-flat': 'household',
    'conn-enterprise-flat': 'enterprise',
  } satisfies Record<string, NetworkCustomerKind>);
  projection = enableWasteStock(projection);
  projection = enableEnvironmentFields(projection, fieldLaw());
  return projection;
}

/** SHA-256 of the canonical JSON bytes. */
function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function runUtilityEnvironmentScenario(): UtilityEnvironmentScenario {
  const fixture = w2aCountyFixture();
  const opening = enabledOpening(fixture);
  const carrier = fixture.nameTables.goods[4] ?? 'network-good';
  const wasteCommodity = fixture.nameTables.goods[1] ?? 'waste-commodity';
  let live = opening;
  const events: WorldEvent[] = [];
  let sequence = 0;

  const commit = <T extends WorldEvent['type']>(
    type: T,
    payload: WorldEventPayloadByType[T],
    at: number,
  ): void => {
    sequence += 1;
    const event = createEventEnvelope({
      id: `${type}:${sequence}`,
      simulationId: SIMULATION_ID,
      type,
      occurredAt: at,
      sequence,
      payload,
    }) as WorldEvent;
    events.push(event);
    live = applyWorldEvent(live, event);
  };

  for (const connectionId of [
    'conn-house-meter',
    'conn-house-flat',
    'conn-enterprise-flat',
  ] as const)
    commit(
      'NetworkConnectionOpened',
      {
        connectionId,
        at: OPENING,
        change: 'connection-opened',
        carrier,
        mode: connectionId === 'conn-house-meter' ? ('metered' as const) : ('flat-rate' as const),
      },
      OPENING,
    );

  commit(
    'MeterReadingRecorded',
    {
      meterId: 'meter-house',
      connectionId: 'conn-house-meter',
      at: DAY,
      reading: 40,
      readById: 'r-lin-xiu',
      laborMs: HOUR,
    },
    DAY,
  );

  // 1. A normal period: local generation covers use plus loss, every customer is billed.
  const normal = planUtilityPeriodInWorld(live, {
    carrier,
    periodStart: 0,
    periodEnd: 10 * DAY,
    localProduction: 200,
    outsideLimit: 0,
    demands: [
      { connectionId: 'conn-house-meter', requested: 40, priorityKey: 'household' },
      { connectionId: 'conn-house-flat', requested: 20, priorityKey: 'household' },
      { connectionId: 'conn-enterprise-flat', requested: 30, priorityKey: 'enterprise' },
    ],
  });
  commit('NetworkPeriodSettled', normal.periodFact, 10 * DAY);
  for (const bill of normal.bills)
    commit(
      'NetworkUsageBilled',
      {
        connectionId: bill.connectionId,
        at: 10 * DAY,
        change: 'billed',
        carrier: bill.carrier,
        mode: bill.mode,
        quantity: bill.quantity,
        amount: bill.amount,
      },
      10 * DAY,
    );

  // 2. A peak period: local production plus the outside limit cannot cover demand. The published
  // proportional rule cuts every connection; the outside units are a boundary outflow.
  commit(
    'MeterReadingRecorded',
    {
      meterId: 'meter-house',
      connectionId: 'conn-house-meter',
      at: 20 * DAY,
      reading: 49,
      readById: 'r-lin-xiu',
      laborMs: HOUR,
    },
    20 * DAY,
  );
  const availabilityBefore = createNetworkAvailabilityPort(live).available(
    'conn-house-meter',
    10 * DAY,
  );
  const shortage = planUtilityPeriodInWorld(live, {
    carrier,
    periodStart: 10 * DAY,
    periodEnd: 20 * DAY,
    localProduction: 10,
    outsideLimit: 15,
    demands: [
      { connectionId: 'conn-house-meter', requested: 40, priorityKey: 'household' },
      { connectionId: 'conn-house-flat', requested: 20, priorityKey: 'household' },
      { connectionId: 'conn-enterprise-flat', requested: 30, priorityKey: 'enterprise' },
    ],
  });
  commit('NetworkPeriodSettled', shortage.periodFact, 20 * DAY);
  for (const ration of shortage.rationFacts)
    commit(
      'NetworkRationed',
      {
        connectionId: ration.connectionId,
        at: ration.at,
        change: 'rationed',
        carrier: ration.carrier,
        ruleId: ration.ruleId,
        quantity: ration.quantity,
      },
      20 * DAY,
    );
  if (shortage.outsideFact !== undefined)
    commit('NetworkOutsidePurchased', shortage.outsideFact, 20 * DAY);
  for (const bill of shortage.bills)
    commit(
      'NetworkUsageBilled',
      {
        connectionId: bill.connectionId,
        at: 20 * DAY,
        change: 'billed',
        carrier: bill.carrier,
        mode: bill.mode,
        quantity: bill.quantity,
        amount: bill.amount,
      },
      20 * DAY,
    );
  const availabilityAfter = createNetworkAvailabilityPort(live).available(
    'conn-house-meter',
    20 * DAY,
  );

  // 3. Waste: generated, partly collected and partly processed; the rest stays at the market.
  const market = fixture.waste.stops[0] ?? 'market';
  commit(
    'WasteGenerated',
    {
      locationId: market,
      at: 12 * DAY,
      change: 'generated',
      commodity: wasteCommodity,
      quantity: 12,
      source: 'consumption',
    },
    12 * DAY,
  );
  commit(
    'WasteCollected',
    {
      locationId: market,
      at: 13 * DAY,
      change: 'collected',
      commodity: wasteCommodity,
      quantity: 5,
    },
    13 * DAY,
  );
  commit(
    'WasteProcessed',
    {
      locationId: market,
      at: 14 * DAY,
      change: 'processed',
      commodity: wasteCommodity,
      quantity: 3,
    },
    14 * DAY,
  );

  // 4. Place-level fields: a committed byproduct source and the uncollected waste pile.
  const pollutionPlace = 'noodle-shop';
  commit(
    'EnvironmentFieldSourceRecorded',
    {
      locationId: pollutionPlace,
      at: 12 * DAY,
      kind: 'pollution',
      magnitude: 20,
      source: 'byproduct',
    },
    12 * DAY,
  );
  const pollutionFact = environmentFieldSettlementFact(live, {
    locationId: pollutionPlace,
    kind: 'pollution',
    at: 15 * DAY,
  });
  commit('EnvironmentFieldSettled', pollutionFact, 15 * DAY);
  const wastePileFact = environmentFieldSettlementFact(live, {
    locationId: market,
    kind: 'waste-pile',
    at: 15 * DAY,
  });
  commit('EnvironmentFieldSettled', wastePileFact, 15 * DAY);

  // 5. Exposure: the body stays at the market through an activity stage and takes the bounded dose.
  const healthBefore = live.agents['r-chen-dashan']!.physiology.health;
  const exposure = environmentExposureFact(live, {
    residentId: 'r-chen-dashan',
    locationId: market,
    kind: 'waste-pile',
    at: 16 * DAY,
    dwellMs: 8 * HOUR,
  });
  commit('EnvironmentExposureRecorded', exposure, 16 * DAY);
  const healthAfter = live.agents['r-chen-dashan']!.physiology.health;

  // Alternate settlement over the same span: one settlement versus two.
  const seeded = applyEnvironmentFieldFact(emptyEnvironmentFieldLedger(fieldLaw()), {
    type: 'EnvironmentFieldSourceRecorded',
    locationId: pollutionPlace,
    kind: 'pollution',
    at: 12 * DAY,
    magnitude: 20,
    source: 'byproduct',
  });
  const oneShot = planFieldSettlement({
    ledger: seeded,
    locationId: pollutionPlace,
    kind: 'pollution',
    at: 18 * DAY,
  });
  const mid = planFieldSettlement({
    ledger: seeded,
    locationId: pollutionPlace,
    kind: 'pollution',
    at: 15 * DAY,
  });
  const midLedger = applyEnvironmentFieldFact(seeded, {
    type: 'EnvironmentFieldSettled',
    locationId: pollutionPlace,
    kind: 'pollution',
    at: 15 * DAY,
    reading: mid,
  });
  const segmented = planFieldSettlement({
    ledger: midLedger,
    locationId: pollutionPlace,
    kind: 'pollution',
    at: 18 * DAY,
  });

  const wasteLedger = live.premises!.wasteStock!;
  const wasteFlow = wasteFlowOf(wasteLedger, market, wasteCommodity);
  const pileAfter =
    wastePileSources(live).find((source) => source.locationId === market)?.magnitude ?? 0;

  const replayed = replayEvents(opening, events, applyWorldEvent);
  const billedTotal =
    normal.bills.reduce((sum, bill) => sum + bill.amount, 0) +
    shortage.bills.reduce((sum, bill) => sum + bill.amount, 0);
  const outsideCost = shortage.plan.outsideCost;

  return {
    version: UTILITY_ENVIRONMENT_SCENARIO_VERSION,
    evidence: 'scripted-fixture',
    fixture,
    opening,
    live,
    replayed,
    events,
    liveDigest: digest(live),
    replayDigest: digest(replayed),
    bytesEqual: JSON.stringify(live) === JSON.stringify(replayed),
    normalPeriod: {
      used: normal.plan.used,
      loss: normal.plan.loss,
      produced: normal.plan.produced,
      purchased: normal.plan.purchased,
      bills: normal.bills.map((bill) => ({ connectionId: bill.connectionId, amount: bill.amount })),
    },
    shortagePeriod: {
      mode: shortage.plan.mode,
      ...(shortage.plan.ruleId === undefined ? {} : { ruleId: shortage.plan.ruleId }),
      produced: shortage.plan.produced,
      purchased: shortage.plan.purchased,
      used: shortage.plan.used,
      loss: shortage.plan.loss,
      outsideCost,
      allocations: shortage.plan.allocations.map((allocation) => ({
        connectionId: allocation.connectionId,
        allocated: allocation.allocated,
      })),
      meteredAvailabilityAfter: availabilityAfter,
      meteredAvailabilityBefore: availabilityBefore,
      dependentProcessConstrained: availabilityAfter < availabilityBefore,
    },
    waste: {
      generated: wasteFlow.generated,
      collected: wasteFlow.collected,
      processed: wasteFlow.processed,
      closing: wasteFlow.closing,
      conservationOk:
        wasteFlow.opening + wasteFlow.generated ===
        wasteFlow.closing + wasteFlow.collected + wasteFlow.processed,
      pileAfter,
    },
    fields: {
      wastePileReading: environmentReadingAt(live, market, 'waste-pile', 15 * DAY),
      wastePileCeiling: 12,
      pollutionReading: environmentReadingAt(live, pollutionPlace, 'pollution', 15 * DAY),
      pollutionCeiling: 10,
      neighbourReading: environmentReadingAt(live, 'tea-house', 'pollution', 15 * DAY),
      oneShotReading: oneShot,
      segmentedReading: segmented,
      segmentedEquivalent: Math.abs(oneShot - segmented) <= 1e-9,
    },
    exposure: {
      residentId: 'r-chen-dashan',
      reading: exposure.reading,
      dwellMs: exposure.dwellMs,
      effect: exposure.effect,
      healthDelta: exposure.healthDelta,
      sleepQualityDelta: exposure.sleepQualityDelta,
      healthBefore,
      healthAfter,
    },
    money: {
      openingSupply: opening.moneySupply,
      closingSupply: live.moneySupply,
      outsideCost,
      boundaryOutflow: opening.moneySupply - live.moneySupply,
      treasury: live.treasury ?? 0,
      billedTotal,
    },
  };
}

function wasteFlowOf(ledger: WasteStockLedger, locationId: string, commodity: string) {
  const totals = ledger.totals[locationId]?.[commodity];
  return settleWastePeriod({
    locationId,
    commodity,
    opening: 0,
    generated: totals?.generated ?? 0,
    collected: totals?.collected ?? 0,
    processed: totals?.processed ?? 0,
  });
}
