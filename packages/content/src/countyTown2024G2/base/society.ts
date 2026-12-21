/**
 * `county-town-2024-v2` society terms: the occupation catalog, skill industry tags, the v2 sector
 * tax, and the public-transfer rules.
 *
 * Public and private posts in the same tier carry the same daily wage anchor. That is the v2 fix
 * for the W1 soak finding: a public post must never out-pay the same-tier private options and pull
 * the whole town onto the public payroll. The hourly anchor is the daily base divided by eight.
 *
 * Data only. Wage, tax and transfer mechanisms are code plus policy versions.
 */
import type { SectorTaxSchedule, DefinitionTransferSchedule } from '@aivilization/economy';
import type { OccupationCatalog } from '@aivilization/society';
import { deepFreeze } from '../../deepFreeze';

const source = 'county-town-2024-v2 calibration (2024 county wage, tax and public-budget data)';

/** Daily wage anchors by tier; public and private posts of a tier share the same anchor. */
export const COUNTY_V2_DAILY_WAGE_ANCHORS = deepFreeze({
  general: 12_000,
  skilled: 16_800,
  professional: 21_600,
} as const);

export const COUNTY_V2_OCCUPATIONS: OccupationCatalog = deepFreeze({
  occupations: [
    {
      name: '农民',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 12_000,
      wageRegime: 'static',
      source,
    },
    {
      name: '磨坊工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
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
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '砖瓦工',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 12_000,
      wageRegime: 'static',
      source,
    },
    {
      name: '水泥工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '修缮工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '木工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '豆腐工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 10,
      eligibilityShare: 0.9,
      baseWage: 16_800,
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
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '纺织工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '成衣工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '五金工',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '家电维修工',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 60,
      eligibilityShare: 0.6,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '司机',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 10,
      eligibilityShare: 0.9,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '理发师',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '旅馆服务员',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 12_000,
      wageRegime: 'static',
      source,
    },
    {
      name: '茶馆店员',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 12_000,
      wageRegime: 'static',
      source,
    },
    {
      name: '球馆管理员',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 12_000,
      wageRegime: 'static',
      source,
    },
    {
      name: '超市店员',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 12_000,
      wageRegime: 'static',
      source,
    },
    {
      name: '教师',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 80,
      eligibilityShare: 0.5,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '医生',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 100,
      eligibilityShare: 0.4,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '护士',
      jobTier: 2,
      minResidentialTier: 1,
      educationFloor: 60,
      eligibilityShare: 0.6,
      baseWage: 16_800,
      wageRegime: 'static',
      source,
    },
    {
      name: '公务员',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 80,
      eligibilityShare: 0.5,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '环卫工',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      baseWage: 12_000,
      wageRegime: 'static',
      source,
    },
    {
      name: '职教教师',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 80,
      eligibilityShare: 0.5,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
    {
      name: '私营业主',
      jobTier: 3,
      minResidentialTier: 1,
      educationFloor: 20,
      eligibilityShare: 0.8,
      baseWage: 21_600,
      wageRegime: 'static',
      source,
    },
  ],
});

/** Industry tags shared by recipes, skill qualifications and the sector tax. */
export const COUNTY_V2_INDUSTRY_TAGS: readonly string[] = deepFreeze([
  'agriculture',
  'food-processing',
  'catering',
  'timber',
  'building-materials',
  'carpentry',
  'textiles',
  'light-industry',
  'machinery',
  'energy',
  'repair',
  'logistics',
  'retail',
  'services',
  'personal-service',
  'health',
  'education',
  'public-service',
]);

/** The unified classification tax/subsidy schedule; public services, health and education collect nothing. */
export const COUNTY_V2_SECTOR_TAX: SectorTaxSchedule = deepFreeze({
  version: 'sector-tax',
  items: [
    { industryTag: 'agriculture', rate: 0.01, threshold: 800_000 },
    { industryTag: 'food-processing', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'catering', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'timber', rate: 0.02, threshold: 1_500_000 },
    { industryTag: 'building-materials', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'carpentry', rate: 0.02, threshold: 1_500_000 },
    { industryTag: 'textiles', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'light-industry', rate: 0.02, threshold: 1_500_000 },
    { industryTag: 'machinery', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'energy', rate: 0.03, threshold: 2_000_000 },
    { industryTag: 'repair', rate: 0.02, threshold: 1_500_000 },
    { industryTag: 'logistics', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'retail', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'services', rate: 0.03, threshold: 1_500_000 },
    { industryTag: 'personal-service', rate: 0.02, threshold: 1_000_000 },
    { industryTag: 'public-service', rate: 0, threshold: 0 },
    { industryTag: 'health', rate: 0, threshold: 0 },
    { industryTag: 'education', rate: 0, threshold: 0 },
  ],
});

/** The superior grant: a per-office appropriation plus a per-capita transfer, monthly. */
export const COUNTY_V2_SUPERIOR_GRANT = deepFreeze({
  ruleId: 'superior-grant-monthly',
  kind: 'superior-grant' as const,
  cadence: 'monthly' as const,
  perOffice: 900_000,
  perCapita: 42_000,
});

/** One household's remittance from a member working outside the county. */
export function countyV2RemittanceRule(
  householdId: string,
  recipientResidentId: string,
  fixedAmount: number,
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
    fixedAmount,
  };
}

export const COUNTY_V2_BASE_TRANSFERS: DefinitionTransferSchedule = deepFreeze({
  version: 'definition-transfers-v1',
  currency: 'CNY',
  rules: [COUNTY_V2_SUPERIOR_GRANT],
});
