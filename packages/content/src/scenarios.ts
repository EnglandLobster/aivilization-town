import {
  asAgentId,
  type AgentId,
  type LocationId,
  type SimulationClock,
} from '@aivilization/sim-core';
import {
  TOWN_SERVICE_QUALITY_POLICY_VERSION,
  type ApplicationQuotaTerms,
  type JobApplicationTerms,
  type RecruitmentCycleTerms,
  type WageTerms,
} from '@aivilization/society';
import { townLocations, type TownLocationConfig } from './locations';

export type MbtiType =
  | 'INTJ'
  | 'INTP'
  | 'ENTJ'
  | 'ENTP'
  | 'INFJ'
  | 'INFP'
  | 'ENFJ'
  | 'ENFP'
  | 'ISTJ'
  | 'ISFJ'
  | 'ESTJ'
  | 'ESFJ'
  | 'ISTP'
  | 'ISFP'
  | 'ESTP'
  | 'ESFP';

export type ScenarioPhysiologySeed = {
  readonly energy: number;
  readonly satiety: number;
  readonly health: number;
};

export type ScenarioResidentialPhysiologyCapConfig = {
  readonly residentialTier: number;
  readonly maxEnergy: number;
  readonly maxSatiety: number;
  readonly maxHealth: number;
  readonly source: string;
};

export type ScenarioSleepDeprivationPolicyConfig = {
  readonly energyThreshold: number;
  readonly healthDecayPerSecond: number;
  readonly minHealth: number;
  readonly source: string;
};

type ScenarioStochasticIllnessPolicyParameters = {
  readonly illnessProbabilityPercentPerHour: number;
  readonly healthDamage: number;
  readonly minHealth: number;
  readonly source: string;
};

export type ScenarioStochasticIllnessPolicyConfig = ScenarioStochasticIllnessPolicyParameters &
  (
    | {
        readonly policyVersion: string;
        readonly settlementCadenceMs: number;
      }
    | {
        readonly policyVersion?: never;
        readonly settlementCadenceMs?: never;
      }
  );

export type ScenarioStarvationHealthDecayPolicyConfig = {
  readonly policyVersion: string;
  readonly settlementCadenceMs: number;
  readonly dayLengthMs: number;
  readonly satietyThreshold: number;
  readonly healthDecayPerHourAtZeroSatiety: number;
  readonly minHealth: number;
  readonly deathHealthThreshold: number;
  readonly source: string;
};

export type ScenarioTownGovernancePolicyConfig = {
  readonly policyVersion: string;
  readonly allowedBudgetServices: readonly string[];
  readonly maximumAllocationPerCadence: number;
  readonly maximumTreasuryReserve: number;
  readonly maximumSubsidyBalanceFloor: number;
  readonly maximumSubsidyPerCadence: number;
  readonly source: string;
};

export type ScenarioTownBulletinPolicyConfig = {
  readonly policyVersion: string;
  readonly highPriorityIntentionPriority: number;
  readonly highPriorityReactionWindowMs: number;
  readonly source: string;
};

export type ScenarioSocialMattersPolicyConfig = {
  readonly policyVersion: string;
  readonly defaultExpiryMs: number;
  readonly source: string;
};

export type ScenarioResidentialAssignmentPolicyConfig = {
  readonly policyVersion: string;
  readonly arrivalSelection: 'most-vacancies-then-location-id';
  readonly source: string;
};

export type ScenarioCollectiveActionPolicyConfig = {
  readonly policyVersion: string;
  readonly petitionSignatureThreshold: number;
  readonly petitionExpiryMs: number;
  readonly source: string;
};

export type ScenarioIncomeTaxBracketConfig = {
  // Inclusive upper bound of the single wage payment this bracket covers;
  // null marks the top (uncapped) bracket.
  readonly upToAmount: number | null;
  readonly rate: number;
};

export type ScenarioTaxPolicyConfig = {
  readonly policyVersion: string;
  readonly neutralRate: number;
  readonly incomeTaxBrackets: readonly ScenarioIncomeTaxBracketConfig[];
  readonly tradeTaxRate: number;
  /** Optional flat rate (0..1) on enterprise dividend payouts, credited to the treasury. */
  readonly dividendTaxRate?: number;
  readonly source: string;
};

export type ScenarioCreditPolicyConfig = {
  readonly policyVersion: string;
  readonly depositDailyInterestRate: number;
  readonly loanDailyInterestRate: number;
  readonly loanTermDays: number;
  /** Simulation ms per credit accrual "day" boundary. */
  readonly accrualCadenceMs: number;
  readonly reserveRatio: number;
  readonly maxLoansPerAgent: number;
  readonly graceMissedPayments: number;
  readonly baseLoanLimit: number;
  readonly creditLimitRepaidBonusRatio: number;
  readonly creditLimitDefaultPenaltyRatio: number;
  readonly creditLimitMinMultiplier: number;
  readonly creditLimitMaxMultiplier: number;
  readonly source: string;
};

export type ScenarioExternalTradePolicyConfig = {
  readonly policyVersion: string;
  /** Fraction of the rolling per-commodity net-export balance decayed per cadence. */
  readonly balanceDecayRatioPerCadence: number;
  /** Simulation ms per balance-decay cadence boundary. */
  readonly cadenceMs: number;
  /** Maximum relative external-price impact once the √balance term saturates. */
  readonly priceImpactRatio: number;
  /** Normalization scale of the √|balance| impact term. */
  readonly balanceScale: number;
  readonly source: string;
};

export type ScenarioLifestylePolicyConfig = {
  readonly policyVersion: string;
  // Strictly increasing net-worth ceilings, exactly 3 entries:
  // below [0] struggling, below [1] stable, below [2] comfortable, else affluent.
  readonly netWorthBoundaries: readonly [number, number, number];
  readonly strugglingNonSurvivalSpendCapRatio: number;
  // Optional wellbeing modulation range for the spend cap (final value
  // clamped to [0, 1] by the evaluator); omitted keeps the static ratio.
  readonly wellbeingSpendCapMultiplierRange?: readonly [number, number];
  readonly source: string;
};

export type ScenarioResidentialUpkeepCostConfig = {
  readonly residentialTier: number;
  readonly currencyCostPerHour: number;
  readonly source: string;
};

export type ScenarioResidentialUpkeepPolicyConfig = {
  /**
   * Policy version recorded in the manifest. Absent marks legacy v1 flat
   * per-tier pricing; v2 adds the regional land value term.
   */
  readonly policyVersion?: string;
  readonly costs: readonly ScenarioResidentialUpkeepCostConfig[];
  /**
   * Hours of unpaid upkeep (at the current tier rate) that may accumulate before
   * a forced one-tier downgrade. Omit to disable downgrade consequences.
   */
  readonly arrearsDowngradeThresholdHours?: number;
  /**
   * Optional coefficient converting the agent's regional land value index into
   * an additional per-hour upkeep charge. Omit to keep flat v1 pricing.
   */
  readonly landValueCoefficientPerHour?: number;
};

export type ScenarioLandValuePolicyConfig = {
  readonly policyVersion: string;
  /** Simulation milliseconds between land value re-evaluations. */
  readonly updateCadenceMs: number;
  /** Base index every region starts from and decays toward. */
  readonly baseline: number;
  /** Weight on sqrt(regional agent count). */
  readonly populationWeight: number;
  /** Weight on log1p(regional market liquidity). */
  readonly liquidityWeight: number;
  /** Lerp factor toward the raw target per cadence, in (0, 1]. */
  readonly smoothingFactor: number;
  /** Inclusive clamp bounds for the index. */
  readonly minIndex: number;
  readonly maxIndex: number;
  readonly source: string;
  /**
   * W4.F (W3 soak P1-1): `domestic-cash` reads residents' cash by region instead of outside AMM
   * reserves. Absent: the legacy AMM reading (every definition before metro-v4).
   */
  readonly liquiditySource?: 'amm-pools' | 'domestic-cash';
};

export type ScenarioPhysiologicalSafetyNetPolicyConfig = {
  readonly policyVersion: string;
  readonly criticalThresholds: ScenarioPhysiologySeed;
  readonly persistenceDurationMs: number;
  readonly grantCooldownMs: number;
  readonly essentialInventoryTargets: ScenarioInventorySeed;
  readonly source: string;
};

export type ScenarioMedicalTreatmentCostConfig = {
  readonly currencyCostPerSecond: number;
  readonly source: string;
};

export type ScenarioEducationInvestmentPolicyConfig = {
  readonly policyVersion: string;
  readonly currencyCostPerHour: number;
  readonly inventoryCostsPerHour: ScenarioInventorySeed;
  readonly source: string;
};

export type ScenarioEducationSystemPolicyConfig = {
  readonly policyVersion: string;
  /** false falls every consumer back to the legacy continuous-score semantics. */
  readonly enabled: boolean;
  /** Score thresholds to advance into levels 1..5 (strictly increasing). */
  readonly levelScoreThresholds: readonly [number, number, number, number, number];
  /**
   * Points one hour of class is worth in a town where studying takes its time. It belongs with the
   * thresholds: together they say how long each school takes. Absent in the paper-era town, whose
   * study command carries its own rate.
   */
  readonly scorePerStudyHour?: number;
  /** Levels financed by the treasury (nine-year compulsory education). */
  readonly compulsoryLevels: readonly number[];
  /** Tuition per study hour indexed by level; compulsory levels are reimbursed at this rate. */
  readonly levelTuitionPerHour: Readonly<Record<string, number>>;
  /** Efficiency multiplier applied to study while employed (0 < ratio <= 1). */
  readonly employedStudyEfficiencyRatio: number;
  /** Exam-release cadence: one admission cycle settles per crossed boundary. */
  readonly examCycleDurationMs: number;
  /** Admission quota per exam-gated target level ('3'/'4'/'5'), each in [0, 1]. */
  readonly admissionQuotaByLevel: Readonly<Record<string, number>>;
  /** Share of 中考 admittees tracked into the vocational school (中职), in [0, 1]. */
  readonly vocationalTrackShare: number;
  /**
   * Education-score bonus for vocational-track (中职, level 3) applicants to
   * skilled-manual occupations, keyed by job tier.
   */
  readonly vocationalTrackJobTierBonus: Readonly<Record<string, number>>;
  /** Optional cap on cumulative exam attempts per agent; omitted allows retakes. */
  readonly maxExamAttempts?: number;
  /**
   * Optional wellbeing exam-score bonus (active only when the run also
   * carries a town-wellbeing policy): submissions snapshot a
   * wellbeing-adjusted ranking score, linear in (wellbeing − 50)/50 clamped
   * to ±maxBonus. Omitted keeps ranking on the raw score.
   */
  readonly wellbeingExamScoreBonus?: {
    readonly maxBonus: number;
  };
  readonly source: string;
};

export type ScenarioProductionEfficiencyPhysiologyCapConfig = {
  readonly residentialTier: number;
  readonly maxEnergy: number;
  readonly maxSatiety: number;
  readonly maxHealth: number;
};

export type ScenarioProductionEfficiencyPhysiologyCapPolicyConfig = {
  readonly caps: readonly ScenarioProductionEfficiencyPhysiologyCapConfig[];
};

export type ScenarioProductionEfficiencyPolicyConfig = {
  readonly minEfficiency: number;
  readonly educationScoreForMaxEfficiency: number;
  /**
   * Per-level multiplier applied to the education efficiency factor
   * (education-system-v4), indexed by discrete education level 0..5. Only
   * applies when the caller supplies the agent's education level; legacy
   * continuous-score runs omit the level and keep the un-multiplied factor.
   */
  readonly educationLevelMultipliers: readonly number[];
  readonly physiologyCaps: ScenarioProductionEfficiencyPhysiologyCapPolicyConfig;
  readonly residentialTierForMaxEfficiency: number;
  readonly source: string;
};

export type ScenarioSurvivalTimePolicyDefaults = {
  readonly sleepDeprivation: ScenarioSleepDeprivationPolicyConfig;
  readonly starvation: ScenarioStarvationHealthDecayPolicyConfig;
  readonly stochasticIllness: ScenarioStochasticIllnessPolicyConfig;
  readonly residentialUpkeep: ScenarioResidentialUpkeepPolicyConfig;
  readonly physiologicalSafetyNet: ScenarioPhysiologicalSafetyNetPolicyConfig;
  readonly landValue: ScenarioLandValuePolicyConfig;
};

export type ScenarioHealthcarePolicyDefaults = {
  readonly seeDoctorTreatmentCost: ScenarioMedicalTreatmentCostConfig;
};

export type ScenarioEducationPolicyDefaults = {
  readonly studyInvestment: ScenarioEducationInvestmentPolicyConfig;
  readonly educationSystem: ScenarioEducationSystemPolicyConfig;
};

/** The wage and job-application terms are society's (`WageTerms`, `JobApplicationTerms`). */
export type ScenarioWagePolicyDefaults = WageTerms;
export type ScenarioJobApplicationPolicyDefaults = JobApplicationTerms;

export type ScenarioProductionPolicyDefaults = {
  readonly productionEfficiency: ScenarioProductionEfficiencyPolicyConfig;
};

export type ScenarioInventorySeed = Readonly<Record<string, number>>;

export type ScenarioAgentProfileSeed = {
  readonly personality: {
    readonly mbti: MbtiType;
  };
  readonly source: string;
};

export type ScenarioAgentSeed = {
  readonly agentId: AgentId;
  readonly displayName: string;
  readonly profile: ScenarioAgentProfileSeed;
  readonly physiology: ScenarioPhysiologySeed;
  readonly educationScore: number;
  readonly balance: number;
  readonly residentialTier: number;
  readonly job: string | null;
  readonly inventory: ScenarioInventorySeed;
  readonly locationId: LocationId | null;
  /** Durable home assignment; distinct from the Agent's current physical location. */
  readonly residenceLocationId?: LocationId | null;
  readonly source: string;
  readonly tags: readonly string[];
};

export type ScenarioMarketPoolSeed = {
  readonly commodity: string;
  readonly commodityReserve: number;
  readonly currencyReserve: number;
  readonly source: string;
  /**
   * Optional regional market this seed belongs to. When the regional-markets
   * switch is enabled, each region gets its own AMM pool per commodity so prices
   * can diverge across the town. Omitted means the global/single-region pool and
   * preserves the legacy seed shape.
   */
  readonly regionId?: string;
};

export type AivilizationScenarioDefaults = {
  readonly maxPhysiology: ScenarioPhysiologySeed;
  readonly ablationInitialPhysiology: ScenarioPhysiologySeed;
  readonly publicTimeScale: number;
  readonly ablationTimeScale: number;
  readonly ablationCohortSize: number;
  readonly agentsPerMbtiType: number;
  readonly mbtiTypes: readonly MbtiType[];
  readonly sources: {
    readonly profileExample: string;
    readonly ablationSetup: string;
    readonly defaultClock: string;
  };
};

export type ScenarioPreset = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly clock: SimulationClock;
  readonly timeScale: number;
  readonly locations: readonly TownLocationConfig[];
  readonly agentSeeds: readonly ScenarioAgentSeed[];
  readonly source: string;
};

export type CreateAivilizationAblationAgentSeedsInput = {
  readonly idPrefix?: string;
  readonly startingIndex?: number;
  readonly locationId?: LocationId | null;
  readonly residenceLocationId?: LocationId | null;
  readonly residentialTier?: number;
  readonly source?: string;
};

const profileExampleSource = 'AIvilization v0 Appendix A Table 6';
const ablationSetupSource = 'AIvilization v0 Section 5.1 Experimental Setup';
/**
 * Citations the canonical scenario generators (worker `scenarioPopulation.ts`) record on the agent
 * and market seeds they make from this content.
 */
export const aivilizationScenarioSources = {
  profileExample: profileExampleSource,
  activityTrade:
    'AIvilization v0 Appendix B Table 8 trade excludes Gold Apple; reserves supplied by scenario caller',
  runtimeScaleProfile:
    'AIvilization v0 backend runtime scale profile for 25/100/1000 agent town modes',
} as const;
const residentialPhysiologyCapSource =
  'AIvilization v0 Section 3.1.1 residential-tier physiology bounds; Appendix A Table 6 shows tier 5 uses 500 caps';
const survivalTimePolicySource =
  'AIvilization v0 Section 3.1.1 survival constraints and Section 3.2 labor-consumption feedback default runtime tuning';
const starvationHealthDecayPolicySource =
  'Survival pressure; starvation-health-decay-v2 converts sustained satiety deficit into deterministic health loss and death on its own cadence so survival outcomes depend on food access rather than action validity alone';
const physiologicalSafetyNetPolicySource =
  'AIvilization v0 Section 3.1.1 requires essential subsidies after persistent low physiology; physiological-safety-net-v1 thresholds, persistence, cooldown, and inventory targets are repository policy decisions because the paper does not specify them';
const healthcarePolicySource =
  'AIvilization v0 Section 3.1.1 healthcare recovery action and resource-constrained survival default runtime tuning';
const educationInvestmentPolicySource =
  'AIvilization v0 Section 3.2.1 requires resource-consuming education; education-investment-v1 is a repository policy decision because the paper does not specify cost rates';
const educationSystemPolicySource =
  'Town education system; education-system-v4 discrete levels, the nine-year compulsory stage (levels 1-2), level thresholds and tuition rates, the employed-study efficiency penalty, the exam-release parameters (cycle cadence, per-level admission quotas, vocational track share), and the vocational-track job-tier education bonus are repository policy decisions because the paper models education as a continuous score';
const wagePolicySource =
  'AIvilization v0 Section 3.2.4 defines static and dynamic wage regimes; wage-regime-v1 is a repository policy decision because the paper does not specify Phi or the short-term shock process';
const jobApplicationPolicySource =
  'AIvilization v0 Section 3.2.3 Equation 13 requires a non-negative, bounded, non-decreasing Nmax(R); application-quota-v1 is a repository policy decision because the paper does not specify tier values';
const recruitmentCyclePolicySource =
  'AIvilization v0 Section 3.2.3 requires recruitment cycles and competitive scarcity; recruitment-cycle-v1 is a repository policy decision because the paper does not specify cadence, capacity, ranking tie-breaks, or matching strategy';
const productionPolicySource =
  'AIvilization v0 Section 3.1.1 productive efficiency G(S,E,J,R,H) and Section 3.2.1 education score default runtime tuning';
const townGovernancePolicySource =
  'Town governance command surface; town-governance-v1 authorization, revision, petition-consumption, and governable policy bounds are repository policy decisions benchmarked against CS2 fiscal controls';
const townBulletinPolicySource =
  'Town bulletin board; town-bulletin-v1 priority and preemption parameters are repository policy decisions because the paper does not model bulletin boards';
const socialMattersPolicySource =
  'Social matters state machine; social-matters-v1 lifecycle and expiry parameters are repository policy decisions because the paper does not model social matters';
const residentialAssignmentPolicySource =
  'Residential assignment; residential-assignment-v1 separates durable home occupancy from physical presence and serializes vacancy claims on the town authority';
const collectiveActionPolicySource =
  'Collective action; collective-action-v1 petition threshold and expiry are repository policy decisions (AI-native mechanism with no CS2 counterpart), because the paper does not model collective action';
const taxPolicySource =
  'Town public finance; tax-regime-v2 brackets, the CS2-convention 10% neutral rate, the trade tax rate, and the dividend tax rate are repository policy decisions because the paper does not model taxation';
const lifestylePolicySource =
  'Town wealth-tiered consumption; lifestyle-v1 net-worth boundaries and the struggling-tier non-survival spend cap are repository policy decisions because the paper does not model wealth-tiered consumption (benchmarked against the CS2 consumption multiplier 0.3+10*smoothstep(wealth))';
const creditPolicySource =
  'Town banking and credit; credit-v1 rates, reserve ratio, amortized loan term, missed-payment grace, and the history-scaled credit-limit schedule are repository policy decisions because the paper does not model banking';
const externalTradePolicySource =
  'Town external trade; external-trade-v1 balance decay, saturating sqrt-balance price impact, and balance scale are repository policy decisions benchmarked against the CS2 TradeSystem rolling trade balance with 1% decay and sqrt|balance| trade cost (TradeSystem.cs:344-364), because the paper does not model external trade';

export const aivilizationScenarioDefaults = {
  maxPhysiology: { energy: 500, satiety: 500, health: 500 },
  ablationInitialPhysiology: { energy: 60, satiety: 60, health: 60 },
  publicTimeScale: 7,
  ablationTimeScale: 35,
  ablationCohortSize: 80,
  agentsPerMbtiType: 5,
  mbtiTypes: [
    'INTJ',
    'INTP',
    'ENTJ',
    'ENTP',
    'INFJ',
    'INFP',
    'ENFJ',
    'ENFP',
    'ISTJ',
    'ISFJ',
    'ESTJ',
    'ESFJ',
    'ISTP',
    'ISFP',
    'ESTP',
    'ESFP',
  ],
  sources: {
    profileExample: profileExampleSource,
    ablationSetup: ablationSetupSource,
    defaultClock: 'AIvilization v0 Section 4.1 and Section 5.1 accelerated clock settings',
  },
} as const satisfies AivilizationScenarioDefaults;

export const aivilizationResidentialPhysiologyCaps = [
  {
    residentialTier: 1,
    maxEnergy: 100,
    maxSatiety: 100,
    maxHealth: 100,
    source: residentialPhysiologyCapSource,
  },
  {
    residentialTier: 2,
    maxEnergy: 200,
    maxSatiety: 200,
    maxHealth: 200,
    source: residentialPhysiologyCapSource,
  },
  {
    residentialTier: 3,
    maxEnergy: 300,
    maxSatiety: 300,
    maxHealth: 300,
    source: residentialPhysiologyCapSource,
  },
  {
    residentialTier: 4,
    maxEnergy: 400,
    maxSatiety: 400,
    maxHealth: 400,
    source: residentialPhysiologyCapSource,
  },
  {
    residentialTier: 5,
    maxEnergy: 500,
    maxSatiety: 500,
    maxHealth: 500,
    source: residentialPhysiologyCapSource,
  },
  {
    residentialTier: 6,
    maxEnergy: 500,
    maxSatiety: 500,
    maxHealth: 500,
    source: residentialPhysiologyCapSource,
  },
] as const satisfies readonly ScenarioResidentialPhysiologyCapConfig[];

export const RESIDENTIAL_UPKEEP_POLICY_VERSION = 'residential-upkeep-v2';
export const LAND_VALUE_POLICY_VERSION = 'land-value-v1';

export const aivilizationSurvivalTimePolicyDefaults = {
  sleepDeprivation: {
    energyThreshold: 20,
    healthDecayPerSecond: 0.005,
    minHealth: 10,
    source: survivalTimePolicySource,
  },
  starvation: {
    policyVersion: 'starvation-health-decay-v2',
    settlementCadenceMs: 3_600_000,
    dayLengthMs: 86_400_000,
    satietyThreshold: 20,
    healthDecayPerHourAtZeroSatiety: 4,
    minHealth: 0,
    deathHealthThreshold: 0,
    source: starvationHealthDecayPolicySource,
  },
  stochasticIllness: {
    policyVersion: 'stochastic-illness-v2',
    settlementCadenceMs: 3_600_000,
    illnessProbabilityPercentPerHour: 1,
    healthDamage: 5,
    minHealth: 10,
    source: survivalTimePolicySource,
  },
  residentialUpkeep: {
    policyVersion: RESIDENTIAL_UPKEEP_POLICY_VERSION,
    costs: [
      { residentialTier: 1, currencyCostPerHour: 0, source: survivalTimePolicySource },
      { residentialTier: 2, currencyCostPerHour: 2000, source: survivalTimePolicySource },
      { residentialTier: 3, currencyCostPerHour: 4000, source: survivalTimePolicySource },
      { residentialTier: 4, currencyCostPerHour: 8000, source: survivalTimePolicySource },
      { residentialTier: 5, currencyCostPerHour: 16_000, source: survivalTimePolicySource },
      { residentialTier: 6, currencyCostPerHour: 32_000, source: survivalTimePolicySource },
    ],
    // Roughly three days of unpaid upkeep force a one-tier downgrade.
    arrearsDowngradeThresholdHours: 72,
    // Full land value pressure adds roughly a mid-tier upkeep rate on top.
    landValueCoefficientPerHour: 100,
  },
  landValue: {
    policyVersion: LAND_VALUE_POLICY_VERSION,
    // Re-evaluated once per simulation day from regional population and
    // market liquidity; smoothed so single-tick bursts cannot move rents.
    updateCadenceMs: 86_400_000,
    baseline: 0,
    populationWeight: 2,
    liquidityWeight: 1,
    smoothingFactor: 0.4,
    minIndex: 0,
    maxIndex: 100,
    source: survivalTimePolicySource,
  },
  physiologicalSafetyNet: {
    policyVersion: 'physiological-safety-net-v1',
    criticalThresholds: { satiety: 20, energy: 20, health: 20 },
    persistenceDurationMs: 3_600_000,
    grantCooldownMs: 21_600_000,
    essentialInventoryTargets: { Apple: 2 },
    source: physiologicalSafetyNetPolicySource,
  },
} as const satisfies ScenarioSurvivalTimePolicyDefaults;

export const TOWN_WEATHER_POLICY_VERSION = 'town-weather-v2';
/** Owned by society (its service-quality rule); re-exported here for existing importers. */
export { TOWN_SERVICE_QUALITY_POLICY_VERSION };
export const TOWN_GOVERNANCE_POLICY_VERSION = 'town-governance-v1';

export const aivilizationTownGovernancePolicyDefaults = {
  policyVersion: TOWN_GOVERNANCE_POLICY_VERSION,
  allowedBudgetServices: ['education', 'healthcare', 'infrastructure'],
  maximumAllocationPerCadence: 100_000_000,
  maximumTreasuryReserve: 100_000_000_000,
  maximumSubsidyBalanceFloor: 100_000_000,
  maximumSubsidyPerCadence: 100_000_000,
  source: townGovernancePolicySource,
} as const satisfies ScenarioTownGovernancePolicyConfig;

export const TOWN_CONDITIONS_POLICY_VERSION = 'town-conditions-v1';

export const TOWN_BULLETIN_POLICY_VERSION = 'town-bulletin-v1';

/**
 * Town bulletin board. Opt-in via the
 * town-bulletin switch. High-priority bulletins preempt resident planning with
 * a forced-attention ScheduledIntention; normal bulletins only enter awareness
 * memory. The reaction window uses wall-clock ms, matching the social
 * observation reaction scheduling convention.
 */
export const aivilizationTownBulletinPolicyDefaults = {
  policyVersion: TOWN_BULLETIN_POLICY_VERSION,
  highPriorityIntentionPriority: 90,
  highPriorityReactionWindowMs: 3_600_000,
  source: townBulletinPolicySource,
} as const satisfies ScenarioTownBulletinPolicyConfig;

export const SOCIAL_MATTERS_POLICY_VERSION = 'social-matters-v1';

/**
 * Social matters: conversation
 * commitments escalate into a world-side matter state machine, and agents can
 * raise help requests with candidate/assignment/fulfillment tracking. Opt-in
 * via the social-matters switch. Default expiry is 4 simulation hours.
 */
export const aivilizationSocialMattersPolicyDefaults = {
  policyVersion: SOCIAL_MATTERS_POLICY_VERSION,
  defaultExpiryMs: 14_400_000,
  source: socialMattersPolicySource,
} as const satisfies ScenarioSocialMattersPolicyConfig;

export const TOWN_CONFLICT_POLICY_VERSION = 'town-conflict-v2';

export const TOWN_WELLBEING_POLICY_VERSION = 'town-wellbeing-v2';

export const TOWN_CALENDAR_POLICY_VERSION = 'town-calendar-v1';

export const TOWN_LIFECYCLE_POLICY_VERSION = 'town-lifecycle-v2';

export const TOWN_MIGRATION_POLICY_VERSION = 'town-migration-v3';

export const TOWN_CONSTRUCTION_POLICY_VERSION = 'town-construction-v1';
export const RESIDENTIAL_ASSIGNMENT_POLICY_VERSION = 'residential-assignment-v1';

/** Shared by endogenous construction and migration so both use one vacancy truth. */
export const aivilizationResidentialAssignmentPolicyDefaults = {
  policyVersion: RESIDENTIAL_ASSIGNMENT_POLICY_VERSION,
  arrivalSelection: 'most-vacancies-then-location-id',
  source: residentialAssignmentPolicySource,
} as const satisfies ScenarioResidentialAssignmentPolicyConfig;

export const COLLECTIVE_ACTION_POLICY_VERSION = 'collective-action-v1';

/**
 * Petition minimal set (town-collective-action switch): signatures aggregate
 * on the authority; crossing the threshold (raiser included) fires a
 * town-wide PetitionThresholdReached for observability and future governance
 * inputs (P6). Strikes and other ledger-touching collective action stay out
 * of scope until their accounting impact is argued. Threshold 3 keeps a
 * petition reachable by a small friend group, not a single malcontent.
 */
export const aivilizationCollectiveActionPolicyDefaults = {
  policyVersion: COLLECTIVE_ACTION_POLICY_VERSION,
  petitionSignatureThreshold: 3,
  petitionExpiryMs: 3 * 86_400_000,
  source: collectiveActionPolicySource,
} as const satisfies ScenarioCollectiveActionPolicyConfig;

export const TOWN_DISCOURSE_POLICY_VERSION = 'town-discourse-v1';

export const aivilizationHealthcarePolicyDefaults = {
  seeDoctorTreatmentCost: {
    currencyCostPerSecond: 2,
    source: healthcarePolicySource,
  },
} as const satisfies ScenarioHealthcarePolicyDefaults;

export const EDUCATION_SYSTEM_POLICY_VERSION = 'education-system-v4';

/**
 * Town education system. Education becomes a discrete six-level ladder
 * (未受教育/小学/初中/高中/大学/研究生) derived from the accumulated score; levels
 * 1-2 form the nine-year compulsory stage whose tuition the public treasury
 * covers (with an agent fallback when the treasury is off or short), later
 * levels are self-funded at their level's hourly rate, and studying while
 * employed accumulates score at the reduced efficiency ratio. Promotion inside
 * the compulsory stage is automatic at the thresholds; entry into levels 3-5
 * is exam-gated (education-system-v2): agents apply for the 中考/高考/考研, one
 * admission cycle releases per examCycleDurationMs boundary, each level group
 * admits its top `ceil(applicants × quota)` candidates by score, and admitted
 * 中考 candidates split into the academic (普高) and vocational (中职) tracks at
 * the vocationalTrackShare ratio. Under education-system-v4, vocational-track
 * (中职, level 3) applicants to skilled-manual occupations are evaluated at an
 * effective education score (raw + vocationalTrackJobTierBonus[tier]) for both
 * eligibility and employer ranking.
 */
export const aivilizationEducationSystemPolicyDefaults = {
  policyVersion: EDUCATION_SYSTEM_POLICY_VERSION,
  enabled: true,
  levelScoreThresholds: [20, 70, 180, 320, 450],
  compulsoryLevels: [1, 2],
  levelTuitionPerHour: { 0: 2_000, 1: 2_000, 2: 2_000, 3: 2_500, 4: 3_000, 5: 4_000 },
  employedStudyEfficiencyRatio: 0.3,
  examCycleDurationMs: 86_400_000,
  admissionQuotaByLevel: { 3: 0.5, 4: 0.25, 5: 0.1 },
  vocationalTrackShare: 0.5,
  vocationalTrackJobTierBonus: { 2: 20, 3: 10 },
  // ±10 score points on a 0-450 scale: a nudge on competitive position, never
  // enough to cross an eligibility threshold on its own (eligibility always
  // checks the raw score).
  wellbeingExamScoreBonus: { maxBonus: 10 },
  source: educationSystemPolicySource,
} as const satisfies ScenarioEducationSystemPolicyConfig;

export const aivilizationEducationPolicyDefaults = {
  studyInvestment: {
    policyVersion: 'education-investment-v1',
    currencyCostPerHour: 2000,
    inventoryCostsPerHour: {},
    source: educationInvestmentPolicySource,
  },
  educationSystem: aivilizationEducationSystemPolicyDefaults,
} as const satisfies ScenarioEducationPolicyDefaults;

export const aivilizationWagePolicyDefaults = {
  policyVersion: 'wage-regime-v1',
  knowledgePremiumPerEducationPoint: 0.001,
  shortTermAdjustment: 0,
  maxShortTermAdjustment: 0.1,
  missingMarketPriceIndexStrategy: 'neutral',
  source: wagePolicySource,
} as const satisfies ScenarioWagePolicyDefaults;

export const aivilizationJobApplicationPolicyDefaults = {
  applicationQuota: {
    policyVersion: 'application-quota-v1',
    quotaByResidentialTier: [1, 1, 2, 3, 4, 5],
    source: jobApplicationPolicySource,
  },
  recruitmentCycle: {
    policyVersion: 'recruitment-cycle-v1',
    cycleDurationMs: 86_400_000,
    defaultOccupationCapacity: 1,
    occupationCapacityOverrides: {},
    matchingStrategy: 'applicant-proposing-stable',
    source: recruitmentCyclePolicySource,
  },
} as const satisfies ScenarioJobApplicationPolicyDefaults;

export const aivilizationProductionPolicyDefaults = {
  productionEfficiency: {
    minEfficiency: 0.5,
    educationScoreForMaxEfficiency: 500,
    educationLevelMultipliers: [1, 1.2, 1.5, 2, 2.5, 3],
    physiologyCaps: {
      caps: aivilizationResidentialPhysiologyCaps.map((cap) => ({
        residentialTier: cap.residentialTier,
        maxEnergy: cap.maxEnergy,
        maxSatiety: cap.maxSatiety,
        maxHealth: cap.maxHealth,
      })),
    },
    residentialTierForMaxEfficiency: 5,
    source: productionPolicySource,
  },
} as const satisfies ScenarioProductionPolicyDefaults;

export const TAX_POLICY_VERSION = 'tax-regime-v2';

/**
 * Town public finance. Wage income is taxed progressively per payment
 * (brackets below) and sell-side trades pay a flat rate on the proceeds; both
 * settle as transfers into the projection treasury, which funds safety-net
 * subsidies once present. Enterprise dividend payouts additionally pay a flat
 * profit tax into the treasury (v2). The neutral rate is the CS2-convention
 * 10% shown to agents in decision contexts; settlement always uses the
 * brackets.
 */
export const aivilizationTaxPolicyDefaults = {
  policyVersion: TAX_POLICY_VERSION,
  neutralRate: 0.1,
  incomeTaxBrackets: [
    // 低档工资免税（起征点）
    { upToAmount: 30_000, rate: 0 },
    { upToAmount: 80_000, rate: 0.08 },
    { upToAmount: null, rate: 0.12 },
  ],
  tradeTaxRate: 0.05,
  dividendTaxRate: 0.1,
  source: taxPolicySource,
} as const satisfies ScenarioTaxPolicyConfig;

export const LIFESTYLE_POLICY_VERSION = 'lifestyle-v1';

/**
 * Wealth-tiered consumption. Net worth (balance plus inventory valued at spot
 * prices) maps onto struggling/stable/comfortable/affluent tiers; only the
 * struggling tier constrains planning — its non-survival spending (non-food
 * purchases, residential upgrades, education investment) is capped at
 * `strugglingNonSurvivalSpendCapRatio` of the spendable balance, mirroring the
 * low end of the CS2 consumption multiplier `0.3+10*smoothstep(wealth)`.
 */
export const aivilizationLifestylePolicyDefaults = {
  policyVersion: LIFESTYLE_POLICY_VERSION,
  netWorthBoundaries: [50_000, 200_000, 1_000_000],
  strugglingNonSurvivalSpendCapRatio: 0.3,
  // Manifest-visible modulation range for the wellbeing spend-cap interlock;
  // the final ratio is clamped to [0, 1] inside the evaluator.
  wellbeingSpendCapMultiplierRange: [0.5, 1.5],
  source: lifestylePolicySource,
} as const satisfies ScenarioLifestylePolicyConfig;

export const CREDIT_POLICY_VERSION = 'credit-v1';

/**
 * Town banking and credit. The town bank accepts agent deposits paying a
 * daily interest rate out of its own cash, and issues amortized loans whose
 * daily auto-collection settles interest-first from the borrower's cash;
 * consecutive under-covered days beyond the grace window default the loan.
 * Issuance is bounded by the borrower's history-scaled credit limit and by
 * the reserve requirement (bank cash must keep `reserveRatio` of deposits).
 * All movements are transfers between circulating accounts, so banking never
 * moves the money supply; deposit and loan rates differ so the bank can run
 * a spread loss or profit.
 */
export const aivilizationCreditPolicyDefaults = {
  policyVersion: CREDIT_POLICY_VERSION,
  depositDailyInterestRate: 0.001,
  loanDailyInterestRate: 0.01,
  loanTermDays: 30,
  accrualCadenceMs: 86_400_000,
  reserveRatio: 0.2,
  maxLoansPerAgent: 1,
  graceMissedPayments: 3,
  baseLoanLimit: 500_000,
  creditLimitRepaidBonusRatio: 0.2,
  creditLimitDefaultPenaltyRatio: 0.5,
  creditLimitMinMultiplier: 0.1,
  creditLimitMaxMultiplier: 3,
  source: creditPolicySource,
} as const satisfies ScenarioCreditPolicyConfig;

export const EXTERNAL_TRADE_POLICY_VERSION = 'external-trade-v1';

/**
 * Town external trade (import/export with the external sector). Agents and
 * enterprises sell into / buy from the external sector at their regional AMM
 * spot price adjusted by a rolling per-commodity net-export balance: the more
 * the town net-exports a commodity the lower the next export price, and the
 * more it net-imports the higher the next import price, with the impact
 * saturating at `priceImpactRatio` via a √balance term. The balance decays
 * 1% per cadence (CS2 TradeSystem convention). Exports inject currency from
 * the external sector (moneySupply rises) and imports burn into it (falls).
 */
export const aivilizationExternalTradePolicyDefaults = {
  policyVersion: EXTERNAL_TRADE_POLICY_VERSION,
  balanceDecayRatioPerCadence: 0.01,
  cadenceMs: 3_600_000,
  priceImpactRatio: 0.2,
  balanceScale: 50,
  source: externalTradePolicySource,
} as const satisfies ScenarioExternalTradePolicyConfig;

export function createAivilizationAblationAgentSeeds(
  input: CreateAivilizationAblationAgentSeedsInput = {},
): ScenarioAgentSeed[] {
  const idPrefix = input.idPrefix ?? 'ablation-agent';
  const startingIndex = input.startingIndex ?? 1;
  const residentialTier = input.residentialTier ?? 1;
  const locationId = input.locationId === undefined ? null : input.locationId;
  const residenceLocationId =
    input.residenceLocationId === undefined
      ? (townLocations.find((location) => location.kind === 'residence')?.locationId ?? null)
      : input.residenceLocationId;
  const source = input.source ?? ablationSetupSource;

  assertNonEmptyString(idPrefix, 'idPrefix');
  assertPositiveInteger(startingIndex, 'startingIndex');
  assertPositiveInteger(residentialTier, 'residentialTier');
  assertNonEmptyString(source, 'source');

  return aivilizationScenarioDefaults.mbtiTypes.flatMap((mbti, typeIndex) =>
    Array.from({ length: aivilizationScenarioDefaults.agentsPerMbtiType }, (_, cohortIndex) => {
      const serial =
        startingIndex + typeIndex * aivilizationScenarioDefaults.agentsPerMbtiType + cohortIndex;
      return {
        agentId: asAgentId(`${idPrefix}-${formatAgentSerial(serial)}`),
        displayName: `Ablation Agent ${formatAgentSerial(serial)}`,
        profile: {
          personality: { mbti },
          source: profileExampleSource,
        },
        physiology: { ...aivilizationScenarioDefaults.ablationInitialPhysiology },
        educationScore: 0,
        balance: 0,
        residentialTier,
        job: null,
        inventory: {},
        locationId,
        residenceLocationId,
        source,
        tags: ['ablation', 'empty-profile'],
      };
    }),
  );
}

export const aivilizationAblationScenarioPreset = {
  id: 'aivilization-ablation-80-agent-cohort',
  name: 'AIvilization Ablation Cohort',
  description:
    'Deterministic 80-agent cohort matching Section 5.1 initial state and MBTI distribution assumptions.',
  clock: { now: 0, tickDurationMs: 1000 },
  timeScale: aivilizationScenarioDefaults.ablationTimeScale,
  locations: townLocations,
  agentSeeds: createAivilizationAblationAgentSeeds(),
  source: ablationSetupSource,
} as const satisfies ScenarioPreset;

function formatAgentSerial(value: number, digits = 3): string {
  return String(value).padStart(digits, '0');
}

function assertNonEmptyString(value: string, name: string): void {
  if (value.trim().length === 0) {
    throw new Error(`${name} must not be empty`);
  }
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
}
