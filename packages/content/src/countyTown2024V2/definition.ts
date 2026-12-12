/**
 * `county-town-2024-v2`: one complete town definition for a 2024 central-China county seat, with
 * four physical chains, one service chain, mixed walkable blocks, the W2a clauses and the real
 * county value composition.
 *
 * The definition is N-parameterized because its explicit population, firms, land leases, skills,
 * transfers and opening balance sheet are data. N counts every age (150 default, 300 maximum), not
 * only adults. Any change to the data is a new definition id; v0 and `county-town-2024-v1` are
 * untouched.
 */
import type { FeatureTerms, InstitutionTerms, TownDefinition } from '@aivilization/world';
import type { SectorTaxSchedule } from '@aivilization/economy';
import { deepFreeze } from '../deepFreeze';
import { TOWN_DEFINITION_V0 } from '../definitions/aivilizationV0';
import { COUNTY_V2_GOODS, COUNTY_V2_GOOD_SPECS } from './catalog';
import { COUNTY_V2_CAPACITY_TERMS, COUNTY_V2_PREMISES_TERMS } from './premises';
import { COUNTY_V2_LEGACY_RECIPES, COUNTY_V2_PROCESS_RECIPES } from './recipes';
import { COUNTY_V2_PORT } from './port';
import {
  COUNTY_V2_OCCUPATIONS,
  COUNTY_V2_SECTOR_TAX,
  COUNTY_V2_SUPERIOR_GRANT,
  COUNTY_V2_INDUSTRY_TAGS,
} from './society';
import { COUNTY_V2_SPATIAL } from './spatial';
import { countyV2W2Terms } from './w2';
import {
  COUNTY_V2_DEFAULT_SEED,
  COUNTY_V2_DEFINITION_ID,
  countyTownV2Opening,
  countyV2RemittanceRules,
  type CountyV2Size,
} from './opening';
import type { CountyV2Opening } from './types';

const source = 'county-town-2024-v2 (2024 central-China county slice, province-weighted)';

const JOB_TAG: Readonly<Record<string, string>> = {
  农民: 'agriculture',
  磨坊工: 'food-processing',
  面馆厨师: 'catering',
  店主: 'retail',
  砖瓦工: 'building-materials',
  水泥工: 'building-materials',
  修缮工: 'carpentry',
  木工: 'carpentry',
  豆腐工: 'food-processing',
  屠宰工: 'food-processing',
  榨油工: 'food-processing',
  纺织工: 'textiles',
  成衣工: 'textiles',
  五金工: 'machinery',
  家电维修工: 'repair',
  司机: 'logistics',
  理发师: 'personal-service',
  旅馆服务员: 'services',
  茶馆店员: 'services',
  球馆管理员: 'services',
  超市店员: 'retail',
  教师: 'education',
  医生: 'health',
  护士: 'health',
  公务员: 'public-service',
  环卫工: 'public-service',
  职教教师: 'education',
  私营业主: 'retail',
};

const JOB_TIER: Readonly<Record<string, 'general' | 'skilled' | 'professional'>> = {
  农民: 'general',
  砖瓦工: 'general',
  环卫工: 'general',
  旅馆服务员: 'general',
  茶馆店员: 'general',
  球馆管理员: 'general',
  超市店员: 'general',
  磨坊工: 'skilled',
  店主: 'skilled',
  水泥工: 'skilled',
  修缮工: 'skilled',
  豆腐工: 'skilled',
  榨油工: 'skilled',
  木工: 'skilled',
  纺织工: 'skilled',
  成衣工: 'skilled',
  五金工: 'skilled',
  司机: 'skilled',
  理发师: 'skilled',
  护士: 'skilled',
  面馆厨师: 'professional',
  屠宰工: 'professional',
  家电维修工: 'professional',
  教师: 'professional',
  医生: 'professional',
  公务员: 'professional',
  职教教师: 'professional',
  私营业主: 'professional',
};

function skillFacts(opening: CountyV2Opening) {
  return opening.residents
    .filter((resident) => resident.job !== null)
    .map((resident) => ({
      version: 'skill-tiers-v1' as const,
      residentId: resident.id,
      industryTag: JOB_TAG[resident.job!] ?? 'public-service',
      tier: JOB_TIER[resident.job!] ?? 'general',
      origin: 'founding' as const,
      earnedAt: 0,
    }));
}

function v1SectorTax(): SectorTaxSchedule {
  return deepFreeze({
    version: 'sector-tax-v1',
    currency: 'CNY',
    items: COUNTY_V2_SECTOR_TAX.items.map((item) => ({
      industryTag: item.industryTag,
      rateBps: Math.round(item.rate * 10_000),
      threshold: item.threshold,
    })),
  });
}

function features(v0: TownDefinition): FeatureTerms {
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

function institutions(): InstitutionTerms {
  return { publicEmployment: { recruitmentCapacity: 'per-settlement' } };
}

/** The full definition for one opening. */

/** Goods per outside-market pool: a county wholesale depth (W2a soak §6.10). */
export const COUNTY_V2_MARKET_POOL_DEPTH = 400;

/** The occupations public employers hire (school, clinic, office, sanitation, vocational centre). */
export const COUNTY_V2_PUBLIC_OCCUPATIONS: readonly string[] = [
  '教师',
  '医生',
  '护士',
  '公务员',
  '环卫工',
  '职教教师',
];

export function countyTownV2DefinitionFor(
  n: CountyV2Size,
  seed: string = COUNTY_V2_DEFAULT_SEED,
): TownDefinition {
  const isBase = n === 150 && seed === COUNTY_V2_DEFAULT_SEED;
  const id = isBase ? COUNTY_V2_DEFINITION_ID : `${COUNTY_V2_DEFINITION_ID}:n${n}:${seed}`;
  return countyTownV2DefinitionOf(countyTownV2Opening(n, seed), id);
}

/**
 * The county-v2 definition built on any opening transcript (a v2 slice, or a later generation's
 * own opening such as the gen2 fishbowl): every part is a function of the opening's data.
 */
export function countyTownV2DefinitionOf(opening: CountyV2Opening, id: string): TownDefinition {
  const n = opening.n;
  const v0 = TOWN_DEFINITION_V0;
  const { outsideTrader: _v0OutsideTrader, ...v0Economy } = v0.economy;
  void _v0OutsideTrader;
  const remittanceRules = countyV2RemittanceRules(opening);

  return deepFreeze({
    version: 'town-definition-v1',
    id,
    currencyUnit: '元',
    economy: {
      ...v0Economy,
      goods: { ...COUNTY_V2_GOODS, recipes: COUNTY_V2_LEGACY_RECIPES },
    },
    enterprise: {
      ...v0.enterprise,
      firms: {
        policyVersion: 'county-v2-enterprise-2024',
        minimumInitialCapital: 1_000,
        maximumInitialCapital: 5_000_000,
        maximumEmployees: 120,
        // D18: no cash-threshold solvency. The low-cash policy is a reminder only (w2).
        dividend: {
          paymentCadenceMs: 30 * 86_400_000,
          minimumCashReserve: 8_000,
          payoutRatio: 0.2,
        },
      },
    },
    credit: {
      bank: {
        ...v0.credit.bank,
        policyVersion: 'credit-v2-county-2024',
        depositDailyInterestRate: 0.015 / 365,
        loanDailyInterestRate: 0.045 / 365,
        loanTermDays: 180,
        maxLoansPerAgent: 2,
        baseLoanLimit: 30_000,
        source,
      },
    },
    society: {
      ...v0.society,
      occupations: COUNTY_V2_OCCUPATIONS,
      // Public recruitment hires only public posts: a private trade keeps its name in the terms
      // (the terms list every occupation of the town) with no public seat (W2a soak §6.1).
      jobApplication: {
        ...v0.society.jobApplication,
        recruitmentCycle: {
          ...v0.society.jobApplication.recruitmentCycle,
          occupationCapacityOverrides: Object.fromEntries(
            COUNTY_V2_OCCUPATIONS.occupations
              .filter((occupation) => !COUNTY_V2_PUBLIC_OCCUPATIONS.includes(occupation.name))
              .map((occupation) => [occupation.name, 0]),
          ),
        },
      },
      healthcare: {
        ...v0.society.healthcare,
        // Basic public health is nearly free: 1.2 yuan per thousand seconds of consultation.
        treatmentCost: { ...v0.society.healthcare.treatmentCost, currencyCostPerSecond: 0.0012 },
      },
      education: {
        ...v0.society.education,
        // Compulsory education and basic training are public: 2 yuan per study hour.
        investment: { ...v0.society.education.investment, currencyCostPerHour: 2 },
      },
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
    spatial: COUNTY_V2_SPATIAL,
    founding: {
      endowment: {
        treasury: Math.round(n * 9_000),
        bankReserves: Math.round(n * 2_400),
        marketCommodityReserve: 80,
        marketCurrencyReserve: 500,
        // The audit and the outside market read a reference price from each pool. Each pool holds
        // a county wholesale depth of goods at the definition's own reference price, so every
        // good's implied price stays right and a household-size purchase moves it by well under
        // one percent (a one-unit pool made 2 kg of noodles cost 268 yuan: W2a soak §6.10).
        marketReservesByGood: Object.fromEntries(
          COUNTY_V2_GOOD_SPECS.map((good) => [
            good.name,
            {
              commodityReserve: COUNTY_V2_MARKET_POOL_DEPTH,
              currencyReserve: COUNTY_V2_MARKET_POOL_DEPTH * good.referencePrice,
            },
          ]),
        ),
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
        // The current founding path refuses explicit household entries; the opening generator still
        // carries the real household structure for the household-registry track.
        households: [],
      },
    },
    materials: {
      ...v0.materials,
      recipeTiming: { workMsPerRecipeSecond: 1_000, minimumWorkMs: 1_000 },
      goodIds: Object.fromEntries(
        COUNTY_V2_GOOD_SPECS.map((good, index) => [
          good.name,
          `county-v2-g${String(index + 1).padStart(2, '0')}`,
        ]),
      ),
    },
    premises: {
      ...COUNTY_V2_PREMISES_TERMS,
      facilities: COUNTY_V2_PREMISES_TERMS.facilities,
    },
    institutions: institutions(),
    features: features(v0),
    scale: { capacity: { districtMaxResidents: 300, townMaxResidents: 300 } },
    w1: {
      production: COUNTY_V2_PROCESS_RECIPES,
      capacity: COUNTY_V2_CAPACITY_TERMS,
      land: { version: 'land-tenure-v1', parcels: opening.parcels, leases: opening.leases },
      skills: {
        version: 'skill-tiers-v1',
        industryTags: [...COUNTY_V2_INDUSTRY_TAGS],
        practiceHoursToTier: [800, 3_000],
        foundingQualifications: skillFacts(opening),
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
      port: COUNTY_V2_PORT,
      transfers: {
        version: 'definition-transfers-v1',
        currency: 'CNY',
        rules: [COUNTY_V2_SUPERIOR_GRANT, ...remittanceRules],
      },
      sectorTax: v1SectorTax(),
      openingBalanceSheet: opening.openingBalanceSheet,
      auditGate: { version: 'definition-audit-v2', requireZeroErrors: true },
    },
    w2: countyV2W2Terms(opening),
  });
}

/** The canonical slice: N=150, default seed. */
export const COUNTY_TOWN_2024_V2_DEFINITION: TownDefinition = countyTownV2DefinitionFor(
  150,
  COUNTY_V2_DEFAULT_SEED,
);
