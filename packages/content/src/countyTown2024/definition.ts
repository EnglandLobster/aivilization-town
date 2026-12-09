/**
 * `county-town-2024-v1`: one complete town definition for a 2024 central-China county seat.
 *
 * The definition is N-parameterized because its explicit population, land leases, skill facts,
 * transfers and opening balance sheet are all part of the data. `countyTown2024Definition` is the
 * canonical N=120, default-seed slice; `countyTown2024DefinitionFor(n, seed)` builds the other
 * openings. Any change to the data is a new definition id.
 */
import type { TownDefinition } from '@aivilization/world';
import type { InstitutionTerms, FeatureTerms } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { TOWN_DEFINITION_V0 } from '../definitions/aivilizationV0';
import { COUNTY_GOODS } from './catalog';
import { COUNTY_CAPACITY_TERMS, COUNTY_PREMISES_TERMS } from './premises';
import { COUNTY_LEGACY_RECIPES, COUNTY_PROCESS_RECIPES } from './recipes';
import { COUNTY_PORT } from './port';
import { COUNTY_OCCUPATIONS, COUNTY_SECTOR_TAX } from './society';
import {
  COUNTY_DEFAULT_SEED,
  COUNTY_DEFINITION_ID,
  countyTown2024Opening,
  countyTown2024SkillFacts,
  countyTown2024Transfers,
  type CountyOpening,
  type CountySize,
} from './opening';

const source = 'county-town-2024-v1 (2024 central-China county slice)';

const PLACE_TYPES = {
  镇口: { role: 'social' as const, activityAffinities: ['socialize', 'trade'] },
  菜市: { role: 'market' as const, activityAffinities: ['trade', 'socialize'] },
  面馆: { role: 'food' as const, activityAffinities: ['eat', 'socialize', 'trade'] },
  食堂: { role: 'food' as const, activityAffinities: ['eat', 'socialize'] },
  小卖部: { role: 'market' as const, activityAffinities: ['trade', 'socialize'] },
  卫生室: { role: 'healthcare' as const, activityAffinities: ['health', 'socialize'] },
  小学: { role: 'education' as const, activityAffinities: ['study', 'socialize'] },
  镇政府: { role: 'social' as const, activityAffinities: ['socialize', 'trade'] },
  农田: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  磨坊: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  砖窑: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  修缮队: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  木工房: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  豆腐坊: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  屠宰点: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  油坊: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  运输队: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  仓库: { role: 'production' as const, activityAffinities: ['work', 'produce', 'trade'] },
  住宅: { role: 'residence' as const, activityAffinities: ['sleep', 'socialize'] },
} as const;

const PLACES = [
  { locationId: 'county-gate', name: '镇口', type: '镇口', capacity: 200 },
  { locationId: 'county-market', name: '镇菜市', type: '菜市', capacity: 120 },
  { locationId: 'county-noodle-shop', name: '陈记面馆', type: '面馆', capacity: 24 },
  { locationId: 'county-restaurant', name: '镇食堂', type: '食堂', capacity: 60 },
  { locationId: 'county-grocery', name: '镇口小卖部', type: '小卖部', capacity: 40 },
  { locationId: 'county-clinic', name: '镇卫生院', type: '卫生室', capacity: 20 },
  { locationId: 'county-school', name: '镇中心小学', type: '小学', capacity: 80 },
  { locationId: 'county-office', name: '镇人民政府', type: '镇政府', capacity: 40 },
  { locationId: 'farm-fields', name: '丰收合作社农田', type: '农田', capacity: 60 },
  { locationId: 'county-mill', name: '老周磨坊', type: '磨坊', capacity: 20 },
  { locationId: 'county-brickworks', name: '南窑砖瓦作坊', type: '砖窑', capacity: 30 },
  { locationId: 'county-repair-team', name: '老李修缮队', type: '修缮队', capacity: 20 },
  { locationId: 'county-carpentry', name: '张木匠家具铺', type: '木工房', capacity: 20 },
  { locationId: 'county-tofu', name: '豆香豆腐坊', type: '豆腐坊', capacity: 12 },
  { locationId: 'county-slaughter', name: '镇生猪屠宰点', type: '屠宰点', capacity: 16 },
  { locationId: 'county-oil-press', name: '老油坊', type: '油坊', capacity: 12 },
  { locationId: 'county-transport', name: '镇运输队', type: '运输队', capacity: 20 },
  { locationId: 'county-warehouse', name: '镇仓库', type: '仓库', capacity: 30 },
  { locationId: 'county-home-1', name: '东街一号院', type: '住宅', capacity: 32 },
  { locationId: 'county-home-2', name: '东街二号院', type: '住宅', capacity: 32 },
  { locationId: 'county-home-3', name: '西街三号院', type: '住宅', capacity: 32 },
  { locationId: 'county-home-4', name: '西街四号院', type: '住宅', capacity: 32 },
  { locationId: 'county-home-5', name: '南巷五号院', type: '住宅', capacity: 32 },
  { locationId: 'county-home-6', name: '北巷六号院', type: '住宅', capacity: 32 },
] as const;

function linksFor(places: readonly (typeof PLACES)[number][]) {
  return places
    .filter((place) => place.locationId !== 'county-gate')
    .map((place, index) => ({
      from: 'county-gate',
      to: place.locationId,
      travelDurationSeconds: 60 + (index % 6) * 90,
    }));
}

function institutions(): InstitutionTerms {
  return {
    // Every current town profile runs public employment; the county fills public posts per
    // settlement, and it has one settlement.
    publicEmployment: { recruitmentCapacity: 'per-settlement' },
  };
}

function features(v0: TownDefinition): FeatureTerms {
  // An open town with commerce and public governance reads these four feature terms from the
  // definition. They are the v0 mechanism calibrations, not county data; the county does not add
  // weather, carrying capacity or housing construction in this slice.
  return {
    ...(v0.features.socialMatters === undefined
      ? {}
      : { socialMatters: v0.features.socialMatters }),
    ...(v0.features.townCollectiveAction === undefined
      ? {}
      : { townCollectiveAction: v0.features.townCollectiveAction }),
    ...(v0.features.townBulletin === undefined ? {} : { townBulletin: v0.features.townBulletin }),
    ...(v0.features.townGovernance === undefined
      ? {}
      : { townGovernance: v0.features.townGovernance }),
  };
}

/**
 * The full definition for one opening. The base id belongs to the canonical N=120 default seed;
 * every other generated opening carries a suffix so a digest never silently changes meaning.
 */
export function countyTown2024DefinitionFor(
  n: CountySize,
  seed: string = COUNTY_DEFAULT_SEED,
): TownDefinition {
  const opening: CountyOpening = countyTown2024Opening(n, seed);
  const isBase = n === 120 && seed === COUNTY_DEFAULT_SEED;
  const id = isBase ? COUNTY_DEFINITION_ID : `${COUNTY_DEFINITION_ID}:n${n}:${seed}`;
  const v0 = TOWN_DEFINITION_V0;
  const { outsideTrader: _v0OutsideTrader, ...v0Economy } = v0.economy;
  void _v0OutsideTrader;

  return deepFreeze({
    version: 'town-definition-v1',
    id,
    currencyUnit: '元',
    economy: {
      ...v0Economy,
      goods: { ...COUNTY_GOODS, recipes: COUNTY_LEGACY_RECIPES },
    },
    enterprise: {
      ...v0.enterprise,
      firms: {
        ...v0.enterprise.firms,
        minimumInitialCapital: 1_000,
        maximumInitialCapital: 5_000_000,
        maximumEmployees: 80,
      },
    },
    credit: {
      bank: {
        ...v0.credit.bank,
        policyVersion: 'credit-v1-county-2024',
        // 1.5% a year on deposits and 4.5% a year on loans, charged once per simulated day.
        depositDailyInterestRate: 0.015 / 365,
        loanDailyInterestRate: 0.045 / 365,
        loanTermDays: 180,
        maxLoansPerAgent: 2,
        baseLoanLimit: 20_000,
        source,
      },
    },
    society: {
      ...v0.society,
      occupations: COUNTY_OCCUPATIONS,
      survival: {
        ...v0.society.survival,
        residentialUpkeep: {
          ...v0.society.survival.residentialUpkeep,
          costs: [{ residentialTier: 1, currencyCostPerHour: 0, source }],
        },
        physiologicalSafetyNet: {
          ...v0.society.survival.physiologicalSafetyNet,
          essentialInventoryTargets: { 大米: 1, 蔬菜: 0.5, 猪肉: 0.1, 药品: 0.1 },
        },
      },
    },
    spatial: {
      layout: 'explicit-areas',
      version: 'town-explicit-areas-v1',
      areas: [
        { areaId: 'county', name: '县城', kind: 'county', parentAreaId: null },
        {
          areaId: 'county-seat',
          name: '县城街区',
          kind: 'settlement',
          parentAreaId: 'county',
          gatewayLocationId: 'county-gate',
        },
      ],
      placeTypes: PLACE_TYPES,
      places: PLACES.map((place) => ({
        ...place,
        areaId: 'county-seat',
      })),
      links: linksFor(PLACES),
    },
    founding: {
      endowment: {
        treasury: Math.round(n * 3_500),
        bankReserves: Math.round(n * 1_500),
        marketCommodityReserve: 50,
        marketCurrencyReserve: 300,
      },
      population: {
        kind: 'explicit',
        residents: opening.residents.map((resident) => ({
          id: resident.id,
          displayName: resident.displayName,
          background: resident.background,
          acquaintances: opening.households
            .find((household) => household.householdId === resident.householdId)!
            .memberIds.filter((memberId) => memberId !== resident.id),
          locationId: resident.locationId,
          residenceLocationId: resident.residenceLocationId,
          educationScore: resident.educationScore,
          balance: resident.balance,
          residentialTier: resident.residentialTier,
          job: resident.job,
          inventory: resident.inventory,
        })),
        // The current founding path refuses explicit household entries; the opening generator
        // still carries the real household structure for the household-registry track.
        households: [],
      },
    },
    materials: {
      ...v0.materials,
      // One recipe second is one thousand milliseconds in this slice; the legacy mirror keeps
      // the old materials mechanism legal beside the v2 process catalog.
      recipeTiming: { workMsPerRecipeSecond: 1_000, minimumWorkMs: 1_000 },
      goodIds: Object.fromEntries(
        COUNTY_GOODS.goods.map((good, index) => [
          good.name,
          `county-g${String(index + 1).padStart(2, '0')}`,
        ]),
      ),
    },
    premises: {
      ...COUNTY_PREMISES_TERMS,
      // The explicit opening has no seeded service stations beyond the per-role terms above.
      facilities: COUNTY_PREMISES_TERMS.facilities,
    },
    institutions: institutions(),
    features: features(v0),
    scale: {
      capacity: { districtMaxResidents: 120, townMaxResidents: 120 },
    },
    w1: {
      production: COUNTY_PROCESS_RECIPES,
      capacity: COUNTY_CAPACITY_TERMS,
      land: { version: 'land-tenure-v1', parcels: opening.parcels, leases: opening.leases },
      skills: {
        version: 'skill-tiers-v1',
        industryTags: [
          'agriculture',
          'food-processing',
          'catering',
          'timber',
          'building-materials',
          'carpentry',
          'retail',
          'public-service',
          'health',
          'education',
          'logistics',
        ],
        practiceHoursToTier: [800, 3_000],
        foundingQualifications: countyTown2024SkillFacts(opening),
      },
      orders: {
        version: 'standing-orders-v1',
        maxOpenPerResident: 4,
        executionCadenceMs: 3_600_000,
        defaultDue: {
          version: 'due-schedule-v1',
          cadence: 'monthly',
          firstDueAt: 30 * 86_400_000,
          graceMs: 86_400_000,
        },
      },
      credit: { version: 'secured-credit-v1', maxLtvBps: 6_000, minPledgeValue: 500 },
      port: COUNTY_PORT,
      transfers: countyTown2024Transfers(opening),
      sectorTax: COUNTY_SECTOR_TAX,
      openingBalanceSheet: opening.openingBalanceSheet,
      auditGate: { version: 'definition-audit-v2', requireZeroErrors: true },
    },
  });
}

/** The canonical slice: N=120, default seed. */
export const COUNTY_TOWN_2024_DEFINITION: TownDefinition = countyTown2024DefinitionFor(
  120,
  COUNTY_DEFAULT_SEED,
);
