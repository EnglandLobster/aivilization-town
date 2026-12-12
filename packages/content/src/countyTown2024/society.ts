/**
 * The county slice's society terms: occupation anchors, skill industry tags, sector tax and the
 * public-transfer rules whose remittance lines are generated per household. The occupation
 * `baseWage` is a daily anchor (the runtime divides it by the eight-hour reference period); the
 * process recipes are costed at the same hourly anchors in `recipes.ts`.
 *
 * Data only. Wage, tax and transfer mechanisms are code plus policy versions.
 */
import type { SectorTaxSchedule } from '@aivilization/economy';
import type { DefinitionTransferSchedule } from '@aivilization/economy';
import type { OccupationCatalog } from '@aivilization/society';
import { deepFreeze } from '../deepFreeze';

const source = 'county-town-2024-v1 calibration (2024 county wage, tax and public-budget data)';

/** Daily wage anchors; the audit and the calibration both read the hourly anchor as /8. */
export const COUNTY_DAILY_WAGE_ANCHORS = deepFreeze({
  general: 9600,
  skilled: 14_400,
  professional: 21_600,
} as const);

/** Occupations an enterprise or a public institution may hire in this slice. */
export const COUNTY_OCCUPATIONS: OccupationCatalog = deepFreeze({
  occupations: [
    {
      name: '农民',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 9600,
      wageRegime: 'static',
      source,
    },
    {
      name: '磨坊工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 14_400,
      wageRegime: 'static',
      source,
    },
    {
      name: '面馆厨师',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 60,
      eligibilityShare: 0.6,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '店主',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 13_200,
      wageRegime: 'static',
      source,
    },
    {
      name: '砖瓦工',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 10_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '修缮工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 15_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '豆腐工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 10,
      eligibilityShare: 0.9,
      baseWage: 13_200,
      wageRegime: 'static',
      source,
    },
    {
      name: '屠宰工',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 40,
      eligibilityShare: 0.7,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '榨油工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 14_400,
      wageRegime: 'static',
      source,
    },
    {
      name: '木工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 15_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '教师',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 80,
      eligibilityShare: 0.5,
      baseWage: 19_200,
      wageRegime: 'static',
      source,
    },
    {
      name: '医生',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 100,
      eligibilityShare: 0.4,
      baseWage: 26_400,
      wageRegime: 'static',
      source,
    },
    {
      name: '护士',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 60,
      eligibilityShare: 0.6,
      baseWage: 15_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '公务员',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 80,
      eligibilityShare: 0.5,
      baseWage: 19_200,
      wageRegime: 'static',
      source,
    },
    {
      name: '环卫工',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 9600,
      wageRegime: 'static',
      source,
    },
    {
      name: '司机',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 10,
      eligibilityShare: 0.9,
      baseWage: 13_200,
      wageRegime: 'static',
      source,
    },
    {
      name: '私营业主',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 14_400,
      wageRegime: 'static',
      source,
    },
  ],
});

/** Industry tags shared by recipes, skill qualifications and sector tax. */
export const COUNTY_INDUSTRY_TAGS: readonly string[] = deepFreeze([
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
]);

/**
 * A sector tax schedule that only collects. Rates follow the small-scale VAT / small-business
 * income-tax bands for a county: a low rate on farm output, a middle rate on processing and
 * retail, and nothing on public services, health or education.
 */
export const COUNTY_SECTOR_TAX: SectorTaxSchedule = deepFreeze({
  version: 'sector-tax-v1',
  currency: 'CNY',
  items: [
    { industryTag: 'agriculture', rateBps: 50, threshold: 500_000 },
    { industryTag: 'food-processing', rateBps: 200, threshold: 1_000_000 },
    { industryTag: 'catering', rateBps: 300, threshold: 1_000_000 },
    { industryTag: 'timber', rateBps: 200, threshold: 1_000_000 },
    { industryTag: 'building-materials', rateBps: 300, threshold: 1_000_000 },
    { industryTag: 'carpentry', rateBps: 200, threshold: 1_000_000 },
    { industryTag: 'retail', rateBps: 300, threshold: 1_000_000 },
    { industryTag: 'logistics', rateBps: 300, threshold: 1_000_000 },
    { industryTag: 'public-service', rateBps: 0, threshold: 0 },
    { industryTag: 'health', rateBps: 0, threshold: 0 },
    { industryTag: 'education', rateBps: 0, threshold: 0 },
  ],
});

/**
 * The two public, resident-immutable transfer rules. The superior grant is a per-office monthly
 * appropriation plus a small per-capita transfer; remittances are one rule per household, added by
 * the opening generator because household ids are generated.
 */
export const COUNTY_SUPERIOR_GRANT = deepFreeze({
  ruleId: 'superior-grant-monthly',
  kind: 'superior-grant' as const,
  cadence: 'monthly' as const,
  perOffice: 300_000,
  perCapita: 10_000,
});

/**
 * A remittance rule for one household: a family member working outside sends money home. The
 * slice founds no household common accounts yet, so the money reaches the household's first
 * member (the head the opening generator lists first).
 */
export function countyRemittanceRule(
  householdId: string,
  recipientResidentId: string,
): {
  readonly ruleId: string;
  readonly kind: 'remittance';
  readonly cadence: 'monthly';
  readonly householdId: string;
  readonly recipientResidentId: string;
  readonly fixedAmount: number;
} {
  return {
    ruleId: `remittance-${householdId}`,
    kind: 'remittance',
    cadence: 'monthly',
    householdId,
    recipientResidentId,
    fixedAmount: 80_000,
  };
}

/** A minimal schedule with only the superior grant; the generator adds remittance lines. */
export const COUNTY_BASE_TRANSFERS: DefinitionTransferSchedule = deepFreeze({
  version: 'definition-transfers-v1',
  currency: 'CNY',
  rules: [COUNTY_SUPERIOR_GRANT],
});
