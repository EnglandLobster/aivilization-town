/**
 * The committed example definition (`apps/residents/examples/toy-noodle-town.json`) and the
 * JSON round-trip that lets operators start a definition from v0 (`definition show v0`).
 *
 * The example is written from `toyNoodleTown()` below, which starts from v0 so that parts later
 * steps add to v0 reach the example unchanged. When v0 gains or changes a part, regenerate it:
 *
 *   WRITE_TOWN_DEFINITION_EXAMPLE=1 pnpm --filter @aivilization/residents exec vitest run src/exampleTownDefinition.test.ts
 *
 * Mechanism evidence only: the example is a toy, not a calibrated town.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertTownDefinition,
  createTownManifest,
  TOWN_DEFINITION_V0,
  townDefinitionDigest,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/worker';
import { describe, expect, test } from 'vitest';
import {
  formatTownDefinition,
  readTownDefinitionFile,
  readTownDirectoryAuditInput,
  readTownDirectoryDefinition,
} from './townDefinitionFile';

const EXAMPLE = fileURLToPath(new URL('../examples/toy-noodle-town.json', import.meta.url));

/** A small town that shares no goods, jobs or places with v0: every difference below is data. */
function toyNoodleTown(): TownDefinition {
  const v0 = TOWN_DEFINITION_V0;
  const source = 'toy noodle town (example data)';
  return {
    ...v0,
    id: 'example-toy-noodle-town-v1',
    economy: {
      ...v0.economy,
      goods: {
        goods: [
          {
            name: 'Wheat',
            unit: '斤',
            tier: 'Primary',
            minResidentialTier: null,
            role: 'grain',
            priceCategory: 'food',
            source,
          },
          {
            name: '面粉',
            unit: 'kg',
            tier: 'SecondaryRefiningMaterial',
            minResidentialTier: null,
            role: 'flour',
            source,
          },
          {
            name: 'Noodles',
            unit: '碗',
            tier: 'SecondaryProcessedFood',
            minResidentialTier: null,
            role: 'meal',
            priceCategory: 'food',
            satiety: 40,
            source,
          },
        ],
        recipes: [
          {
            output: 'Wheat',
            inputs: {},
            energyCost: 2,
            satietyCost: 2,
            timeCostSeconds: 2,
            rewardProbabilityPercent: 0,
            source,
          },
          {
            output: '面粉',
            inputs: { Wheat: 2 },
            energyCost: 3,
            satietyCost: 3,
            timeCostSeconds: 3,
            rewardProbabilityPercent: 0,
            source,
          },
          {
            output: 'Noodles',
            inputs: { 面粉: 1 },
            energyCost: 2,
            satietyCost: 1,
            timeCostSeconds: 5,
            rewardProbabilityPercent: 0,
            source,
          },
        ],
      },
    },
    society: {
      ...v0.society,
      // Two occupations and no job ladder.
      occupations: {
        occupations: [
          {
            name: 'Cook',
            jobTier: 1,
            minResidentialTier: 1,
            educationFloor: 0,
            eligibilityShare: 1,
            baseWage: 14,
            wageRegime: 'static',
            source,
          },
          {
            name: 'Farmer',
            jobTier: 1,
            minResidentialTier: 1,
            educationFloor: 0,
            eligibilityShare: 1,
            baseWage: 11,
            wageRegime: 'static',
            source,
          },
        ],
      },
      physiology: {
        ...v0.society.physiology,
        maximum: { energy: 100, satiety: 100, health: 100 },
        residentialCaps: [
          { residentialTier: 1, maxEnergy: 100, maxSatiety: 100, maxHealth: 100, source },
        ],
      },
      survival: {
        ...v0.society.survival,
        residentialUpkeep: {
          ...v0.society.survival.residentialUpkeep,
          costs: [{ residentialTier: 1, currencyCostPerHour: 0, source }],
        },
        physiologicalSafetyNet: {
          ...v0.society.survival.physiologicalSafetyNet,
          essentialInventoryTargets: { Noodles: 1 },
        },
      },
      jobApplication: {
        ...v0.society.jobApplication,
        applicationQuota: {
          ...v0.society.jobApplication.applicationQuota,
          quotaByResidentialTier: [1],
        },
      },
      housing: {
        ...v0.society.housing,
        upgrade: { maxResidentialTier: 1, currencyCostPerTargetTier: 0 },
      },
    },
    spatial: {
      layout: 'explicit-areas',
      version: 'town-explicit-areas-v1',
      areas: [
        { areaId: 'town', name: '面条镇', kind: 'town', parentAreaId: null },
        {
          areaId: 'east',
          name: '东街',
          kind: 'street',
          parentAreaId: 'town',
          gatewayLocationId: 'east-square',
        },
        {
          areaId: 'west',
          name: '西村',
          kind: 'village',
          parentAreaId: 'town',
          gatewayLocationId: 'west-market',
        },
      ],
      placeTypes: {
        住宅: { role: 'residence', activityAffinities: ['sleep', 'socialize'] },
        面馆: { role: 'food', activityAffinities: ['eat', 'socialize', 'trade'] },
        小学: { role: 'education', activityAffinities: ['study', 'socialize'] },
        街口: { role: 'social', activityAffinities: ['socialize', 'trade'] },
        农田: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
        卫生室: { role: 'healthcare', activityAffinities: ['health', 'socialize'] },
        菜市: { role: 'market', activityAffinities: ['trade', 'socialize'] },
      },
      places: [
        { locationId: 'east-home', name: '东街楼', type: '住宅', areaId: 'east', capacity: 4 },
        {
          locationId: 'east-noodles',
          name: '老王面馆',
          type: '面馆',
          areaId: 'east',
          capacity: 12,
        },
        { locationId: 'east-school', name: '东街小学', type: '小学', areaId: 'east', capacity: 10 },
        { locationId: 'east-square', name: '东街口', type: '街口', areaId: 'east', capacity: 20 },
        { locationId: 'west-home', name: '西村院子', type: '住宅', areaId: 'west', capacity: 4 },
        { locationId: 'west-field', name: '西田', type: '农田', areaId: 'west', capacity: 10 },
        { locationId: 'west-clinic', name: '卫生室', type: '卫生室', areaId: 'west', capacity: 4 },
        { locationId: 'west-market', name: '菜市', type: '菜市', areaId: 'west', capacity: 20 },
      ],
      links: [
        { from: 'east-home', to: 'east-square', travelDurationSeconds: 120 },
        { from: 'east-noodles', to: 'east-square', travelDurationSeconds: 60 },
        { from: 'east-school', to: 'east-square', travelDurationSeconds: 180 },
        { from: 'west-home', to: 'west-market', travelDurationSeconds: 120 },
        { from: 'west-field', to: 'west-market', travelDurationSeconds: 300 },
        { from: 'west-clinic', to: 'west-market', travelDurationSeconds: 120 },
        { from: 'east-square', to: 'west-market', travelDurationSeconds: 1200 },
      ],
    },
    founding: {
      endowment: {
        treasury: 2_000,
        bankReserves: 10_000,
        marketCommodityReserve: 50,
        marketCurrencyReserve: 300,
      },
      population: {
        kind: 'explicit',
        residents: [
          {
            id: 'wang-cook',
            displayName: '王师傅',
            background: '在东街开面馆十年。',
            acquaintances: ['li-farmer'],
            locationId: 'east-noodles',
            residenceLocationId: 'east-home',
            educationScore: 30,
            balance: 800,
            residentialTier: 1,
            job: 'Cook',
            inventory: { 面粉: 6, Noodles: 2 },
          },
          {
            id: 'li-farmer',
            displayName: '李大哥',
            background: '种西田的小麦。',
            acquaintances: ['wang-cook'],
            locationId: 'west-field',
            residenceLocationId: 'west-home',
            educationScore: 5,
            balance: 500,
            residentialTier: 1,
            job: 'Farmer',
            inventory: { Wheat: 10 },
          },
          {
            id: 'zhao-helper',
            displayName: '赵小妹',
            background: '在面馆帮工。',
            locationId: 'east-square',
            residenceLocationId: 'east-home',
            educationScore: 10,
            balance: 200,
            residentialTier: 1,
            job: null,
            inventory: {},
          },
        ],
        households: [],
      },
    },
    materials: {
      recipeTiming: { workMsPerRecipeSecond: 60_000, minimumWorkMs: 60_000 },
      processing: { minResidentialTier: 1 },
      sources: { rule: 'per-raw-recipe-per-settlement', initialQuantity: 40, capacity: 2 },
      goodIds: { 面粉: 'flour' },
    },
    // Only the features an open town-v1 needs, at v0's values. v0's other feature terms (its
    // construction costs, its renewable resources) name v0 goods this town does not have.
    features: {
      townGovernance: { ...v0.features.townGovernance!, source },
      socialMatters: { ...v0.features.socialMatters!, source },
      townCollectiveAction: { ...v0.features.townCollectiveAction!, source },
      townBulletin: { ...v0.features.townBulletin!, source },
    },
    premises: {
      policy: {
        ...v0.premises.policy,
        baseMaterialsPerArea: { Wheat: 1 },
        fixtureMaterials: {
          workstations: { 面粉: 1 },
          careStations: { 面粉: 2 },
          teachingStations: { Noodles: 1 },
          storageUnits: { Wheat: 0.01 },
        },
      },
      sites: { placeKinds: ['production', 'social'], usableFloorArea: 120, accessTravelMs: 60_000 },
      facilities: [
        { placeKind: 'healthcare', careStations: 1, teachingStations: 0, workstations: 0 },
      ],
    },
  };
}

const exampleText = () => formatTownDefinition(toyNoodleTown(), false);

describe('town definition files', () => {
  test('v0 round-trips through JSON with the same digest', () => {
    const copy = JSON.parse(JSON.stringify(TOWN_DEFINITION_V0)) as TownDefinition;
    expect(() => assertTownDefinition(copy)).not.toThrow();
    expect(copy).toEqual(TOWN_DEFINITION_V0);
    expect(townDefinitionDigest(copy)).toBe(townDefinitionDigest(TOWN_DEFINITION_V0));
  });

  test('the committed example is current and valid', () => {
    if (process.env.WRITE_TOWN_DEFINITION_EXAMPLE === '1') writeFileSync(EXAMPLE, exampleText());
    expect(readFileSync(EXAMPLE, 'utf8'), 'regenerate: see this file’s header').toBe(exampleText());
    const example = readTownDefinitionFile(EXAMPLE);
    expect(townDefinitionReference(example)).toBe(townDefinitionReference(toyNoodleTown()));
    expect(example.economy.goods.goods.map((good) => good.unit)).toEqual(['斤', 'kg', '碗']);
    expect(example.society.occupations.jobLadder).toBeUndefined();
    // It founds a town that records it.
    const manifest = createTownManifest({ definition: example });
    expect(manifest.provenance.townDefinition).toBe(townDefinitionReference(example));
  });

  test('a missing file, invalid JSON and an invalid definition are distinct errors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'town-definition-file-'));
    try {
      const missing = join(dir, 'missing.json');
      expect(() => readTownDefinitionFile(missing)).toThrow(
        `town-definition-file-not-found:${missing}`,
      );
      const broken = join(dir, 'broken.json');
      writeFileSync(broken, '{"version": ');
      expect(() => readTownDefinitionFile(broken)).toThrow(
        `town-definition-file-invalid-json:${broken}:`,
      );
      const invalid = join(dir, 'invalid.json');
      const definition = toyNoodleTown();
      writeFileSync(
        invalid,
        JSON.stringify({
          ...definition,
          founding: {
            ...definition.founding,
            endowment: { ...definition.founding.endowment, marketReservesByGood: { Rice: {} } },
          },
        }),
      );
      expect(() => readTownDefinitionFile(invalid)).toThrow(
        `town-definition-file-rejected:${invalid}:invalid-town-definition:`,
      );
      const wrongVersion = join(dir, 'version.json');
      writeFileSync(wrongVersion, JSON.stringify({ ...definition, version: 'town-definition-v0' }));
      expect(() => readTownDefinitionFile(wrongVersion)).toThrow(
        `town-definition-file-rejected:${wrongVersion}:invalid-town-definition:version:town-definition-v0`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a town directory’s definition: recorded and verified, or v0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'town-definition-dir-'));
    try {
      expect(() => readTownDirectoryDefinition(dir)).toThrow('town-manifest-not-found:');
      const path = join(dir, 'manifest.json');
      const plainManifest = createTownManifest({ count: 2 });
      writeFileSync(path, JSON.stringify(plainManifest));
      expect(readTownDirectoryDefinition(dir)).toBe(TOWN_DEFINITION_V0);
      const auditInput = readTownDirectoryAuditInput(dir);
      expect(auditInput.definition).toBe(TOWN_DEFINITION_V0);
      expect(auditInput.policies).toEqual(plainManifest.worldPolicies);
      const manifest = createTownManifest({ definition: toyNoodleTown() });
      writeFileSync(path, JSON.stringify(manifest));
      expect(formatTownDefinition(readTownDirectoryDefinition(dir), true)).toBe(
        `${townDefinitionReference(toyNoodleTown())}\n`,
      );
      expect(readTownDirectoryAuditInput(dir).definition).toEqual(readTownDirectoryDefinition(dir));
      writeFileSync(
        path,
        JSON.stringify({
          ...manifest,
          townDefinition: { ...manifest.townDefinition!, id: 'forged' },
        }),
      );
      expect(() => readTownDirectoryDefinition(dir)).toThrow('town-definition-digest-mismatch');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
