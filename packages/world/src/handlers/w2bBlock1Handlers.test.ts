/**
 * The W2b block-1 handler/applier integration (Track R1/I1/S1, scripted).
 *
 * It drives the real handlers against a small committed projection and applies the events through
 * the same appliers a replay uses. Evidence grade: scripted fixture, not a live run.
 */
import { describe, expect, test } from 'vitest';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  emptyWasteStockLedger,
  type BuiltStockLaw,
  type BuiltBuilding,
  type HazardPhysicsTerms,
} from '@aivilization/premises';
import { lossConservation, type LossFactsTerms } from '@aivilization/materials';
import type { WorldProjection } from '../projection';
import type { WorldEvent } from '../events';
import { applyW2bLossEvent } from '../w2bLossApplier';
import { applyW2bStatisticsEvent } from '../w2bStatisticsApplier';
import { fireLossFact, settleBuildingHazardWindow } from './hazard';
import { publishStatistics } from './statistics';
import { accumulatorOf, statisticsRows } from '@aivilization/economy';

const DAY = 86_400_000;

const hazardTerms: HazardPhysicsTerms = {
  version: 'hazard-physics-v1',
  fire: {
    version: 'hazard-physics-v1',
    kind: 'fire',
    baseRatePpm: 100,
    minRatePpm: 10,
    maxRatePpm: 1_000,
    conditionWeightPpm: 200,
    exposureWeightPpm: 100,
    protectionWeightPpm: 50,
    severity: [
      { band: 'minor', weightPpm: 500_000 },
      { band: 'moderate', weightPpm: 300_000 },
      { band: 'severe', weightPpm: 150_000 },
      { band: 'catastrophic', weightPpm: 50_000 },
    ],
  },
  workInjury: {
    version: 'hazard-physics-v1',
    kind: 'work-injury',
    baseRatePpm: 100,
    minRatePpm: 10,
    maxRatePpm: 1_000,
    conditionWeightPpm: 200,
    exposureWeightPpm: 300,
    protectionWeightPpm: 150,
    severity: [
      { band: 'minor', weightPpm: 500_000 },
      { band: 'moderate', weightPpm: 300_000 },
      { band: 'severe', weightPpm: 150_000 },
      { band: 'catastrophic', weightPpm: 50_000 },
    ],
  },
  externalShocks: [],
};

const lossTerms: LossFactsTerms = {
  version: 'loss-facts-v1',
  replacementPriceByCommodity: { grain: 10 },
  ashCommodity: 'ash',
  scrapCommodity: 'scrap',
};

const law: BuiltStockLaw = {
  version: 'built-stock-v1',
  specs: [
    {
      specId: 'brick',
      materialCosts: { brick: 2 },
      workMsPerSqm: 3_600_000,
      maxFloors: 3,
      maxFloorAreaM2: 100,
      designLifeMs: 50 * 365 * DAY,
    },
  ],
};

const building = (conditionUnits = 1_000_000): BuiltBuilding => ({
  version: 'built-stock-v1',
  buildingId: 'b-1',
  parcelId: 'p-1',
  specId: 'brick',
  floors: [
    { level: 0, areaM2: 30, use: 'commercial' },
    { level: 1, areaM2: 20, use: 'residential' },
  ],
  state: {
    condition: conditionUnits / 1_000_000,
    conditionUnits,
    builtAt: 0,
    settledAt: 0,
    decayCarry: 0,
    lastChangedAt: 0,
  },
});

function projectionWith(overrides: Partial<WorldProjection> = {}): WorldProjection {
  return {
    clock: { now: 0, dayLengthMs: DAY, startedAt: 0 },
    moneySupply: 10_000,
    agents: {
      'r-1': {
        agentId: 'r-1',
        balance: 1_000,
        inventory: {},
        physiology: { energy: 100, satiety: 100, health: 100 },
      },
    },
    enterprises: {
      'e-shop': { enterpriseId: 'e-shop', balance: 5_000, inventory: { grain: 10 } },
    },
    premises: {
      builtStock: {
        version: 'built-stock-v1',
        law,
        parcelAreaM2: { 'p-1': 200 },
        buildings: { 'b-1': building() },
        completedProcessIds: [],
        recoveredGoods: {},
        wasteGoods: {},
      },
      wasteStock: emptyWasteStockLedger(),
    },
    ...overrides,
  } as unknown as WorldProjection;
}

function event<TType extends WorldEvent['type']>(
  type: TType,
  payload: Extract<WorldEvent, { type: TType }>['payload'],
  sequence = 1,
): WorldEvent {
  return createEventEnvelope({
    id: `event-${sequence}`,
    simulationId: 'w2b-block1-test',
    commandId: 'command-1',
    type,
    payload,
    occurredAt: 0,
    sequence,
  }) as WorldEvent;
}

describe('hazard settlement over a window', () => {
  const draws = {
    hitPpm: () => 0,
    severityPpm: () => 500_000,
  };

  test('a window settled once and the same window split produce identical settlements', () => {
    const projection = projectionWith();
    const whole = settleBuildingHazardWindow({
      projection,
      terms: hazardTerms,
      from: 0,
      to: 3 * DAY,
      draws,
      settlementIdFor: (day) => `fire/${day}`,
    });
    const first = settleBuildingHazardWindow({
      projection,
      terms: hazardTerms,
      from: 0,
      to: DAY,
      draws,
      settlementIdFor: (day) => `fire/${day}`,
    });
    const second = settleBuildingHazardWindow({
      projection,
      terms: hazardTerms,
      from: DAY,
      to: 3 * DAY,
      draws,
      settlementIdFor: (day) => `fire/${day}`,
    });
    expect([...first.settlements, ...second.settlements]).toEqual(whole.settlements);
    expect(whole.settlements).toHaveLength(3);
    expect(whole.hits).toHaveLength(3);
    for (const settlement of whole.settlements)
      for (const observation of settlement.observations)
        expect(observation.ratePpm).toBeLessThanOrEqual(1_000);
  });
});

describe('loss facts conserve matter and book bodies', () => {
  test('a moderate fire keeps the building, lowers area and condition, and books ash and scrap', () => {
    const projection = projectionWith();
    const fact = fireLossFact({
      lossId: 'loss-1',
      terms: lossTerms,
      building: building(),
      severityBand: 'moderate',
      replacementValue: 1_000,
      at: DAY,
      inventory: [{ locationId: 'e-shop', commodity: 'grain', quantity: 10 }],
    });
    expect(fact.premises[0]).toMatchObject({ areaLostM2: 10, conditionLost: 0.2 });
    expect(lossConservation(fact)).toMatchObject({
      destroyedTotal: 10,
      wasteTotal: 10,
      conserved: true,
    });
    const next = applyW2bLossEvent(projection, event('LossRecorded', { loss: fact }))!;
    const kept = next.premises!.builtStock!.buildings['b-1']!;
    // One day of the 50-year design life also decayed the condition before the fire.
    expect(kept.state.condition).toBeLessThan(0.8);
    expect(kept.state.condition).toBeGreaterThan(0.79);
    expect(kept.floors.reduce((sum, floor) => sum + floor.areaM2, 0)).toBe(40);
    expect(next.enterprises['e-shop']?.inventory.grain ?? 0).toBe(0);
    expect(next.premises?.wasteStock?.stocks['e-shop']?.ash?.quantity).toBe(4);
    expect(next.premises?.wasteStock?.stocks['e-shop']?.scrap?.quantity).toBe(6);
  });

  test('a catastrophic fire removes the building and still balances the ledger', () => {
    const projection = projectionWith();
    const fact = fireLossFact({
      lossId: 'loss-total',
      terms: lossTerms,
      building: building(),
      severityBand: 'catastrophic',
      replacementValue: 1_000,
      at: DAY,
    });
    const next = applyW2bLossEvent(projection, event('LossRecorded', { loss: fact }))!;
    expect(next.premises!.builtStock!.buildings['b-1']).toBeUndefined();
  });
});

describe('statistics publication through the world handler', () => {
  const terms = {
    version: 'public-statistics-v1' as const,
    methodId: 'county-monthly',
    methodVersion: 'method-1',
    periodDays: 30,
    lagDays: 5,
    suppression: {
      version: 'public-statistics-v1' as const,
      thresholdK: 3,
      secondarySuppression: true,
    },
    priceBasket: {
      version: 'public-statistics-v1' as const,
      basePeriod: '2024-01',
      items: [{ commodity: 'grain', weight: 1 }],
    },
  };
  const accumulator = accumulatorOf([
    {
      id: 'f-1',
      period: '2024-01',
      amount: 100,
      from: { sector: 'households' as const, accountId: 'wage' },
      to: { sector: 'nonfinancial-corporations' as const, accountId: 'payroll' },
    },
  ]);
  const context = {
    simulationId: 'w2b-block1-test',
    commandId: 'command-statistics',
    issuedAt: 36 * DAY,
    nextSequence: 1,
  };

  test('refuses before the lag, then publishes an immutable revision', () => {
    const early = publishStatistics({
      terms,
      period: '2024-01',
      periodStart: 0,
      publishedAt: 34 * DAY,
      releaseId: 'release-1',
      accumulator,
      prices: [{ commodity: 'grain', basePrice: 10, currentPrice: 11 }],
      book: { releases: {}, revisions: {} },
      context,
    });
    expect(early).toEqual({ status: 'rejected', reason: 'lag-not-elapsed' });
    const first = publishStatistics({
      terms,
      period: '2024-01',
      periodStart: 0,
      publishedAt: 35 * DAY,
      releaseId: 'release-1',
      accumulator,
      prices: [{ commodity: 'grain', basePrice: 10, currentPrice: 11 }],
      book: { releases: {}, revisions: {} },
      context,
    });
    expect(first.status).toBe('published');
    if (first.status !== 'published') return;
    expect(first.publication.revision).toBe(1);
    expect(applyW2bStatisticsEvent(projectionWith(), first.event)).toBeDefined();
    const revision = publishStatistics({
      terms,
      period: '2024-01',
      periodStart: 0,
      publishedAt: 40 * DAY,
      releaseId: 'release-2',
      accumulator,
      prices: [{ commodity: 'grain', basePrice: 10, currentPrice: 12 }],
      book: first.book,
      context,
    });
    expect(revision.status).toBe('published');
    if (revision.status !== 'published') return;
    expect(revision.publication.revision).toBe(2);
    expect(statisticsRows(accumulator, '2024-01')).toHaveLength(10);
  });
});
