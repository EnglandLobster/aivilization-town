/**
 * Proof that "change data only" works (town-definition refactor, step 6a / old step 8): a toy town
 * that shares nothing with v0's content (3 goods with units, 2 occupations, no job ladder, one
 * housing tier, an explicit layout of a root and two areas of four places each, four explicit
 * residents) is founded with the current town profile, run through the resident command surface
 * (walk across areas, work, gather, eat, a day boundary), reopened and replayed from genesis; a
 * tampered copy of its recorded definition is refused.
 *
 * Mechanism evidence only: scripted residents, no model. Not run evidence.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import {
  assertTownDefinition,
  townDefinitionReference,
  travelSecondsFrom,
  type TownDefinition,
} from '@aivilization/world';
import { asLocationId } from '@aivilization/sim-core';
import { afterEach, describe, expect, test } from 'vitest';
import { digest, verifyOpenSocietyJournal } from './journal';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyManifest } from './types';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

const source = 'toy town definition (test data)';
const v0 = TOWN_DEFINITION_V0;

/** The toy town: every name, number and place below is data; no line of mechanism code changes. */
const TOY_TOWN: TownDefinition = {
  version: 'town-definition-v1',
  id: 'toy-noodle-town-v1',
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
  enterprise: v0.enterprise,
  credit: v0.credit,
  society: {
    ...v0.society,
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
      { locationId: 'east-noodles', name: '老王面馆', type: '面馆', areaId: 'east', capacity: 12 },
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
      marketReservesByGood: { Noodles: { commodityReserve: 20, currencyReserve: 240 } },
    },
    // The market street has deeper pools than the village.
    endowmentByArea: {
      west: {
        treasury: 500,
        bankReserves: 5_000,
        marketCommodityReserve: 100,
        marketCurrencyReserve: 500,
      },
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
          id: 'chen-elder',
          displayName: '陈阿婆',
          background: '退休在家。',
          locationId: 'west-home',
          residenceLocationId: 'west-home',
          educationScore: 0,
          balance: 1_200,
          residentialTier: 1,
          job: null,
          inventory: { Noodles: 1 },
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

function found(definition: TownDefinition = TOY_TOWN) {
  return createTownManifest({ definition, seed: 'toy-town', initialization: 'settled' });
}

function open(manifest?: OpenSocietyManifest, root = mkdtempSync(join(tmpdir(), 'toy-town-'))) {
  if (manifest) cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  return { root, runtime };
}

describe('a toy town definition founds, runs, reopens and replays', () => {
  test('the toy definition is valid and shares nothing with v0’s goods, jobs or places', () => {
    expect(() => assertTownDefinition(TOY_TOWN)).not.toThrow();
    const manifest = found();
    expect(manifest.townDefinition).toEqual(TOY_TOWN);
    expect(manifest.provenance).toMatchObject({
      townDefinition: townDefinitionReference(TOY_TOWN),
      townWorld: 'town-explicit-areas-v1',
      initialization: 'town-definition-explicit-residents-v1',
    });
    expect('townDistricts' in manifest.provenance).toBe(false);
    const world = manifest.initialWorld;
    expect(Object.keys(world.areas!)).toEqual(['town', 'east', 'west']);
    expect(world.locations['east-noodles']).toMatchObject({ kind: 'food', areaId: 'east' });
    expect(Object.keys(world.agents)).toEqual([
      'wang-cook',
      'zhao-helper',
      'li-farmer',
      'chen-elder',
    ]);
    expect(world.agents['wang-cook']).toMatchObject({ job: 'Cook', balance: 800 });
    // Endowments: east brings the default, west its own (2,000 + 500 treasury; pools add up).
    expect(world.treasury).toBe(2_500);
    expect(world.marketPools.Noodles).toMatchObject({
      commodityReserve: 120,
      currencyReserve: 740,
    });
    expect(world.marketPools.Wheat).toMatchObject({ commodityReserve: 150, currencyReserve: 800 });
    // Raw sources only where the definition put production land; the Chinese-named good has an id.
    expect(Object.keys(world.materials!.extraction!.sources)).toEqual(['source-wheat-west']);
    expect(world.materials!.policy.recipes.map((r) => r.id)).toEqual(['flour', 'noodles']);
    expect(Object.keys(world.premises!.sites).sort()).toEqual([
      'public-site-1-east',
      'public-site-1-west',
    ]);
    expect(world.premises!.policy.baseMaterialsPerArea).toEqual({ Wheat: 1 });
    expect(
      travelSecondsFrom(world.locations, asLocationId('east-noodles')).get(
        asLocationId('west-field'),
      ),
    ).toBe(60 + 1200 + 300);
  });

  test('residents walk across areas, work, gather and eat; the town reopens and replays', () => {
    const { root, runtime } = open(found());
    let r = runtime;
    let n = 0;
    const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
      r.beginTurn(actor);
      const v = r.invoke(actor, { name, arguments: args, requestId: `toy-${++n}` });
      r.finishTurn(actor, { summary: 'scripted toy-town step' });
      expect(v.ok, `${name}: ${v.error}`).toBe(true);
      return v.data as Record<string, unknown>;
    };
    const advance = (ms: number) => expect(r.advanceTime(ms, `toy-advance-${++n}`).ok).toBe(true);
    const world = () => r.state.world;

    // The helper walks from the market street to the village (1,200 s between the areas).
    ok('zhao-helper', 'world.move', { targetLocationId: 'west-market' });
    advance(21 * 60_000);
    expect(world().agents['zhao-helper']!.locationId).toBe('west-market');

    // The farmer works an hour as a public Farmer in the field and is paid the toy wage.
    const before = world().agents['li-farmer']!.balance;
    ok('li-farmer', 'world.work', { occupationName: 'Farmer', laborSeconds: 3600 });
    advance(3_600_000);
    expect(world().agents['li-farmer']!.balance).toBeGreaterThan(before);

    // ...and gathers wheat from the village's finite source into a stock of their own.
    const sources = () => world().materials!.extraction!.sources;
    ok('li-farmer', 'stocks.create', { id: 'barn', locationId: 'west-field', title: '谷仓' });
    ok('li-farmer', 'production.gather', {
      id: 'harvest',
      stockId: 'barn',
      expectedRevision: world().materials!.stocks.barn!.revision,
      sourceId: 'source-wheat-west',
      sourceRevision: sources()['source-wheat-west']!.revision,
      quantity: 3,
      workers: ['li-farmer'],
      productName: '小麦',
      description: '秋收',
    });
    const job = world().materials!.productions.harvest!;
    ok('li-farmer', 'production.start', {
      id: 'harvest',
      expectedRevision: job.revision,
      until: world().clock.now + job.quantity * job.recipe.workMs,
    });
    advance(job.quantity * job.recipe.workMs);
    expect(sources()['source-wheat-west']!.remaining).toBe(37);

    // The cook eats a bowl of noodles: the toy good's satiety.
    const fed = world().agents['wang-cook']!.physiology.satiety;
    ok('wang-cook', 'world.eat', { commodityName: 'Noodles', quantity: 1 });
    expect(world().agents['wang-cook']!.inventory.Noodles).toBe(1);
    expect(fed).toBeLessThan(100);
    expect(world().agents['wang-cook']!.physiology.satiety).toBe(Math.min(100, fed + 40));

    // Past a day boundary.
    advance(24 * 3_600_000);
    const state = digest(r.state);

    // Reopened from its files, the town reaches the same state; replay from genesis agrees.
    r.close();
    r = open(undefined, root).runtime;
    expect(r.townDefinition).toEqual(TOY_TOWN);
    expect(digest(r.state)).toBe(state);
    r.close();
    expect(verifyOpenSocietyJournal(root).stateDigest).toBe(state);
  });

  test('a tampered recorded definition is refused', () => {
    const manifest = found();
    const tampered: OpenSocietyManifest = {
      ...manifest,
      townDefinition: {
        ...manifest.townDefinition!,
        founding: {
          ...manifest.townDefinition!.founding,
          endowment: { ...manifest.townDefinition!.founding.endowment, treasury: 9_999_999 },
        },
      },
    };
    expect(() => open(tampered)).toThrow('town-definition-digest-mismatch');
  });

  test('a generated population founds on the explicit layout; arrivals come from the town generator', () => {
    const generated: TownDefinition = {
      ...TOY_TOWN,
      id: 'toy-noodle-town-generated-v1',
      founding: {
        ...TOY_TOWN.founding,
        population: {
          ...(v0.founding.population as Extract<
            TownDefinition['founding']['population'],
            { kind: 'generated' }
          >),
          series: { idPrefix: 'villager', displayNamePrefix: '村民', serialDigits: 3 },
          settled: {
            employedShare: 1,
            jobsByMinimumEducation: [
              { minimumEducation: 0, options: [{ occupation: 'Farmer', share: 1 }] },
              {
                minimumEducation: 100,
                options: [
                  { occupation: 'Farmer', share: 0.5 },
                  { occupation: 'Cook', share: 0.5 },
                ],
              },
            ],
            balance: { minimum: 50, range: 50 },
            inventory: [{ good: 'Wheat', minimum: 1, range: 3 }],
          },
        },
      },
    };
    const manifest = createTownManifest({
      definition: generated,
      count: 6,
      seed: 'toy-town',
      initialization: 'settled',
      immigration: { maxArrivalsPerInterval: 2, maxPopulation: 8 },
    });
    const agents = Object.values(manifest.initialWorld.agents);
    expect(agents.map((a) => a.agentId)).toEqual([
      'villager-001',
      'villager-002',
      'villager-003',
      'villager-004',
      'villager-005',
      'villager-006',
    ]);
    // Four homes in the street, then the village.
    expect(agents.map((a) => a.residenceLocationId)).toEqual([
      ...Array<string>(4).fill('east-home'),
      ...Array<string>(2).fill('west-home'),
    ]);
    expect(agents.every((a) => a.job !== null && a.inventory.Wheat! >= 1)).toBe(true);
    const { runtime } = open(manifest);
    expect(runtime.advanceTime(24 * 3_600_000, 'toy-day').ok).toBe(true);
    expect(Object.keys(runtime.state.residents).sort().slice(-2)).toEqual([
      'villager-007',
      'villager-008',
    ]);
    // An explicit population with no newcomer generator cannot enable immigration.
    expect(() =>
      createTownManifest({
        definition: TOY_TOWN,
        immigration: { maxArrivalsPerInterval: 1, maxPopulation: 9 },
      }),
    ).toThrow('immigration-requires-a-newcomer-generator');
  });

  test('founding inputs that contradict the definition are refused', () => {
    expect(() =>
      createTownManifest({ definition: TOY_TOWN, seed: 'toy-town', districts: 2 }),
    ).toThrow('town-districts-require-replicated-layout');
    expect(() => createTownManifest({ definition: TOY_TOWN, count: 7 })).toThrow(
      'explicit-population-count-mismatch',
    );
    expect(() => createTownManifest({ definition: TOY_TOWN, residenceCapacity: 10 })).toThrow(
      'town-residence-capacity-requires-replicated-layout',
    );
    expect(() => createTownManifest({ definition: TOY_TOWN, initialization: 'newcomers' })).toThrow(
      'explicit-population-cannot-found-as-newcomers',
    );
  });
});
