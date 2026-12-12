/**
 * Proof that "change data only" works (town-definition refactor, step 6a / old step 8): a toy town
 * that shares nothing with v0's content (3 goods with units, 2 occupations, no job ladder, one
 * housing tier, an explicit layout of a root and two areas of four places each, four explicit
 * residents) is founded with the current town profile, run through the resident command surface
 * (walk across areas, work, gather, eat, a day boundary), reopened and replayed from genesis; a
 * tampered copy of its recorded definition is refused.
 *
 * Step 6b: the toy town also has its own institutions (one village head, a 2-yuan bus, an 8-yuan
 * parcel, its own care and hiring terms) and only the features it runs. Founded with transit,
 * parcels, public services and offices, they carry the toy values, run (a bus ride across areas, a
 * parcel quote, an election), reopen and replay; what the definition has no terms for is refused.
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
const DAY = 86_400_000;
const v0 = TOWN_DEFINITION_V0;
// The toy town has no outside trader: it keeps v0's outside market and trade terms only.
const { outsideTrader: _v0OutsideTrader, ...v0Economy } = v0.economy;
void _v0OutsideTrader;

/** The toy town: every name, number and place below is data; no line of mechanism code changes. */
const TOY_TOWN: TownDefinition = {
  version: 'town-definition-v1',
  money: 'money-cents-v1',
  id: 'toy-noodle-town-v1',
  economy: {
    ...v0Economy,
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
          baseWage: 1400,
          wageRegime: 'static',
          source,
        },
        {
          name: 'Farmer',
          jobTier: 1,
          minResidentialTier: 1,
          educationFloor: 0,
          eligibilityShare: 1,
          baseWage: 1100,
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
      treasury: 200_000,
      bankReserves: 1_000_000,
      marketCommodityReserve: 50,
      marketCurrencyReserve: 30_000,
      marketReservesByGood: { Noodles: { commodityReserve: 20, currencyReserve: 24_000 } },
    },
    // The market street has deeper pools than the village.
    endowmentByArea: {
      west: {
        treasury: 50_000,
        bankReserves: 500_000,
        marketCommodityReserve: 100,
        marketCurrencyReserve: 50_000,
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
          balance: 80_000,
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
          balance: 20_000,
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
          balance: 50_000,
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
          balance: 120_000,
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
  // Its own institutions: one village head instead of v0's mayor, treasurer and bank governor (and
  // no court); a 2-yuan bus every two hours; an 8-yuan parcel with 30 units a day per area and no
  // express tier; a clinic with half of care publicly paid; one town-wide public recruitment.
  institutions: {
    offices: [
      {
        id: 'village-head',
        title: '村主任 (village head)',
        // Immigration's lever too, which a town without immigration founds without.
        actions: [
          'set-budget',
          'set-tax',
          'pay',
          'set-bank',
          'set-transit',
          'set-logistics',
          'set-immigration',
        ],
        termMs: 7 * DAY,
        salaryPerDay: 1200,
      },
    ],
    transit: { fare: 200, headwayMinutes: 120, seats: 12, speedFactor: 2, costPerDeparture: 1200 },
    logistics: {
      standard: {
        baseFee: 800,
        feePerMinute: 0,
        feePerUnit: 0,
        speedFactor: 2,
        dailyCapacityUnitsPerSettlement: 30,
      },
      express: {
        baseFee: 1500,
        feePerMinute: 0,
        feePerUnit: 0,
        speedFactor: 1,
        dailyCapacityUnitsPerSettlement: 0,
      },
      holdingMs: 2 * DAY,
    },
    publicServices: { care: { publicShare: 0.5, capacityPerSettlementHour: 2 } },
    publicEmployment: { recruitmentCapacity: 'town-wide' },
  },
  // Only the features this town runs: the three resident commerce brings and the public
  // authority's fiscal bounds, at village scale; no weather, conflict, lifecycle or the rest.
  features: {
    townGovernance: {
      ...v0.features.townGovernance!,
      maximumAllocationPerCadence: 50_000,
      maximumSubsidyPerCadence: 5000,
      source,
    },
    socialMatters: { ...v0.features.socialMatters!, defaultExpiryMs: 2 * DAY, source },
    townCollectiveAction: {
      ...v0.features.townCollectiveAction!,
      petitionSignatureThreshold: 2,
      source,
    },
    townBulletin: { ...v0.features.townBulletin!, source },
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
    expect(world.agents['wang-cook']).toMatchObject({ job: 'Cook', balance: 80_000 });
    // Endowments: east brings the default, west its own (2,000 + 500 treasury; pools add up).
    expect(world.treasury).toBe(250_000);
    expect(world.marketPools.Noodles).toMatchObject({
      commodityReserve: 120,
      currencyReserve: 74_000,
    });
    expect(world.marketPools.Wheat).toMatchObject({
      commodityReserve: 150,
      currencyReserve: 80_000,
    });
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

  test('the toy institutions found with the toy values, run, reopen and replay', () => {
    const manifest = createTownManifest({
      definition: TOY_TOWN,
      seed: 'toy-town',
      initialization: 'settled',
      transit: true,
      logistics: true,
      publicServices: true,
      publicPayments: true,
      publicOffices: true,
    });
    const world = manifest.initialWorld;
    // One village head; the immigration lever left out (no immigration); no judge, no court.
    expect(world.publicGovernance!.authority.offices!.offices).toEqual([
      {
        id: 'village-head',
        title: '村主任 (village head)',
        actions: ['set-budget', 'set-tax', 'pay', 'set-bank', 'set-transit', 'set-logistics'],
        termMs: 7 * DAY,
        salaryPerDay: 1_200,
      },
    ]);
    expect(world.publicCourts).toBeUndefined();
    // The bus between the two areas' gateways, on the toy terms.
    expect(world.publicTransit!.stops).toEqual(['east-square', 'west-market']);
    expect(world.publicTransit!.current.terms).toEqual(TOY_TOWN.institutions.transit);
    // Parcels: 8 a parcel, 30 units a day per area (two areas), no express.
    expect(world.residentLogistics!.current.terms).toEqual({
      standard: {
        baseFee: 800,
        feePerMinute: 0,
        feePerUnit: 0,
        speedFactor: 2,
        dailyCapacityUnits: 60,
      },
      express: {
        baseFee: 1_500,
        feePerMinute: 0,
        feePerUnit: 0,
        speedFactor: 1,
        dailyCapacityUnits: 0,
      },
      holdingMs: 2 * DAY,
    });
    // Public wages of the toy occupations; half of care public; 2 admissions an hour per area.
    const services = world.publicServices!.current.terms;
    expect(Object.keys(services.wagesPerHour)).toEqual(['Cook', 'Farmer']);
    expect(services.care).toMatchObject({ publicShare: 0.5, capacityPerHour: 4 });
    // One town-wide recruitment: the cycle's places, not multiplied by the areas.
    expect(world.publicEmployment!.revisions[0]!.terms.defaultOccupationCapacity).toBe(
      v0.society.jobApplication.recruitmentCycle.defaultOccupationCapacity,
    );
    // The features' terms are the toy's: fiscal bounds, matter expiry, petition threshold.
    expect(world.publicGovernance!.institutionPolicy.maximumAllocationPerCadence).toBe(50_000);
    expect(manifest.worldPolicies).toMatchObject({
      socialMatters: { defaultExpiryMs: 2 * DAY },
      collectiveAction: { petitionSignatureThreshold: 2 },
    });

    const { root, runtime } = open(manifest);
    let r = runtime;
    let n = 0;
    const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
      r.beginTurn(actor);
      const v = r.invoke(actor, { name, arguments: args, requestId: `toy-i-${++n}` });
      r.finishTurn(actor, { summary: 'scripted toy-town step' });
      expect(v.ok, `${name}: ${v.error}`).toBe(true);
      return v.data as Record<string, unknown>;
    };
    // An advance stops at each boundary on its way (departures, the day), so step until `at`.
    const advanceTo = (at: number) => {
      while (r.state.world.clock.now < at) {
        const v = r.advanceTime(at - r.state.world.clock.now, `toy-i-advance-${++n}`);
        expect(v.ok, v.error).toBe(true);
      }
    };

    // The helper takes the 2-yuan bus from the street to the village market (1,200 s on foot).
    const ride = ok('zhao-helper', 'transit.ride', { toStopId: 'west-market' }).ride as {
      fare: number;
      rideSeconds: number;
      departureAt: number;
      arrivesAt: number;
    };
    // Departures every two hours from founding; the ride takes half the walk.
    expect(ride).toMatchObject({ fare: 2, rideSeconds: 600, departureAt: 2 * 3_600_000 });
    advanceTo(ride.arrivesAt);
    expect(r.state.world.agents['zhao-helper']!.locationId).toBe('west-market');
    // The fare was collected; each of the two stops' departures cost the toy's 12 to run.
    expect(r.state.world.publicTransit!.stats).toMatchObject({
      ridersCarried: 1,
      fareRevenue: 200,
      departuresRun: 2,
      operatingCostPaid: 2_400,
    });

    // A parcel from the noodle shop to the village costs the toy's flat 8.
    const quote = ok('wang-cook', 'parcels.quote', { pickupPointId: 'west-home', quantity: 1 });
    expect(quote.tiers).toContainEqual(expect.objectContaining({ tier: 'standard', fee: 8 }));

    // The town elects its village head at the end of day one.
    ok('li-farmer', 'governance.stand', { office: 'village-head', statement: '我来当村主任。' });
    for (const voter of ['wang-cook', 'zhao-helper', 'li-farmer', 'chen-elder'])
      ok(voter, 'governance.elect', { office: 'village-head', candidate: 'li-farmer' });
    advanceTo(DAY + 60_000);
    const seat = r.state.world.publicGovernance!.authority.offices!.seats['village-head']!;
    expect(seat.holder).toMatchObject({
      residentId: 'li-farmer',
      until: seat.holder!.since + 7 * DAY,
    });
    const state = digest(r.state);

    r.close();
    r = open(undefined, root).runtime;
    expect(digest(r.state)).toBe(state);
    r.close();
    expect(verifyOpenSocietyJournal(root).stateDigest).toBe(state);
  });

  test('what the toy definition has no terms for cannot be founded', () => {
    const base = { definition: TOY_TOWN, seed: 'toy-town' } as const;
    const offices = { ...base, publicPayments: true, publicOffices: true } as const;
    expect(() => createTownManifest({ ...offices, courts: true })).toThrow(
      'town-definition-lacks-terms:institutions.courts',
    );
    expect(() => createTownManifest({ ...base, outsideTrader: true })).toThrow(
      'town-definition-lacks-terms:economy.outsideTrader',
    );
    const { socialMatters: _matters, ...noMatters } = TOY_TOWN.features;
    void _matters;
    expect(() =>
      createTownManifest({ ...base, definition: { ...TOY_TOWN, features: noMatters } }),
    ).toThrow('town-definition-lacks-terms:features.socialMatters');
    // Terms naming a version this code does not run are refused, not reinterpreted.
    const future: TownDefinition = {
      ...TOY_TOWN,
      features: {
        ...TOY_TOWN.features,
        townBulletin: { ...TOY_TOWN.features.townBulletin!, policyVersion: 'town-bulletin-v9' },
      },
    };
    expect(() => assertTownDefinition(future)).not.toThrow();
    expect(() => createTownManifest({ ...base, definition: future })).toThrow(
      'town-definition-feature-version-unsupported:townBulletin:town-bulletin-v9',
    );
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
