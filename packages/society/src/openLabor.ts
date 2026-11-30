import { jobTiers, occupations } from '@aivilization/content';
import { PUBLIC_EMPLOYMENT_POLICY, assertPublicEmploymentTerms } from './publicEmployment';
import type { PublicEmploymentTerms } from './publicEmployment';
import type { RecruitmentCyclePolicy } from './recruitment';
import type { ResidentialTierUpgradePolicy } from './residential';

/**
 * open-labor-v1: nobody is kept out of a job or a home by housing tier, education or rank. Who works
 * where is decided by the people involved (a firm takes whoever joins its posting and may let them
 * go; public openings go to whoever applied first); differences between people stay in costs and
 * results. The public terms seeded here remain an ordinary public institution residents can amend.
 */
export const OPEN_LABOR_POLICY = {
  version: 'open-labor-v1',
  /** The same number of public job applications for everyone in each recruitment cycle (a day). */
  publicApplicationsPerCycle: 3,
} as const;
export type OpenLaborPolicy = {
  readonly version: typeof OPEN_LABOR_POLICY.version;
  readonly publicApplicationsPerCycle: number;
};

export function assertOpenLaborPolicy(p: OpenLaborPolicy): void {
  if (
    !p ||
    typeof p !== 'object' ||
    Object.keys(p).length !== 2 ||
    p.version !== OPEN_LABOR_POLICY.version ||
    !Number.isSafeInteger(p.publicApplicationsPerCycle) ||
    p.publicApplicationsPerCycle < 1 ||
    p.publicApplicationsPerCycle > PUBLIC_EMPLOYMENT_POLICY.maxQuota
  )
    throw Error('invalid-open-labor-policy');
}

/**
 * Initial public employment terms under open-labor-v1: no housing tier (1 is every resident), no
 * education floor or population quantile (share 1), one flat application limit, filled in order of
 * application. Capacity and each occupation's prerequisite good (a cost, consumed on applying) are
 * those of the scenario.
 */
export function openPublicEmploymentTerms(
  policy: OpenLaborPolicy,
  cycle: RecruitmentCyclePolicy,
): PublicEmploymentTerms {
  assertOpenLaborPolicy(policy);
  const t: PublicEmploymentTerms = {
    occupations: occupations.map((o) => ({
      occupationName: o.name,
      minimumResidentialTier: 1,
      educationFloor: 0,
      eligibilityShare: 1,
      prerequisiteCommodity: jobTiers.find((t) => t.tier === o.jobTier)!.prerequisiteCommodity,
    })),
    quotaByResidentialTier: [policy.publicApplicationsPerCycle],
    ranking: ['submitted'],
    defaultOccupationCapacity: cycle.defaultOccupationCapacity,
    occupationCapacityOverrides: { ...cycle.occupationCapacityOverrides },
  };
  assertPublicEmploymentTerms(t);
  return t;
}

/** Housing upgrades keep their price and goods; the education minimum is removed. */
export function openHousingUpgrade(p: ResidentialTierUpgradePolicy): ResidentialTierUpgradePolicy {
  return {
    ...p,
    costs: p.costs.map((c) =>
      c.minEducationScore === undefined ? c : { ...c, minEducationScore: 0 },
    ),
  };
}
