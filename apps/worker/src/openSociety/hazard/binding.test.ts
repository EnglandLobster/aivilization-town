import { describe, expect, test } from 'vitest';
import {
  emptyWasteStockLedger,
  type BuiltBuilding,
  type BuiltStockLaw,
} from '@aivilization/premises';
import type { LossFactsTerms } from '@aivilization/materials';
import type { WorldProjection } from '@aivilization/world';
import { createHazardRatePort, createLossEntryPort, dominantSeverityBand } from './binding';

const DAY = 86_400_000;
const law: BuiltStockLaw = {
  version: 'built-stock-v1',
  specs: [
    {
      specId: 'brick',
      materialCosts: { brick: 1 },
      maxFloors: 2,
      maxFloorAreaM2: 100,
      designLifeMs: 50 * 365 * DAY,
    },
  ],
};
const building: BuiltBuilding = {
  version: 'built-stock-v1',
  buildingId: 'b-1',
  parcelId: 'p-1',
  specId: 'brick',
  floors: [{ level: 0, areaM2: 50, use: 'commercial' }],
  state: {
    condition: 1,
    conditionUnits: 1_000_000,
    builtAt: 0,
    settledAt: 0,
    decayCarry: 0,
  },
};
const terms = {
  version: 'hazard-physics-v1' as const,
  fire: {
    version: 'hazard-physics-v1' as const,
    kind: 'fire' as const,
    baseRatePpm: 100,
    minRatePpm: 10,
    maxRatePpm: 400,
    conditionWeightPpm: 200,
    exposureWeightPpm: 100,
    protectionWeightPpm: 50,
    severity: [{ band: 'moderate' as const, weightPpm: 1_000_000 }],
  },
  workInjury: {
    version: 'hazard-physics-v1' as const,
    kind: 'work-injury' as const,
    baseRatePpm: 100,
    minRatePpm: 10,
    maxRatePpm: 400,
    conditionWeightPpm: 200,
    exposureWeightPpm: 100,
    protectionWeightPpm: 50,
    severity: [{ band: 'minor' as const, weightPpm: 1_000_000 }],
  },
  externalShocks: [],
};
const lossTerms: LossFactsTerms = {
  version: 'loss-facts-v1',
  replacementPriceByCommodity: {},
  ashCommodity: 'ash',
  scrapCommodity: 'scrap',
};

const projection = {
  premises: {
    builtStock: {
      version: 'built-stock-v1',
      law,
      parcelAreaM2: { 'p-1': 100 },
      buildings: { 'b-1': building },
      completedProcessIds: [],
      recoveredGoods: {},
      wasteGoods: {},
    },
    wasteStock: emptyWasteStockLedger(),
  },
} as unknown as WorldProjection;

describe('real hazard and loss port bindings', () => {
  test('the hazard port answers from the law and the caller’s tier table', () => {
    const port = createHazardRatePort({
      terms,
      skillFactorByTier: { general: 0.5 },
      overtimeFullMs: 4 * 3_600_000,
    });
    const good = port.rateFor({
      entityId: 'b-1',
      kind: 'fire',
      condition: 1,
      density: 0,
      protection: 1,
      equipment: 1,
      skillTier: 'general',
      overtimeMs: 0,
    });
    const bad = port.rateFor({
      entityId: 'b-1',
      kind: 'fire',
      condition: 0,
      density: 1,
      protection: 0,
      equipment: 1,
      skillTier: 'general',
      overtimeMs: 0,
    });
    expect(bad.ratePpm).toBeGreaterThan(good.ratePpm);
    expect(good.severityBand).toBe('moderate');
    expect(dominantSeverityBand(terms, 'work-injury')).toBe('minor');
  });

  test('the loss port books one total-loss fact for a committed building', () => {
    const port = createLossEntryPort({
      terms: lossTerms,
      projection,
      replacementValueBySubject: { 'b-1': 1_000 },
    });
    const fact = port.entriesFor({
      cause: 'fire',
      subjectId: 'b-1',
      replacementValue: 1_000,
      at: 1,
    });
    expect(fact?.premises[0]).toMatchObject({ areaLostM2: 50, conditionLost: 1 });
    expect(fact?.replacementValue).toBe(1_000);
    expect(
      port.entriesFor({ cause: 'fire', subjectId: 'missing', replacementValue: 1, at: 1 }),
    ).toBeUndefined();
  });
});
