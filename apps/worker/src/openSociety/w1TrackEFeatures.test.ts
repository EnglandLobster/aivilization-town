import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { TownDefinition } from '@aivilization/world';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { assembleCapabilityCatalog, W1_CATALOG_FRAGMENTS } from './w1CatalogFragments';
import { W1_FEATURE_KEYS, assertW1FeatureRegistry, w1Feature } from './w1FeatureRegistry';
import {
  LAND_TENURE_V1_KEY,
  LAND_TENURE_V1_REGISTRATION,
  assertLandTenureV1Terms,
  landTenureV1Active,
  landTenureV1CatalogFragment,
  landTenureV1Terms,
} from './landTenureV1';
import {
  SECTOR_TAX_V1_KEY,
  SECTOR_TAX_V1_REGISTRATION,
  assertSectorTaxV1Terms,
  sectorTaxV1Active,
  sectorTaxV1CatalogFragment,
  sectorTaxV1Terms,
} from './sectorTaxV1';

const land = {
  version: 'land-tenure-v1',
  parcels: [
    {
      version: 'land-tenure-v1',
      parcelId: 'p1',
      owner: 'public',
      areaSqm: 10,
      use: 'shop',
    },
  ],
  leases: [
    {
      version: 'land-tenure-v1',
      leaseId: 'l1',
      parcelId: 'p1',
      lessorId: 'public',
      lesseeId: 'r1',
      use: 'shop',
      from: 0,
      to: 100,
      rentPerPeriod: 1,
      due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 1, graceMs: 0 },
      transferable: true,
      subleaseAllowed: true,
    },
  ],
} as const;
const definition = { w1: { land } } as unknown as TownDefinition;

describe('land-tenure-v1 feature module', () => {
  test('names its registry row and stays off unless it and its dependency are enabled', () => {
    expect(LAND_TENURE_V1_KEY).toBe('land-tenure-v1');
    expect(LAND_TENURE_V1_REGISTRATION).toEqual(w1Feature('land-tenure-v1'));
    expect(landTenureV1Active([])).toBe(false);
    expect(landTenureV1Active(['land-tenure-v1'])).toBe(false);
    expect(landTenureV1Active(['land-tenure-v1', 'premises-capacity-v2'])).toBe(true);
    expect(landTenureV1CatalogFragment()).toEqual({
      feature: 'land-tenure-v1',
      tools: [],
      skillPages: [],
    });
  });

  test('reads the definition land clauses and rejects a second root lease on one parcel', () => {
    expect(landTenureV1Terms(definition)).toBe(land);
    expect(() => assertLandTenureV1Terms(land)).not.toThrow();
    expect(() =>
      assertLandTenureV1Terms({
        ...land,
        leases: [land.leases[0], { ...land.leases[0], leaseId: 'l2' }],
      }),
    ).toThrow('parcel-already-granted');
    expect(() =>
      assertLandTenureV1Terms({
        ...land,
        parcels: [land.parcels[0], land.parcels[0]],
      }),
    ).toThrow('duplicate-land-parcel');
    expect(() => assertLandTenureV1Terms({ ...land, version: 'v0' as never })).toThrow(
      'invalid-land-tenure-v1-terms:version',
    );
  });
});

describe('sector-tax-v1 feature module', () => {
  const schedule = {
    version: 'sector-tax-v1',
    currency: 'CNY',
    items: [{ industryTag: 'milling', rateBps: 300, threshold: 0 }],
  } as const;

  test('names its registry row, stays off by default and refuses a negative rate', () => {
    expect(SECTOR_TAX_V1_KEY).toBe('sector-tax-v1');
    expect(SECTOR_TAX_V1_REGISTRATION).toEqual(w1Feature('sector-tax-v1'));
    expect(sectorTaxV1Active([])).toBe(false);
    expect(sectorTaxV1Active(['sector-tax-v1'])).toBe(false);
    expect(sectorTaxV1Active(['sector-tax-v1', 'skill-tiers-v1'])).toBe(true);
    expect(sectorTaxV1CatalogFragment()).toEqual({
      feature: 'sector-tax-v1',
      tools: [],
      skillPages: [],
    });
    const definition = { w1: { sectorTax: schedule } } as unknown as TownDefinition;
    expect(sectorTaxV1Terms(definition)).toBe(schedule);
    expect(() => assertSectorTaxV1Terms(schedule)).not.toThrow();
    expect(() =>
      assertSectorTaxV1Terms({
        ...schedule,
        items: [{ industryTag: 'milling', rateBps: -1, threshold: 0 }],
      }),
    ).toThrow('invalid-sector-tax:negative-rate');
  });
});

describe('default-off zero drift and removal drill', () => {
  test('with every W1 switch off the catalog is the baseline, and fragments are still empty', () => {
    expect(() => assertW1FeatureRegistry()).not.toThrow();
    expect(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, [])).toBe(OPEN_SOCIETY_TOOLS);
    expect(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, [...W1_FEATURE_KEYS])).toBe(
      OPEN_SOCIETY_TOOLS,
    );
    for (const fragment of W1_CATALOG_FRAGMENTS) {
      expect(fragment.tools).toEqual([]);
      expect(fragment.skillPages).toEqual([]);
    }
    for (const key of ['land-tenure-v1', 'sector-tax-v1'] as const)
      expect(w1Feature(key).enabledByDefault).toBe(false);
  });

  test('removing either feature module leaves the registry and catalog compiled', () => {
    const registry = readFileSync(join(__dirname, 'w1FeatureRegistry.ts'), 'utf8');
    const fragments = readFileSync(join(__dirname, 'w1CatalogFragments.ts'), 'utf8');
    const catalog = readFileSync(join(__dirname, 'catalog.ts'), 'utf8');
    for (const source of [registry, fragments, catalog]) {
      expect(source).not.toContain('./landTenureV1');
      expect(source).not.toContain('./sectorTaxV1');
    }
  });
});
