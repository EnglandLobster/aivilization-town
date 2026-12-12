import type {
  JobTierConfig,
  OccupationCatalog,
  OccupationConfig,
  WageRegime,
} from '@aivilization/society';
import { deepFreeze } from './deepFreeze';

/** The occupation concepts belong to society; re-exported for existing importers. */
export type { JobTierConfig, OccupationConfig };
export type WageType = WageRegime;
/** A row of the paper's tier table: a ladder rung plus the tier's wage type column. */
export type V0JobTierRow = JobTierConfig & { readonly wageType: WageType };
/** A row of the paper's occupation table; its wage regime comes from its tier's row. */
export type V0OccupationRow = Omit<OccupationConfig, 'wageRegime'>;

const jobTierSource = 'AIvilization v0 Appendix B Table 10';
const occupationSource = 'AIvilization v0 Appendix B Table 11';

export const jobTiers = [
  {
    tier: 1,
    tierName: 'Entry',
    minResidentialTier: 1,
    minEducationScore: 0,
    prerequisiteCommodity: null,
    wageType: 'static',
    source: jobTierSource,
  },
  {
    tier: 2,
    tierName: 'Skilled',
    minResidentialTier: 2,
    minEducationScore: 20,
    prerequisiteCommodity: 'Beef',
    wageType: 'static',
    source: jobTierSource,
  },
  {
    tier: 3,
    tierName: 'Backbone',
    minResidentialTier: 3,
    minEducationScore: 70,
    prerequisiteCommodity: 'Sushi',
    wageType: 'static',
    source: jobTierSource,
  },
  {
    tier: 4,
    tierName: 'Expert',
    minResidentialTier: 4,
    minEducationScore: 110,
    prerequisiteCommodity: 'Pure Silicon',
    wageType: 'dynamic',
    source: jobTierSource,
  },
  {
    tier: 5,
    tierName: 'Management',
    minResidentialTier: 5,
    minEducationScore: 180,
    prerequisiteCommodity: 'Transistor',
    wageType: 'dynamic',
    source: jobTierSource,
  },
  {
    tier: 6,
    tierName: 'Leadership',
    minResidentialTier: 6,
    minEducationScore: 320,
    prerequisiteCommodity: 'Circuit Board',
    wageType: 'dynamic',
    source: jobTierSource,
  },
] as const satisfies readonly V0JobTierRow[];

export const occupations = [
  {
    name: 'Cleaner',
    jobTier: 1,
    minResidentialTier: 1,
    educationFloor: 0,
    eligibilityShare: 1.0,
    baseWage: 25_000,
    source: occupationSource,
  },
  {
    name: 'Waiter',
    jobTier: 1,
    minResidentialTier: 1,
    educationFloor: 13,
    eligibilityShare: 0.9,
    baseWage: 25_300,
    source: occupationSource,
  },
  {
    name: 'Stock Clerk',
    jobTier: 2,
    minResidentialTier: 2,
    educationFloor: 0,
    eligibilityShare: 0.832,
    baseWage: 26_000,
    source: occupationSource,
  },
  {
    name: 'Security Guard',
    jobTier: 2,
    minResidentialTier: 2,
    educationFloor: 42,
    eligibilityShare: 0.728,
    baseWage: 27_000,
    source: occupationSource,
  },
  {
    name: 'Receptionist',
    jobTier: 2,
    minResidentialTier: 2,
    educationFloor: 62,
    eligibilityShare: 0.624,
    baseWage: 27_500,
    source: occupationSource,
  },
  {
    name: 'Cashier',
    jobTier: 3,
    minResidentialTier: 3,
    educationFloor: 78,
    eligibilityShare: 0.56,
    baseWage: 30_100,
    source: occupationSource,
  },
  {
    name: 'Maintenance Worker',
    jobTier: 3,
    minResidentialTier: 3,
    educationFloor: 104,
    eligibilityShare: 0.476,
    baseWage: 30_900,
    source: occupationSource,
  },
  {
    name: 'Chef',
    jobTier: 4,
    minResidentialTier: 4,
    educationFloor: 113,
    eligibilityShare: 0.448,
    baseWage: 35_600,
    source: occupationSource,
  },
  {
    name: 'Nurse',
    jobTier: 4,
    minResidentialTier: 4,
    educationFloor: 141,
    eligibilityShare: 0.384,
    baseWage: 36_600,
    source: occupationSource,
  },
  {
    name: 'Teacher',
    jobTier: 4,
    minResidentialTier: 4,
    educationFloor: 176,
    eligibilityShare: 0.32,
    baseWage: 38_000,
    source: occupationSource,
  },
  {
    name: 'Doctor',
    jobTier: 5,
    minResidentialTier: 5,
    educationFloor: 207,
    eligibilityShare: 0.28,
    baseWage: 42_900,
    source: occupationSource,
  },
  {
    name: 'Office Clerk',
    jobTier: 5,
    minResidentialTier: 5,
    educationFloor: 237,
    eligibilityShare: 0.245,
    baseWage: 44_400,
    source: occupationSource,
  },
  {
    name: 'Supermarket Manager',
    jobTier: 5,
    minResidentialTier: 5,
    educationFloor: 273,
    eligibilityShare: 0.21,
    baseWage: 46_300,
    source: occupationSource,
  },
  {
    name: 'Restaurant Manager',
    jobTier: 5,
    minResidentialTier: 5,
    educationFloor: 319,
    eligibilityShare: 0.175,
    baseWage: 48_900,
    source: occupationSource,
  },
  {
    name: 'Principal',
    jobTier: 6,
    minResidentialTier: 6,
    educationFloor: 357,
    eligibilityShare: 0.15,
    baseWage: 73_400,
    source: occupationSource,
  },
  {
    name: 'Hospital Director',
    jobTier: 6,
    minResidentialTier: 6,
    educationFloor: 421,
    eligibilityShare: 0.12,
    baseWage: 96_100,
    source: occupationSource,
  },
  {
    name: 'CEO',
    jobTier: 6,
    minResidentialTier: 6,
    educationFloor: 604,
    eligibilityShare: 0.065,
    baseWage: 141_100,
    source: occupationSource,
  },
] as const satisfies readonly V0OccupationRow[];

/**
 * The v0 town's occupation catalog, frozen: the tables above with no value changed (its validity
 * and its equality with the tables are pinned by content.test.ts). Each
 * occupation's wage regime is its tier's wage type (static for tiers 1-3, dynamic above), written
 * out so that no code compares tier numbers. The raw tables stay byte-identical because the
 * canonical policy manifest records them.
 */
export const V0_OCCUPATIONS: OccupationCatalog = deepFreeze({
  occupations: occupations.map((o) => ({
    name: o.name,
    jobTier: o.jobTier,
    minResidentialTier: o.minResidentialTier,
    educationFloor: o.educationFloor,
    eligibilityShare: o.eligibilityShare,
    baseWage: o.baseWage,
    wageRegime: jobTiers.find((tier) => tier.tier === o.jobTier)!.wageType,
    source: o.source,
  })),
  jobLadder: jobTiers.map((tier) => ({
    tier: tier.tier,
    tierName: tier.tierName,
    minResidentialTier: tier.minResidentialTier,
    minEducationScore: tier.minEducationScore,
    prerequisiteCommodity: tier.prerequisiteCommodity,
    source: tier.source,
  })),
});
