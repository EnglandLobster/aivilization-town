import { validateEducationSystemPolicy, type EducationSystemPolicy } from './educationSystem';
import type { EducationInvestmentPolicy } from './education';
import { assertClinicTerms, type ClinicTerms, type MedicalTreatmentCostPolicy } from './healthcare';
import { assertValidLandValuePolicy, type LandValuePolicy } from './landValue';
import { assertValidLifestylePolicy, type LifestylePolicy } from './lifestyle';
import { assertOpenLaborPolicy, type OpenLaborPolicy } from './openLabor';
import {
  assertOccupationCatalog,
  type JobTierConfig,
  type OccupationCatalog,
} from './occupation-catalog';
import {
  assertValidStochasticIllnessPolicy,
  type PhysiologicalState,
  type ResidentialPhysiologyCap,
  type SleepDeprivationHealthDecayPolicy,
  type StochasticIllnessPolicy,
} from './physiology';
import { assertValidPublicBudgetPolicy, type PublicBudgetPolicy } from './publicBudget';
import { validateRecruitmentPolicy, type RecruitmentCyclePolicy } from './recruitment';
import {
  assertValidResidentialAssignmentPolicy,
  type ResidentialAssignmentPolicy,
} from './residence';
import {
  assertValidResidentialUpkeepPolicy,
  type ResidentialTierUpgradeCost,
  type ResidentialTierUpgradePolicy,
  type ResidentialUpkeepCost,
  type ResidentialUpkeepPolicy,
} from './residential';
import { assertValidTaxPolicy, type TaxPolicy } from './tax';
import type { PhysiologicalSafetyNetPolicy } from './welfare';

/** Where a calibrated value comes from (a paper table, a statistic, a repository choice). */
type Sourced = { readonly source: string };

export type PhysiologyTerms = {
  /** The most energy, satiety and health a body holds. */
  readonly maximum: PhysiologicalState;
  /** Per residential tier, the most a body living there holds (residential-physiology-cap-v1). */
  readonly residentialCaps: readonly (ResidentialPhysiologyCap & Sourced)[];
  /** What an hour of labor costs the body. */
  readonly laborCost: { readonly energyCostPerHour: number; readonly satietyCostPerHour: number };
  /** At or below these a body is incapacitated. */
  readonly criticalThresholds: { readonly energy: number; readonly health: number };
  /** Energy restored per second of sleep. */
  readonly sleepEnergyRecoveryPerSecond: number;
};

export type HealthcareTerms = {
  /** Health restored per second of treatment. */
  readonly healthRecoveryPerSecond: number;
  readonly treatmentCost: MedicalTreatmentCostPolicy & Sourced;
  /** town-clinic-v1: care at a staffed clinic, its fee into the treasury. Absent: legacy care. */
  readonly clinic?: ClinicTerms;
};

/** What time does to bodies and homes: deprivation, illness, upkeep, land value, the safety net. */
export type SurvivalTerms = {
  readonly sleepDeprivation: SleepDeprivationHealthDecayPolicy & Sourced;
  readonly stochasticIllness: Extract<StochasticIllnessPolicy, { readonly policyVersion: string }> &
    Sourced;
  readonly residentialUpkeep: Omit<ResidentialUpkeepPolicy, 'policyVersion' | 'costs'> & {
    readonly policyVersion: string;
    readonly costs: readonly (ResidentialUpkeepCost & Sourced)[];
  };
  readonly landValue: LandValuePolicy;
  /** Includes the essential basket granted to a body in persistent distress (goods by name). */
  readonly physiologicalSafetyNet: PhysiologicalSafetyNetPolicy & Sourced;
};

export type EducationTerms = {
  /** The direct cost of an hour of study (goods by name). */
  readonly investment: EducationInvestmentPolicy & { readonly policyVersion: string } & Sourced;
  readonly system: EducationSystemPolicy;
};

/** How wages move: the price index for static wages, the knowledge premium for dynamic ones. */
export type WageTerms = {
  readonly policyVersion: string;
  /** Dynamic wages: knowledge premium = 1 + effective knowledge threshold × this. */
  readonly knowledgePremiumPerEducationPoint: number;
  readonly shortTermAdjustment: number;
  readonly maxShortTermAdjustment: number;
  /** What a wage uses before any price index is recorded. */
  readonly missingMarketPriceIndexStrategy: 'error' | 'neutral';
  readonly source: string;
};

export type ApplicationQuotaTerms = {
  readonly policyVersion: string;
  /** Applications allowed per cycle, indexed by residential tier - 1. */
  readonly quotaByResidentialTier: readonly number[];
  readonly source: string;
};

export type RecruitmentCycleTerms = RecruitmentCyclePolicy & {
  readonly matchingStrategy: 'applicant-proposing-stable';
  readonly source: string;
};

export type JobApplicationTerms = {
  readonly applicationQuota: ApplicationQuotaTerms;
  readonly recruitmentCycle: RecruitmentCycleTerms;
};

/**
 * canonical-residential-upgrade-v1: moving up into tier t costs t × `currencyCostPerTargetTier`,
 * the job ladder's education minimum for tier t, and one unit of its prerequisite good. A town with
 * no job ladder has nothing to upgrade into.
 */
export type ResidentialUpgradeTerms = {
  readonly maxResidentialTier: number;
  readonly currencyCostPerTargetTier: number;
  /**
   * Optional explicit tier upgrade costs decoupled from the occupation `jobLadder`. When present,
   * `residentialTierUpgradePolicy` uses these costs directly instead of deriving from `jobLadder`.
   */
  readonly costs?: readonly ResidentialTierUpgradeCost[];
  /**
   * Optional per-tier sleep energy recovery multipliers (keyed by residential tier, e.g.
   * `{ 1: 1, 2: 1.08, 3: 1.16, 4: 1.24 }`). Absent keeps 1x recovery across all tiers.
   */
  readonly sleepRecoveryMultipliers?: Readonly<Record<number, number>>;
};

export type HousingTerms = {
  readonly assignment: ResidentialAssignmentPolicy & Sourced;
  readonly upgrade: ResidentialUpgradeTerms;
};

/**
 * The society part of a town definition: its occupations, what bodies need and can take, how
 * people learn, earn, are taxed and housed, and what the public budget pays for.
 */
export type SocietyTerms = {
  readonly occupations: OccupationCatalog;
  readonly physiology: PhysiologyTerms;
  readonly survival: SurvivalTerms;
  readonly healthcare: HealthcareTerms;
  readonly education: EducationTerms;
  readonly wage: WageTerms;
  readonly jobApplication: JobApplicationTerms;
  readonly tax: TaxPolicy;
  readonly lifestyle: LifestylePolicy;
  readonly housing: HousingTerms;
  readonly publicBudget: PublicBudgetPolicy;
  /**
   * open-labor-v1's calibration: the one public application limit everyone has. Absent: a town of
   * this definition cannot enable open labor.
   */
  readonly openLabor?: OpenLaborPolicy;
};

/**
 * The residential upgrade costs `terms` give: explicit `terms.costs` when defined (decoupled from
 * the occupation catalog), otherwise derived from `jobLadder` (none without a ladder).
 */
export function residentialTierUpgradePolicy(
  terms: ResidentialUpgradeTerms,
  jobLadder: readonly JobTierConfig[] | undefined,
): ResidentialTierUpgradePolicy {
  if (terms.costs !== undefined) {
    return {
      maxResidentialTier: terms.maxResidentialTier,
      costs: terms.costs.map((cost) => ({
        targetResidentialTier: cost.targetResidentialTier,
        ...(cost.currencyCost === undefined ? {} : { currencyCost: cost.currencyCost }),
        ...(cost.minEducationScore === undefined
          ? {}
          : { minEducationScore: cost.minEducationScore }),
        ...(cost.inventoryCosts === undefined
          ? {}
          : { inventoryCosts: { ...cost.inventoryCosts } }),
      })),
    };
  }
  return {
    maxResidentialTier: terms.maxResidentialTier,
    costs: (jobLadder ?? [])
      .filter((tier) => tier.tier > 1)
      .map((tier) => ({
        targetResidentialTier: tier.tier,
        currencyCost: tier.tier * terms.currencyCostPerTargetTier,
        minEducationScore: tier.minEducationScore,
        ...(tier.prerequisiteCommodity === null
          ? {}
          : { inventoryCosts: { [tier.prerequisiteCommodity]: 1 } }),
      })),
  };
}

/**
 * Shape and ranges of the society terms, by the parts' own validators where they exist. Goods
 * named here (safety-net basket, study inventory, job-ladder prerequisites) are checked against the
 * town's goods by the town definition, which knows both. Throws `invalid-society-terms:<detail>`
 * or the part validator's error.
 */
export function assertSocietyTerms(terms: SocietyTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-society-terms:${detail}`);
  };
  const atLeast = (min: number, value: number, detail: string) => {
    if (!Number.isFinite(value) || value < min) fail(detail);
  };
  const positive = (value: number, detail: string) => {
    if (!Number.isFinite(value) || value <= 0) fail(detail);
  };
  const sourced = (value: Sourced, detail: string) => {
    if (typeof value.source !== 'string') fail(`${detail}:source`);
  };
  const goodsQuantities = (goods: Readonly<Record<string, number>>, detail: string) => {
    for (const [name, quantity] of Object.entries(goods))
      if (name.trim() === '' || !Number.isFinite(quantity) || quantity < 0) fail(detail);
  };

  assertOccupationCatalog(terms.occupations);

  const { physiology } = terms;
  for (const axis of ['energy', 'satiety', 'health'] as const)
    positive(physiology.maximum[axis], `physiology-maximum:${axis}`);
  for (const cap of physiology.residentialCaps) {
    if (!Number.isSafeInteger(cap.residentialTier) || cap.residentialTier < 1)
      fail('physiology-residential-cap-tier');
    for (const max of [cap.maxEnergy, cap.maxSatiety, cap.maxHealth])
      positive(max, `physiology-residential-cap:${cap.residentialTier}`);
    sourced(cap, `physiology-residential-cap:${cap.residentialTier}`);
  }
  atLeast(0, physiology.laborCost.energyCostPerHour, 'physiology-labor-cost');
  atLeast(0, physiology.laborCost.satietyCostPerHour, 'physiology-labor-cost');
  atLeast(0, physiology.criticalThresholds.energy, 'physiology-critical-threshold');
  atLeast(0, physiology.criticalThresholds.health, 'physiology-critical-threshold');
  positive(physiology.sleepEnergyRecoveryPerSecond, 'physiology-sleep-recovery');

  const { survival } = terms;
  atLeast(0, survival.sleepDeprivation.energyThreshold, 'survival-sleep-deprivation');
  atLeast(0, survival.sleepDeprivation.healthDecayPerSecond, 'survival-sleep-deprivation');
  atLeast(0, survival.sleepDeprivation.minHealth, 'survival-sleep-deprivation');
  sourced(survival.sleepDeprivation, 'survival-sleep-deprivation');
  assertValidStochasticIllnessPolicy(survival.stochasticIllness);
  sourced(survival.stochasticIllness, 'survival-stochastic-illness');
  assertValidResidentialUpkeepPolicy(survival.residentialUpkeep);
  for (const cost of survival.residentialUpkeep.costs)
    sourced(cost, `survival-residential-upkeep:${cost.residentialTier}`);
  assertValidLandValuePolicy(survival.landValue);
  const safetyNet = survival.physiologicalSafetyNet;
  if (safetyNet.policyVersion.trim() === '') fail('survival-safety-net-version');
  for (const axis of ['energy', 'satiety', 'health'] as const)
    atLeast(0, safetyNet.criticalThresholds[axis], 'survival-safety-net-threshold');
  atLeast(0, safetyNet.persistenceDurationMs, 'survival-safety-net-persistence');
  atLeast(0, safetyNet.grantCooldownMs, 'survival-safety-net-cooldown');
  goodsQuantities(safetyNet.essentialInventoryTargets, 'survival-safety-net-basket');
  sourced(safetyNet, 'survival-safety-net');

  atLeast(0, terms.healthcare.healthRecoveryPerSecond, 'healthcare-recovery');
  atLeast(0, terms.healthcare.treatmentCost.currencyCostPerSecond, 'healthcare-treatment-cost');
  sourced(terms.healthcare.treatmentCost, 'healthcare-treatment-cost');
  if (terms.healthcare.clinic !== undefined) assertClinicTerms(terms.healthcare.clinic);

  const { investment } = terms.education;
  if (investment.policyVersion.trim() === '') fail('education-investment-version');
  atLeast(0, investment.currencyCostPerHour, 'education-investment-cost');
  goodsQuantities(investment.inventoryCostsPerHour, 'education-investment-inventory');
  sourced(investment, 'education-investment');
  validateEducationSystemPolicy(terms.education.system);

  const { wage } = terms;
  if (wage.policyVersion.trim() === '') fail('wage-version');
  atLeast(0, wage.knowledgePremiumPerEducationPoint, 'wage-knowledge-premium');
  if (!Number.isFinite(wage.shortTermAdjustment)) fail('wage-short-term-adjustment');
  atLeast(0, wage.maxShortTermAdjustment, 'wage-max-short-term-adjustment');
  if (!['error', 'neutral'].includes(wage.missingMarketPriceIndexStrategy))
    fail('wage-missing-price-index-strategy');
  sourced(wage, 'wage');

  const { applicationQuota, recruitmentCycle } = terms.jobApplication;
  if (applicationQuota.policyVersion.trim() === '') fail('application-quota-version');
  for (const quota of applicationQuota.quotaByResidentialTier)
    if (!Number.isSafeInteger(quota) || quota < 0) fail('application-quota');
  sourced(applicationQuota, 'application-quota');
  validateRecruitmentPolicy(recruitmentCycle);
  if (recruitmentCycle.matchingStrategy !== 'applicant-proposing-stable')
    fail('recruitment-matching-strategy');
  sourced(recruitmentCycle, 'recruitment-cycle');

  assertValidTaxPolicy(terms.tax);
  assertValidLifestylePolicy(terms.lifestyle);

  assertValidResidentialAssignmentPolicy(terms.housing.assignment);
  sourced(terms.housing.assignment, 'housing-assignment');
  const { upgrade } = terms.housing;
  if (!Number.isSafeInteger(upgrade.maxResidentialTier) || upgrade.maxResidentialTier < 1)
    fail('housing-upgrade-max-tier');
  atLeast(0, upgrade.currencyCostPerTargetTier, 'housing-upgrade-cost');
  if (upgrade.costs !== undefined) {
    for (const cost of upgrade.costs) {
      if (
        !Number.isSafeInteger(cost.targetResidentialTier) ||
        cost.targetResidentialTier < 2 ||
        cost.targetResidentialTier > upgrade.maxResidentialTier
      )
        fail('housing-upgrade-cost-tier');
      if (cost.currencyCost !== undefined)
        atLeast(0, cost.currencyCost, `housing-upgrade-currency:${cost.targetResidentialTier}`);
      if (cost.minEducationScore !== undefined)
        atLeast(
          0,
          cost.minEducationScore,
          `housing-upgrade-education:${cost.targetResidentialTier}`,
        );
      if (cost.inventoryCosts !== undefined)
        goodsQuantities(
          cost.inventoryCosts,
          `housing-upgrade-inventory:${cost.targetResidentialTier}`,
        );
    }
  }
  if (upgrade.sleepRecoveryMultipliers !== undefined) {
    for (const [tierKey, multiplier] of Object.entries(upgrade.sleepRecoveryMultipliers)) {
      const tier = Number(tierKey);
      if (!Number.isSafeInteger(tier) || tier < 1) fail('housing-sleep-multiplier-tier');
      positive(multiplier, `housing-sleep-multiplier:${tierKey}`);
    }
  }

  assertValidPublicBudgetPolicy(terms.publicBudget);

  if (terms.openLabor !== undefined) {
    try {
      assertOpenLaborPolicy(terms.openLabor);
    } catch {
      fail('open-labor');
    }
  }
}
