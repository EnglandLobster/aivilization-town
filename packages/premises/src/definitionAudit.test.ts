import { describe, expect, test } from 'vitest';
import type { CommodityConfig, GoodsCatalog, ProductionRecipe } from '@aivilization/economy';
import {
  auditPremisesTerms,
  premisesMaintenanceCostPerSecond,
  type PremisesAuditInput,
} from './definitionAudit';
import type { PremisesTerms } from './townTerms';

function good(name: string, extra: Partial<CommodityConfig> = {}): CommodityConfig {
  return {
    name,
    tier: 'Primary',
    minResidentialTier: 1,
    role: 'test',
    source: 'test',
    ...extra,
  };
}

function recipe(output: string, inputs: Record<string, number>): ProductionRecipe {
  return {
    output,
    inputs,
    energyCost: 0,
    satietyCost: 0,
    timeCostSeconds: 1,
    rewardProbabilityPercent: 0,
    source: 'test',
  };
}

function premises(overrides: Partial<PremisesTerms['policy']> = {}): PremisesTerms {
  return {
    policy: {
      maxSites: 1000,
      maxProjects: 5000,
      maxProjectsPerController: 100,
      maxFloorArea: 2000,
      maxWorkers: 30,
      maxReservations: 20,
      maxShiftMs: 8 * 3_600_000,
      settlementIntervalMs: 60_000,
      areaPerOccupant: 4,
      maxStoragePerArea: 100,
      baseMaterialsPerArea: { Wood: 1 },
      fixtureMaterials: {
        workstations: { 'Iron Ingot': 1 },
        careStations: { 'Iron Ingot': 1, 'Copper Ingot': 1 },
        teachingStations: { Book: 1 },
        storageUnits: { Wood: 0.01 },
      },
      workMsPerArea: 60_000,
      fixtureWorkMs: {
        workstations: 60_000,
        careStations: 120_000,
        teachingStations: 60_000,
        storageUnits: 100,
      },
      energyPerWorkHour: 10,
      satietyPerWorkHour: 5,
      maintenanceFraction: 0.25,
      refitFraction: 0.1,
      demolitionWorkFraction: 0.5,
      salvageFraction: 0.5,
      wearIntervalMs: 86_400_000,
      wearPerInterval: 1,
      ...overrides,
    },
    sites: { placeKinds: ['production'], usableFloorArea: 400, accessTravelMs: 60_000 },
    facilities: [
      { placeKind: 'production', careStations: 0, teachingStations: 0, workstations: 15 },
    ],
  };
}

function goods(marketed: Record<string, boolean> = {}): GoodsCatalog {
  const names = ['Wood', 'Iron Ingot', 'Copper Ingot', 'Book'];
  return {
    goods: names.map((name) => good(name, { marketed: marketed[name] ?? true })),
    recipes: [
      recipe('Wood', {}),
      recipe('Iron Ingot', { Wood: 1 }),
      recipe('Copper Ingot', { Wood: 1 }),
      recipe('Book', { Wood: 1 }),
    ],
  };
}

function audit(goodsCatalog: GoodsCatalog, terms: PremisesTerms): PremisesAuditInput {
  return { goods: goodsCatalog, premises: terms };
}

describe('auditPremisesTerms', () => {
  test('accepts construction materials reached by local recipes', () => {
    expect(auditPremisesTerms(audit(goods(), premises()))).toEqual([]);
  });

  test('reports a construction material the catalog does not know', () => {
    const terms = premises({ baseMaterialsPerArea: { Stone: 1 } });
    const finding = auditPremisesTerms(audit(goods(), terms)).find(
      (entry) => entry.rule === 'premises.material-unknown',
    )!;
    expect(finding.severity).toBe('error');
    expect(finding.witness).toContain('Stone');
  });

  test('reports a construction material with no source', () => {
    const catalog: GoodsCatalog = {
      goods: [
        good('Wood'),
        good('Iron Ingot'),
        good('Copper Ingot'),
        good('Book'),
        good('RareBook', { marketed: false }),
      ],
      recipes: [
        recipe('Wood', {}),
        recipe('Iron Ingot', { Wood: 1 }),
        recipe('Copper Ingot', { Wood: 1 }),
        recipe('Book', { Wood: 1 }),
      ],
    };
    const terms = premises({
      fixtureMaterials: {
        workstations: {},
        careStations: {},
        teachingStations: { RareBook: 1 },
        storageUnits: {},
      },
    });
    const finding = auditPremisesTerms(audit(catalog, terms)).find(
      (entry) => entry.rule === 'premises.material-unsourced',
    )!;
    expect(finding.severity).toBe('error');
    expect(finding.path).toBe('premises.policy.fixtureMaterials.teachingStations[RareBook]');
  });

  test('reports an empty fixture kind as information', () => {
    const terms = premises({
      fixtureMaterials: {
        workstations: { 'Iron Ingot': 1 },
        careStations: {},
        teachingStations: { Book: 1 },
        storageUnits: { Wood: 0.01 },
      },
    });
    const finding = auditPremisesTerms(audit(goods(), terms)).find(
      (entry) => entry.rule === 'premises.fixture-materials-empty',
    )!;
    expect(finding.severity).toBe('info');
    expect(finding.path).toBe('premises.policy.fixtureMaterials.careStations');
  });
});

describe('premisesMaintenanceCostPerSecond', () => {
  test('prices workstation materials at the ask and build labour at the reference wage', () => {
    const input = {
      premises: premises(),
      importPrice: (name: string) => (name === 'Iron Ingot' ? 12.5 : undefined),
      referenceWagePerHour: 3600,
    };
    const cost = premisesMaintenanceCostPerSecond(input);
    // (12.5 material + 60 s × 1/s labour) × 0.25 maintenance / 86400 s wear.
    expect(cost).toBeCloseTo(((12.5 + 60) * 0.25) / 86_400, 12);
  });

  test('costs only materials when the effective terms name no reference wage', () => {
    const cost = premisesMaintenanceCostPerSecond({
      premises: premises(),
      importPrice: (name: string) => (name === 'Iron Ingot' ? 12.5 : undefined),
      referenceWagePerHour: null,
    });
    expect(cost).toBeCloseTo((12.5 * 0.25) / 86_400, 12);
  });
});
