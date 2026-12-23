import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import {
  createDeterministicStrategicPlanningPolicyManifest,
  createDeterministicGlobalSynthesisPolicyManifest,
  createPerStageContextViewManifest,
  createSocialDialoguePolicyManifest,
  DETERMINISTIC_GLOBAL_SYNTHESIS_POLICY_VERSION,
  DETERMINISTIC_STRATEGIC_PLANNING_POLICY_VERSION,
  SOCIAL_DIALOGUE_POLICY_VERSION,
  WORLD_DECISION_CONTEXT_VIEW_VERSION,
} from '@aivilization/agent-runtime';
import {
  assertValidResidentialAssignmentPolicy,
  createSocialOutcomePolicyManifest,
  residentialTierUpgradePolicy,
  SOCIAL_OUTCOME_POLICY_VERSION,
  SOCIAL_RELATION_DECAY_POLICY_VERSION,
  type ConsumptionPolicy,
  type EducationSystemPolicy,
  type OccupationCatalog,
  type ResidentialAssignmentPolicy,
} from '@aivilization/society';
import type { GoodsCatalog } from '@aivilization/economy';
import {
  createRuntimeAgentRegistrationPolicyManifest,
  createTownSpatialGraphPolicyManifest,
  createWorldProjectionMemoryRetentionPolicyManifest,
  populationEducationScores,
  EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION,
  RUNTIME_AGENT_REGISTRATION_POLICY_VERSION,
  TOWN_SPATIAL_GRAPH_POLICY_VERSION,
  WORLD_PROJECTION_MEMORY_RETENTION_POLICY_VERSION,
  type RuntimeAgentCreatorIdentityRule,
  type TownDefinition,
  type WorldCommandPolicies,
  industryUseSpaceConfigOf,
  useSpaceConsumptionRule,
  useSpaceSatietyRecovery,
} from '@aivilization/world';
import {
  CANONICAL_EDUCATION_ACCUMULATION_POLICY_VERSION,
  EDUCATION_OPPORTUNITY_COST_POLICY_VERSION,
  CANONICAL_TRADE_ACTIVITY_DURATION_SECONDS,
  createCanonicalAgentAllocationPolicyManifest,
} from './educationOpportunityCost';
import {
  CANONICAL_MEMORY_CONSOLIDATION_POLICY_ID,
  createCanonicalMemoryConsolidationPolicyManifest,
} from './canonicalMemoryConsolidation';
import {
  AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS,
  type AivilizationExperimentalFeatureKey,
} from './experimentalFeatures';
import {
  createExternalTradeActionProposerPolicyManifest,
  EXTERNAL_TRADE_ACTION_PROPOSER_POLICY_VERSION,
} from './externalTradePlanning';
import type { WorldCommandPolicyResolver } from './worldCommandPolicySource';
import { createProjectionBackedWorldCommandPolicies } from './wagePolicy';
import {
  createStrategicPlanRenewalPolicyManifest,
  STRATEGIC_PLAN_RENEWAL_POLICY_VERSION,
} from './strategicPlanRenewal';
import {
  createSocialPlanningPolicyManifest,
  SOCIAL_PLANNING_POLICY_VERSION,
} from './socialPlanning';
import {
  createSocialMatterActionProposerPolicyManifest,
  SOCIAL_MATTER_ACTION_PROPOSER_POLICY_VERSION,
} from './socialMatterPlanning';
import {
  AUTONOMOUS_OBJECTIVE_SELECTION_POLICY_VERSION,
  createAutonomousObjectiveSelectionPolicyManifest,
} from './objectiveRenewal';
import {
  CONFLICT_ACTION_PROPOSER_POLICY_VERSION,
  createConflictActionProposerPolicyManifest,
} from './conflictPlanning';
import {
  createEnterpriseActionProposerPolicyManifest,
  createLocationAwareActionProposerPolicyManifest,
  ENTERPRISE_ACTION_PROPOSER_POLICY_VERSION,
  LOCATION_AWARE_ACTION_PROPOSER_POLICY_VERSION,
} from './canonicalDomainRuntimes';

export const AIVILIZATION_WORLD_POLICY_MANIFEST_SCHEMA_VERSION =
  'aivilization-world-policy-manifest-v2';

export type AivilizationAgentRegistrationPolicyInput = {
  readonly maxAgentsPerCreator?: number;
  readonly creatorIdentityRule?: RuntimeAgentCreatorIdentityRule;
};

/**
 * Opt-in experimental feature switches. All default to off so a run without
 * them keeps policies, settlement, and manifests identical to legacy runs.
 */
export type AivilizationExperimentalPolicySwitches = {
  /** Authority-scoped: accepted for symmetry but injected by the authority, not this factory. */
  readonly townWeather?: boolean;
  readonly townConditions?: boolean;
  readonly townBulletin?: boolean;
  readonly socialMatters?: boolean;
  readonly townConflict?: boolean;
  readonly townWellbeing?: boolean;
  readonly townCalendar?: boolean;
  readonly townLifecycle?: boolean;
  readonly townDiscourse?: boolean;
  readonly townCollectiveAction?: boolean;
  readonly townMigration?: boolean;
  /** Authority-scoped: global service occupancy cannot settle per partition. */
  readonly townServiceQuality?: boolean;
  readonly townGovernance?: boolean;
  readonly townSurvivalPressure?: boolean;
  readonly townCarryingCapacity?: boolean;
  readonly townConstruction?: boolean;
};

/** final-consumption-v1 is the mechanism; which goods are final consumption goods is town data. */
const FINAL_CONSUMPTION_POLICY_VERSION = 'final-consumption-v1';

export type AivilizationWorldCommandPolicyOptions = {
  /**
   * When set, per-agent time effects (upkeep, safety nets, deprivation, illness)
   * settle in `hash(agentId) % buckets` rotation, charging elapsed time since
   * each agent's previous settlement. Total settlement per agent is unchanged;
   * per-tick load is divided by the bucket count. Opt-in; omitted keeps the
   * canonical settle-every-agent-every-tick cadence byte-for-byte.
   */
  readonly timeSettlementAmortizationBuckets?: number;
  /**
   * Optional education-system policy override (e.g. the paper-ablation profile
   * pins `enabled: false` to keep the legacy continuous-score semantics).
   * Omitted uses the canonical education-system-v4 defaults.
   */
  readonly educationSystem?: EducationSystemPolicy;
};

/**
 * The town's world command policies, assembled from its definition. `definition` defaults to v0
 * only as a convenience for tests: every runtime, manifest and canonical path passes the town's
 * definition explicitly (step 9 of the town-definition refactor decides whether to drop the
 * default).
 */
export function createAivilizationWorldCommandPolicies(
  randomSeed?: string,
  agentRegistration?: AivilizationAgentRegistrationPolicyInput,
  experimental?: AivilizationExperimentalPolicySwitches,
  options?: AivilizationWorldCommandPolicyOptions,
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): WorldCommandPolicyResolver {
  const wage = definition.society.wage;
  // The snapshot depends on the projection only through the population's education scores, which
  // it carries in `jobApplication`; everything else is built once per resolver inputs and shared.
  const base = () =>
    memoizedSnapshot(randomSeed, agentRegistration, experimental, options, definition);
  return (projection) => {
    const basePolicies = withPopulationEducationScores(
      base(),
      // One array per agents record, shared by every resolve against the same world revision.
      populationEducationScores(projection.agents),
    );
    return createProjectionBackedWorldCommandPolicies({
      basePolicies,
      projection,
      knowledgePremium: (effectiveKnowledgeThreshold) =>
        1 + effectiveKnowledgeThreshold * wage.knowledgePremiumPerEducationPoint,
      shortTermAdjustment: wage.shortTermAdjustment,
      maxShortTermAdjustment: wage.maxShortTermAdjustment,
      missingMarketPriceIndexStrategy: wage.missingMarketPriceIndexStrategy,
    });
  };
}

/**
 * Snapshots without population scores, by definition (identity) and the plain inputs. Options and
 * agent registration are rare per-call objects, so a resolver given them builds its own once.
 * Shared snapshots are read-only like every `WorldCommandPolicies` (its type is readonly).
 */
const snapshotsByDefinition = new WeakMap<TownDefinition, Map<string, WorldCommandPolicies>>();
function memoizedSnapshot(
  randomSeed: string | undefined,
  agentRegistration: AivilizationAgentRegistrationPolicyInput | undefined,
  experimental: AivilizationExperimentalPolicySwitches | undefined,
  options: AivilizationWorldCommandPolicyOptions | undefined,
  definition: TownDefinition,
): WorldCommandPolicies {
  const build = () =>
    createAivilizationWorldCommandPoliciesSnapshot(
      [],
      randomSeed,
      agentRegistration,
      experimental,
      options,
      definition,
    );
  if (agentRegistration !== undefined || options !== undefined) return build();
  let byInputs = snapshotsByDefinition.get(definition);
  if (byInputs === undefined)
    snapshotsByDefinition.set(definition, (byInputs = new Map<string, WorldCommandPolicies>()));
  const switches = Object.entries(experimental ?? {})
    .filter(([, on]) => on === true)
    .map(([key]) => key)
    .sort();
  const key = JSON.stringify([randomSeed ?? null, switches]);
  let snapshot = byInputs.get(key);
  if (snapshot === undefined) byInputs.set(key, (snapshot = build()));
  return snapshot;
}
/** The snapshot as `createAivilizationWorldCommandPoliciesSnapshot(scores, ...)` would build it. */
function withPopulationEducationScores(
  snapshot: WorldCommandPolicies,
  populationEducationScores: readonly number[],
): WorldCommandPolicies {
  const jobApplication = snapshot.jobApplication;
  return jobApplication === undefined
    ? snapshot
    : { ...snapshot, jobApplication: { ...jobApplication, populationEducationScores } };
}

export function createAivilizationWorldCommandPoliciesSnapshot(
  populationEducationScores: readonly number[],
  randomSeed?: string,
  agentRegistration?: AivilizationAgentRegistrationPolicyInput,
  experimental?: AivilizationExperimentalPolicySwitches,
  options?: AivilizationWorldCommandPolicyOptions,
  /** Defaults to v0 for tests only; see `createAivilizationWorldCommandPolicies`. */
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): WorldCommandPolicies {
  const { economy, enterprise, credit, society } = definition;
  const { physiology, survival } = society;
  const useSpace = industryUseSpaceConfigOf(definition.industry);
  const industryFactory =
    useSpace !== undefined &&
    definition.industry !== undefined &&
    definition.w1?.capacity !== undefined
      ? {
          version: 'factory-lines-v1' as const,
          methods: definition.industry.methods,
          maxDepth: definition.industry.policy.maxDepth,
          capacity: definition.w1.capacity,
        }
      : undefined;
  const experimentalPolicies = AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS.reduce(
    (policies, spec) =>
      spec.withCommandPolicy !== undefined && experimental?.[spec.key] === true
        ? spec.withCommandPolicy(policies, definition)
        : policies,
    {} as WorldCommandPolicies,
  );
  return {
    ...(randomSeed === undefined ? {} : { randomSeed }),
    ...experimentalPolicies,
    ...(agentRegistration?.maxAgentsPerCreator === undefined
      ? {}
      : {
          agentRegistration: {
            maxAgentsPerCreator: agentRegistration.maxAgentsPerCreator,
          },
        }),
    goods: economy.goods,
    ...(useSpace === undefined ? {} : { useSpace }),
    ...(industryFactory === undefined ? {} : { industryFactory }),
    satietyRecoveryByCommodity: createSatietyRecoveryByCommodity(economy.goods, useSpace),
    maxSatiety: physiology.maximum.satiety,
    educationInvestment: {
      currencyCostPerHour: society.education.investment.currencyCostPerHour,
      inventoryCostsPerHour: {
        ...society.education.investment.inventoryCostsPerHour,
      },
    },
    educationSystem: options?.educationSystem ?? structuredClone(society.education.system),
    wageCalculator: occupationBaseWage(society.occupations),
    // The town's occupations: covered by the town-definition digest, not the world-policy one.
    occupations: society.occupations,
    ...(definition.w1?.land.shopfronts === undefined
      ? {}
      : { shopfronts: definition.w1.land.shopfronts }),
    // firm-production-v1: what a firm's work makes, from the town's production table (town data).
    ...(definition.w1?.production === undefined
      ? {}
      : {
          firmRecipes: definition.w1.production.recipes.flatMap((recipe) => {
            const workMs = recipe.skillRequirements[0]?.workMs;
            if (recipe.industryTag === undefined || workMs === undefined) return [];
            const outputs: Record<string, number> = { ...recipe.outputs };
            for (const [good, n] of Object.entries(recipe.byproducts ?? {}))
              outputs[good] = (outputs[good] ?? 0) + n;
            return Object.keys(outputs).length === 0
              ? []
              : [
                  {
                    id: recipe.id,
                    industryTag: recipe.industryTag,
                    inputs: { ...recipe.inputs },
                    ...(recipe.inputRequirements === undefined
                      ? {}
                      : { inputRequirements: structuredClone(recipe.inputRequirements) }),
                    outputs,
                    workMs: Math.max(1, Math.round(workMs)),
                  },
                ];
          }),
        }),
    ...(definition.gen2?.proficiency === undefined
      ? {}
      : { proficiency: definition.gen2.proficiency }),
    ...(definition.gen2?.ebikes === undefined ? {} : { ebike: definition.gen2.ebikes }),
    ...(definition.currencyUnit === undefined ? {} : { currencyUnit: definition.currencyUnit }),
    // outwork v2: out-of-town migrant work destinations, fares and daily wages (town data).
    ...(definition.gen2?.outwork === undefined ? {} : { outwork: definition.gen2.outwork }),
    // online-trade-v1: online shopping, selling and parcel station terms (town data).
    ...(definition.gen2?.onlineTrade === undefined
      ? {}
      : { onlineTrade: definition.gen2.onlineTrade }),
    laborCost: { ...physiology.laborCost },
    criticalThresholds: { ...physiology.criticalThresholds },
    residentialAssignment: residentialAssignmentPolicy(society.housing.assignment),
    residentialPhysiologyCaps: {
      caps: physiology.residentialCaps.map((cap) => ({
        residentialTier: cap.residentialTier,
        maxEnergy: cap.maxEnergy,
        maxSatiety: cap.maxSatiety,
        maxHealth: cap.maxHealth,
      })),
    },
    sleep: {
      energyRecoveryPerSecond: physiology.sleepEnergyRecoveryPerSecond,
      maxEnergy: physiology.maximum.energy,
      ...(society.housing.upgrade.sleepRecoveryMultipliers === undefined
        ? {}
        : {
            sleepRecoveryMultipliers: {
              ...society.housing.upgrade.sleepRecoveryMultipliers,
            },
          }),
    },
    seeDoctor: {
      healthRecoveryPerSecond: society.healthcare.healthRecoveryPerSecond,
      maxHealth: physiology.maximum.health,
      treatmentCost: {
        currencyCostPerSecond: society.healthcare.treatmentCost.currencyCostPerSecond,
      },
      ...(society.healthcare.clinic === undefined ? {} : { clinic: society.healthcare.clinic }),
    },
    production: {
      efficiency: {
        minEfficiency: economy.productionEfficiency.minEfficiency,
        educationScoreForMaxEfficiency: economy.productionEfficiency.educationScoreForMaxEfficiency,
        educationLevelMultipliers: [...economy.productionEfficiency.educationLevelMultipliers],
        physiologyCaps: {
          caps: economy.productionEfficiency.physiologyCaps.caps.map((cap) => ({
            residentialTier: cap.residentialTier,
            maxEnergy: cap.maxEnergy,
            maxSatiety: cap.maxSatiety,
            maxHealth: cap.maxHealth,
          })),
        },
        residentialTierForMaxEfficiency:
          economy.productionEfficiency.residentialTierForMaxEfficiency,
      },
    },
    tradeActivity: {
      durationSeconds: CANONICAL_TRADE_ACTIVITY_DURATION_SECONDS,
    },
    tax: {
      policyVersion: society.tax.policyVersion,
      neutralRate: society.tax.neutralRate,
      incomeTaxBrackets: society.tax.incomeTaxBrackets.map((bracket) => ({
        ...bracket,
      })),
      tradeTaxRate: society.tax.tradeTaxRate,
      ...(society.tax.dividendTaxRate === undefined
        ? {}
        : { dividendTaxRate: society.tax.dividendTaxRate }),
      source: society.tax.source,
    },
    lifestyle: {
      policyVersion: society.lifestyle.policyVersion,
      netWorthBoundaries: [...society.lifestyle.netWorthBoundaries] as [number, number, number],
      strugglingNonSurvivalSpendCapRatio: society.lifestyle.strugglingNonSurvivalSpendCapRatio,
      ...(society.lifestyle.wellbeingSpendCapMultiplierRange === undefined
        ? {}
        : {
            wellbeingSpendCapMultiplierRange: [
              ...society.lifestyle.wellbeingSpendCapMultiplierRange,
            ] as [number, number],
          }),
      source: society.lifestyle.source,
    },
    consumption: createConsumptionPolicy(economy.goods, useSpace),
    ...(experimental?.townCarryingCapacity === true
      ? {}
      : { externalMarket: { ...economy.externalMarket } }),
    publicBudget: {
      ...society.publicBudget,
      allocations: society.publicBudget.allocations.map((allocation) => ({ ...allocation })),
    },
    credit: { ...credit.bank },
    externalTrade: { ...economy.externalTrade },
    enterprise: structuredClone(enterprise.firms),
    jobApplication: {
      populationEducationScores,
      quotaByResidentialTier: [...society.jobApplication.applicationQuota.quotaByResidentialTier],
      recruitmentCycle: {
        policyVersion: society.jobApplication.recruitmentCycle.policyVersion,
        cycleDurationMs: society.jobApplication.recruitmentCycle.cycleDurationMs,
        defaultOccupationCapacity:
          society.jobApplication.recruitmentCycle.defaultOccupationCapacity,
        occupationCapacityOverrides: {
          ...society.jobApplication.recruitmentCycle.occupationCapacityOverrides,
        },
      },
    },
    residentialTierUpgrade: residentialTierUpgradePolicy(
      society.housing.upgrade,
      society.occupations.jobLadder,
    ),
    sleepDeprivation: {
      energyThreshold: survival.sleepDeprivation.energyThreshold,
      healthDecayPerSecond: survival.sleepDeprivation.healthDecayPerSecond,
      minHealth: survival.sleepDeprivation.minHealth,
    },
    stochasticIllness: {
      policyVersion: survival.stochasticIllness.policyVersion,
      settlementCadenceMs: survival.stochasticIllness.settlementCadenceMs,
      illnessProbabilityPercentPerHour: survival.stochasticIllness.illnessProbabilityPercentPerHour,
      healthDamage: survival.stochasticIllness.healthDamage,
      minHealth: survival.stochasticIllness.minHealth,
    },
    residentialUpkeep: {
      policyVersion: survival.residentialUpkeep.policyVersion,
      costs: survival.residentialUpkeep.costs.map((cost) => ({
        residentialTier: cost.residentialTier,
        currencyCostPerHour: cost.currencyCostPerHour,
      })),
      ...(survival.residentialUpkeep.arrearsDowngradeThresholdHours === undefined
        ? {}
        : {
            arrearsDowngradeThresholdHours:
              survival.residentialUpkeep.arrearsDowngradeThresholdHours,
          }),
      ...(survival.residentialUpkeep.landValueCoefficientPerHour === undefined
        ? {}
        : {
            landValueCoefficientPerHour: survival.residentialUpkeep.landValueCoefficientPerHour,
          }),
    },
    landValue: {
      policyVersion: survival.landValue.policyVersion,
      updateCadenceMs: survival.landValue.updateCadenceMs,
      baseline: survival.landValue.baseline,
      populationWeight: survival.landValue.populationWeight,
      liquidityWeight: survival.landValue.liquidityWeight,
      smoothingFactor: survival.landValue.smoothingFactor,
      minIndex: survival.landValue.minIndex,
      maxIndex: survival.landValue.maxIndex,
      ...(survival.landValue.liquiditySource === undefined
        ? {}
        : { liquiditySource: survival.landValue.liquiditySource }),
    },
    ...(options?.timeSettlementAmortizationBuckets === undefined
      ? {}
      : {
          timeSettlementAmortization: {
            buckets: options.timeSettlementAmortizationBuckets,
          },
        }),
    ...(experimental?.townCarryingCapacity === true
      ? {}
      : {
          physiologicalSafetyNet: {
            policyVersion: survival.physiologicalSafetyNet.policyVersion,
            criticalThresholds: {
              ...survival.physiologicalSafetyNet.criticalThresholds,
            },
            persistenceDurationMs: survival.physiologicalSafetyNet.persistenceDurationMs,
            grantCooldownMs: survival.physiologicalSafetyNet.grantCooldownMs,
            essentialInventoryTargets: {
              ...survival.physiologicalSafetyNet.essentialInventoryTargets,
            },
          },
        }),
  };
}

// The experimental feature policy builders live in experimentalFeatures.ts
// next to the feature registry; re-exported here for API compatibility.
export {
  createAivilizationSocialMattersPolicy,
  createAivilizationTownBulletinPolicy,
  createAivilizationTownCalendarPolicy,
  createAivilizationTownConditionsPolicy,
  createAivilizationTownConflictPolicy,
  createAivilizationCollectiveActionPolicy,
  createAivilizationOutMigrationPolicy,
  createAivilizationTownDiscoursePolicy,
  createAivilizationTownLifecyclePolicy,
  createAivilizationTownWeatherPolicy,
  createAivilizationTownServiceQualityPolicy,
  createAivilizationTownGovernancePolicy,
  createAivilizationStarvationHealthDecayPolicy,
  createAivilizationRenewableResourcePolicy,
  createAivilizationTownWellbeingPolicy,
} from './experimentalFeatures';

export function createAivilizationWorldPolicyManifest(
  input: {
    readonly agentRegistration?: AivilizationAgentRegistrationPolicyInput;
    /**
     * Opt-in town-weather switch. When
     * true the manifest declares the town-weather policy version and matrix;
     * omitted/false keeps the manifest weather-free, matching legacy runs.
     */
    readonly townWeather?: boolean;
    /**
     * Opt-in town-conditions switch.
     * When true the manifest declares the town-conditions policy version and
     * catalog; omitted/false keeps the manifest condition-free.
     */
    readonly townConditions?: boolean;
    /**
     * Opt-in town-bulletin switch. When
     * true the manifest declares the town-bulletin policy version and
     * parameters; omitted/false keeps the manifest bulletin-free.
     */
    readonly townBulletin?: boolean;
    /**
     * Opt-in social-matters switch. When
     * true the manifest declares the social-matters policy version and
     * parameters; omitted/false keeps the manifest matter-free.
     */
    readonly socialMatters?: boolean;
    /**
     * Opt-in town-conflict switch. When
     * true the manifest declares the town-conflict policy version and
     * parameters; omitted/false keeps the manifest conflict-free.
     */
    readonly townConflict?: boolean;
    /**
     * Opt-in town-wellbeing switch. When
     * true the manifest declares the town-wellbeing policy version and
     * parameters; omitted/false keeps the manifest wellbeing-free.
     */
    readonly townWellbeing?: boolean;
    /**
     * Opt-in town-calendar switch. When
     * true the manifest declares the town-calendar policy version and
     * parameters; omitted/false keeps the manifest calendar-free.
     */
    readonly townCalendar?: boolean;
    /**
     * Opt-in town-lifecycle switch. When
     * true the manifest declares the town-lifecycle policy version and
     * parameters; omitted/false keeps the manifest lifecycle-free.
     */
    readonly townLifecycle?: boolean;
    /**
     * Opt-in town-discourse switch. When
     * true the manifest declares the town-discourse policy version and
     * parameters; omitted/false keeps the manifest discourse-free.
     */
    readonly townDiscourse?: boolean;
    /**
     * Opt-in town-collective-action switch. When
     * true the manifest declares the collective-action policy version and
     * parameters; omitted/false keeps the manifest petition-free.
     */
    readonly townCollectiveAction?: boolean;
    /**
     * Opt-in town-migration switch. When
     * true the manifest declares the town-migration policy version and
     * parameters; omitted/false keeps the manifest migration-free.
     */
    readonly townMigration?: boolean;
    readonly townServiceQuality?: boolean;
    readonly townGovernance?: boolean;
    readonly townSurvivalPressure?: boolean;
    readonly townCarryingCapacity?: boolean;
    readonly townConstruction?: boolean;
    /**
     * Optional education-system policy override recorded verbatim in the
     * manifest parameters (e.g. the paper-ablation profile pins
     * `enabled: false`). Must match the runtime command-policy override so the
     * manifest provenance reflects the actual runtime semantics; omitted
     * records the canonical defaults.
     */
    readonly educationSystem?: EducationSystemPolicy;
  } = {},
  /** Defaults to v0 for tests only; the canonical path passes v0 explicitly. */
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
) {
  const { economy, enterprise, credit, society } = definition;
  const { physiology, survival } = society;
  const educationSystemPolicy = input.educationSystem ?? society.education.system;
  const useSpace = industryUseSpaceConfigOf(definition.industry);
  const experimentalPolicyVersions: Partial<Record<AivilizationExperimentalFeatureKey, string>> =
    {};
  const experimentalParameters: Partial<Record<AivilizationExperimentalFeatureKey, unknown>> = {};
  for (const spec of AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS) {
    if (input[spec.key] === true) {
      experimentalPolicyVersions[spec.key] = spec.policyVersion;
      experimentalParameters[spec.key] = spec.createManifestParameters(definition);
    }
  }
  const manifest = {
    schemaVersion: AIVILIZATION_WORLD_POLICY_MANIFEST_SCHEMA_VERSION,
    policyVersions: {
      educationInvestment: society.education.investment.policyVersion,
      educationSystem: educationSystemPolicy.policyVersion,
      educationAccumulation: CANONICAL_EDUCATION_ACCUMULATION_POLICY_VERSION,
      educationOpportunityCost: EDUCATION_OPPORTUNITY_COST_POLICY_VERSION,
      agentActivityTimeAllocation: EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION,
      globalSynthesis: DETERMINISTIC_GLOBAL_SYNTHESIS_POLICY_VERSION,
      autonomousObjectiveSelection: AUTONOMOUS_OBJECTIVE_SELECTION_POLICY_VERSION,
      externalTradeActionProposer: EXTERNAL_TRADE_ACTION_PROPOSER_POLICY_VERSION,
      enterpriseActionProposer: ENTERPRISE_ACTION_PROPOSER_POLICY_VERSION,
      locationAwareActionProposer: LOCATION_AWARE_ACTION_PROPOSER_POLICY_VERSION,
      socialMatterActionProposer: SOCIAL_MATTER_ACTION_PROPOSER_POLICY_VERSION,
      conflictActionProposer: CONFLICT_ACTION_PROPOSER_POLICY_VERSION,
      contextView: WORLD_DECISION_CONTEXT_VIEW_VERSION,
      strategicPlanning: DETERMINISTIC_STRATEGIC_PLANNING_POLICY_VERSION,
      agentRegistration: RUNTIME_AGENT_REGISTRATION_POLICY_VERSION,
      strategicPlanRenewal: STRATEGIC_PLAN_RENEWAL_POLICY_VERSION,
      socialPlanning: SOCIAL_PLANNING_POLICY_VERSION,
      socialDialogue: SOCIAL_DIALOGUE_POLICY_VERSION,
      socialOutcome: SOCIAL_OUTCOME_POLICY_VERSION,
      socialRelationDecay: SOCIAL_RELATION_DECAY_POLICY_VERSION,
      townSpatialGraph: TOWN_SPATIAL_GRAPH_POLICY_VERSION,
      wageRegime: society.wage.policyVersion,
      tax: society.tax.policyVersion,
      lifestyle: society.lifestyle.policyVersion,
      consumption: useSpace?.policy.version ?? FINAL_CONSUMPTION_POLICY_VERSION,
      ...(input.townCarryingCapacity === true
        ? {}
        : { externalMarket: economy.externalMarket.policyVersion }),
      publicBudget: society.publicBudget.policyVersion,
      credit: credit.bank.policyVersion,
      externalTrade: economy.externalTrade.policyVersion,
      enterprise: enterprise.firms.policyVersion,
      applicationQuota: society.jobApplication.applicationQuota.policyVersion,
      recruitmentCycle: society.jobApplication.recruitmentCycle.policyVersion,
      ...(input.townCarryingCapacity === true
        ? {}
        : {
            physiologicalSafetyNet: survival.physiologicalSafetyNet.policyVersion,
          }),
      residentialUpkeep: survival.residentialUpkeep.policyVersion,
      residentialAssignment: society.housing.assignment.policyVersion,
      landValue: survival.landValue.policyVersion,
      stochasticIllness: survival.stochasticIllness.policyVersion,
      memoryConsolidation: CANONICAL_MEMORY_CONSOLIDATION_POLICY_ID,
      worldProjectionMemoryRetention: WORLD_PROJECTION_MEMORY_RETENTION_POLICY_VERSION,
      ...experimentalPolicyVersions,
    },
    formulas: {
      travelDuration:
        'ceil(sum(edgeBaseDuration*edgeFlowMultiplier)*(1+min(1,destinationOccupancy/capacity)*0.5))',
      educationAccumulation: 'H(t+dt)=H(t)+educationRatePerSecond*durationSeconds',
      lowerTierWage: 'baseWage*overallPriceIndex',
      higherTierWage:
        'baseWage*knowledgePremium(effectiveKnowledgeThreshold)*overallPriceIndex*(1+boundedShortTermAdjustment)',
      knowledgePremium: '1+effectiveKnowledgeThreshold*knowledgePremiumPerEducationPoint',
      productionEfficiency:
        'clamp(minEfficiency,1,educationFactor*energyFactor*satietyFactor*healthFactor*jobFactor*residentialFactor); educationFactor=min(1,score/educationScoreForMaxEfficiency*educationLevelMultipliers[level])',
    },
    parameters: {
      townSpatialGraph: createTownSpatialGraphPolicyManifest(),
      maxPhysiology: { ...physiology.maximum },
      satietyRecoveryByCommodity: createSatietyRecoveryByCommodity(economy.goods, useSpace),
      laborCost: { ...physiology.laborCost },
      criticalThresholds: { ...physiology.criticalThresholds },
      educationInvestment: {
        ...society.education.investment,
        inventoryCostsPerHour: {
          ...society.education.investment.inventoryCostsPerHour,
        },
      },
      educationSystem: {
        ...educationSystemPolicy,
        levelScoreThresholds: [...educationSystemPolicy.levelScoreThresholds] as [
          number,
          number,
          number,
          number,
          number,
        ],
        compulsoryLevels: [...educationSystemPolicy.compulsoryLevels],
        levelTuitionPerHour: {
          ...educationSystemPolicy.levelTuitionPerHour,
        },
      },
      agentAllocation: createCanonicalAgentAllocationPolicyManifest(),
      agentRegistration: createRuntimeAgentRegistrationPolicyManifest(
        input.agentRegistration ?? {},
      ),
      planning: {
        autonomousObjectiveSelection: createAutonomousObjectiveSelectionPolicyManifest(),
        contextView: createPerStageContextViewManifest(),
        externalTradeActionProposer: createExternalTradeActionProposerPolicyManifest(),
        enterpriseActionProposer: createEnterpriseActionProposerPolicyManifest(),
        locationAwareActionProposer: createLocationAwareActionProposerPolicyManifest(),
        socialMatterActionProposer: createSocialMatterActionProposerPolicyManifest(),
        conflictActionProposer: createConflictActionProposerPolicyManifest(),
        globalSynthesis: createDeterministicGlobalSynthesisPolicyManifest(),
        strategicPlanning: createDeterministicStrategicPlanningPolicyManifest(),
        strategicPlanRenewal: createStrategicPlanRenewalPolicyManifest(),
      },
      memoryConsolidation: createCanonicalMemoryConsolidationPolicyManifest(),
      worldProjectionMemoryRetention: createWorldProjectionMemoryRetentionPolicyManifest(),
      socialInteraction: {
        planning: createSocialPlanningPolicyManifest(),
        dialogue: createSocialDialoguePolicyManifest(),
        outcome: createSocialOutcomePolicyManifest(),
      },
      wageRegime: { ...society.wage },
      tax: {
        ...society.tax,
        incomeTaxBrackets: society.tax.incomeTaxBrackets.map((bracket) => ({
          ...bracket,
        })),
      },
      lifestyle: {
        ...society.lifestyle,
        netWorthBoundaries: [...society.lifestyle.netWorthBoundaries],
      },
      consumption: createConsumptionPolicy(economy.goods, useSpace),
      ...(input.townCarryingCapacity === true
        ? {
            externalMarket: {
              enabled: false,
              reason: 'explicit-external-trade-only',
            },
          }
        : { externalMarket: { ...economy.externalMarket } }),
      publicBudget: {
        ...society.publicBudget,
        allocations: society.publicBudget.allocations.map((allocation) => ({
          ...allocation,
        })),
      },
      credit: { ...credit.bank },
      externalTrade: { ...economy.externalTrade },
      enterprise: structuredClone(enterprise.firms),
      applicationQuota: {
        ...society.jobApplication.applicationQuota,
        quotaByResidentialTier: [...society.jobApplication.applicationQuota.quotaByResidentialTier],
      },
      recruitmentCycle: {
        ...society.jobApplication.recruitmentCycle,
        occupationCapacityOverrides: {
          ...society.jobApplication.recruitmentCycle.occupationCapacityOverrides,
        },
      },
      residentialPhysiologyCaps: physiology.residentialCaps.map((cap) => ({ ...cap })),
      sleep: {
        energyRecoveryPerSecond: physiology.sleepEnergyRecoveryPerSecond,
        maxEnergy: physiology.maximum.energy,
        ...(society.housing.upgrade.sleepRecoveryMultipliers === undefined
          ? {}
          : {
              sleepRecoveryMultipliers: {
                ...society.housing.upgrade.sleepRecoveryMultipliers,
              },
            }),
      },
      healthcare: {
        healthRecoveryPerSecond: society.healthcare.healthRecoveryPerSecond,
        maxHealth: physiology.maximum.health,
        treatmentCost: {
          ...society.healthcare.treatmentCost,
        },
      },
      production: {
        ...economy.productionEfficiency,
        physiologyCaps: {
          caps: economy.productionEfficiency.physiologyCaps.caps.map((cap) => ({ ...cap })),
        },
      },
      survival: {
        sleepDeprivation: { ...survival.sleepDeprivation },
        stochasticIllness: { ...survival.stochasticIllness },
        residentialUpkeep: {
          policyVersion: survival.residentialUpkeep.policyVersion,
          costs: survival.residentialUpkeep.costs.map((cost) => ({
            ...cost,
          })),
          arrearsDowngradeThresholdHours: survival.residentialUpkeep.arrearsDowngradeThresholdHours,
          landValueCoefficientPerHour: survival.residentialUpkeep.landValueCoefficientPerHour,
        },
        landValue: { ...survival.landValue },
        ...(input.townCarryingCapacity === true
          ? { physiologicalSafetyNet: { enabled: false, reason: 'no-unfunded-inventory-grants' } }
          : {
              physiologicalSafetyNet: {
                ...survival.physiologicalSafetyNet,
                criticalThresholds: {
                  ...survival.physiologicalSafetyNet.criticalThresholds,
                },
                essentialInventoryTargets: {
                  ...survival.physiologicalSafetyNet.essentialInventoryTargets,
                },
              },
            }),
      },
      residentialUpgrade: {
        ...society.housing.upgrade,
        costs:
          society.housing.upgrade.costs !== undefined
            ? society.housing.upgrade.costs.map((cost) => ({
                targetResidentialTier: cost.targetResidentialTier,
                ...(cost.currencyCost === undefined ? {} : { currencyCost: cost.currencyCost }),
                ...(cost.minEducationScore === undefined
                  ? {}
                  : { minEducationScore: cost.minEducationScore }),
                ...(cost.inventoryCosts === undefined
                  ? {}
                  : { inventoryCosts: { ...cost.inventoryCosts } }),
              }))
            : (society.occupations.jobLadder ?? [])
                .filter((tier) => tier.tier > 1)
                .map((tier) => ({
                  targetResidentialTier: tier.tier,
                  currencyCost: tier.tier * society.housing.upgrade.currencyCostPerTargetTier,
                  minEducationScore: tier.minEducationScore,
                  prerequisiteCommodity: tier.prerequisiteCommodity,
                })),
      },
      residentialAssignment: { ...society.housing.assignment },
      // paper-occupation-catalog-v1 records the paper's rows: the wage regime is its tier's column.
      occupations: society.occupations.occupations.map(({ wageRegime, ...row }) => {
        void wageRegime;
        return row;
      }),
      ...experimentalParameters,
    },
  } as const;
  return {
    ...manifest,
    policyRegistry: createCanonicalPolicyRegistry(manifest, definition),
  } as const;
}

type CanonicalPolicyProvenance = 'paper-derived' | 'repository-defined' | 'experimental';

type CanonicalPolicyRegistryEntry = {
  readonly parameterPath: string;
  readonly policyVersion: string;
  readonly policyVersionKeys: readonly string[];
  readonly provenance: CanonicalPolicyProvenance;
  readonly source: string;
  readonly compatibilityBoundary: string;
};

function createCanonicalPolicyRegistry(
  manifest: {
    readonly policyVersions: Readonly<Record<string, string>>;
    readonly parameters: Readonly<Record<string, unknown>>;
  },
  { economy, enterprise, credit, society, industry }: TownDefinition,
) {
  const entries = [
    registryEntry(
      'townSpatialGraph',
      'town-spatial-graph-v2',
      ['townSpatialGraph'],
      'repository-defined',
      'Paper requires situated agents but does not specify town geometry.',
    ),
    registryEntry(
      'maxPhysiology',
      'canonical-physiology-scale-v1',
      [],
      'repository-defined',
      'Paper names physiology axes; repository calibrates their numeric scale.',
    ),
    registryEntry(
      'satietyRecoveryByCommodity',
      'canonical-food-recovery-v1',
      [],
      'repository-defined',
      'Paper defines food activities but not recovery magnitudes.',
    ),
    registryEntry(
      'laborCost',
      'canonical-labor-physiology-cost-v1',
      [],
      'repository-defined',
      'Paper requires labor-survival coupling but omits numeric depletion rates.',
    ),
    registryEntry(
      'criticalThresholds',
      'canonical-incapacitation-threshold-v1',
      [],
      'repository-defined',
      'Paper requires survival constraints but omits incapacitation thresholds.',
    ),
    registryEntry(
      'educationInvestment',
      'education-investment-v1',
      ['educationInvestment'],
      'repository-defined',
      'Paper requires education investment; repository defines its direct cost.',
    ),
    registryEntry(
      'educationSystem',
      society.education.system.policyVersion,
      ['educationSystem'],
      'repository-defined',
      'The paper models education as a continuous score; discrete levels, the nine-year compulsory stage, thresholds, tuition rates, the employed-study efficiency penalty, the exam-release cadence/quotas/track share, and the vocational-track job-tier bonus are repository-defined.',
    ),
    registryEntry(
      'agentAllocation',
      'canonical-agent-allocation-policy-v1',
      ['educationAccumulation', 'educationOpportunityCost', 'agentActivityTimeAllocation'],
      'repository-defined',
      'Paper defines opportunity cost and planning architecture; repository fixes action durations and scheduling semantics.',
    ),
    registryEntry(
      'agentRegistration',
      'runtime-agent-registration-v3',
      ['agentRegistration'],
      'repository-defined',
      'Public Agent participation is paper-derived; identity and replay semantics are repository-defined.',
    ),
    registryEntry(
      'planning',
      'canonical-planning-composition-v1',
      [
        'globalSynthesis',
        'autonomousObjectiveSelection',
        'externalTradeActionProposer',
        'enterpriseActionProposer',
        'locationAwareActionProposer',
        'socialMatterActionProposer',
        'conflictActionProposer',
        'contextView',
        'strategicPlanning',
        'strategicPlanRenewal',
      ],
      'repository-defined',
      'Branch planning is paper-derived; objective scores and renewal triggers are repository-defined.',
    ),
    registryEntry(
      'memoryConsolidation',
      'dual-process-memory-consolidation-v4',
      ['memoryConsolidation'],
      'paper-derived',
      'Paper specifies dual-process short-term and long-term memory interaction.',
    ),
    registryEntry(
      'worldProjectionMemoryRetention',
      'world-projection-memory-retention-v1',
      ['worldProjectionMemoryRetention'],
      'repository-defined',
      'Projection cache bounds are an operational repository choice.',
    ),
    registryEntry(
      'socialInteraction',
      'canonical-social-interaction-v1',
      ['socialPlanning', 'socialDialogue', 'socialOutcome', 'socialRelationDecay'],
      'repository-defined',
      'Paper requires social interaction and reflection; scoring, decay and transcript evaluation are repository-defined.',
    ),
    registryEntry(
      'wageRegime',
      'wage-regime-v1',
      ['wageRegime'],
      'paper-derived',
      'Paper specifies lower-tier price indexing and higher-tier knowledge-sensitive wages.',
    ),
    registryEntry(
      'tax',
      society.tax.policyVersion,
      ['tax'],
      'repository-defined',
      'The paper does not model taxation; brackets, the neutral rate, the trade tax rate, and the dividend tax rate are repository-defined.',
    ),
    registryEntry(
      'lifestyle',
      'lifestyle-v1',
      ['lifestyle'],
      'repository-defined',
      'The paper does not model wealth-tiered consumption; tier boundaries and the struggling-tier spend cap are repository-defined, benchmarked against the CS2 consumption multiplier.',
    ),
    registryEntry(
      'consumption',
      industry?.useSpacePolicy?.version ?? FINAL_CONSUMPTION_POLICY_VERSION,
      ['consumption'],
      'repository-defined',
      'Final consumption, utility, and durable-good lifetimes are repository-defined extensions that close the household demand loop.',
    ),
    registryEntry(
      'externalMarket',
      economy.externalMarket.policyVersion,
      ['externalMarket'],
      'repository-defined',
      'External reserve rebalancing is a repository-defined liquidity backstop for thin or isolated regional markets.',
    ),
    registryEntry(
      'publicBudget',
      society.publicBudget.policyVersion,
      ['publicBudget'],
      'repository-defined',
      'Treasury reserve and public-service allocation rules are repository-defined extensions that close the fiscal spending loop.',
    ),
    registryEntry(
      'credit',
      credit.bank.policyVersion,
      ['credit'],
      'repository-defined',
      'The paper does not model banking; town-bank deposit/loan rates, the reserve requirement, the missed-payment grace window, and the history-scaled credit-limit schedule are repository-defined.',
    ),
    registryEntry(
      'externalTrade',
      economy.externalTrade.policyVersion,
      ['externalTrade'],
      'repository-defined',
      'The paper does not model external trade; the rolling net-export balance, its 1% decay, and the saturating sqrt-balance price impact are repository-defined, benchmarked against the CS2 TradeSystem.',
    ),
    registryEntry(
      'enterprise',
      enterprise.firms.policyVersion,
      ['enterprise'],
      'repository-defined',
      'Enterprise ownership, capitalization, employment, and closure rules are repository-defined extensions to the agent economy.',
    ),
    registryEntry(
      'applicationQuota',
      'application-quota-v1',
      ['applicationQuota'],
      'paper-derived',
      'Paper specifies residential-tier application quotas.',
    ),
    registryEntry(
      'recruitmentCycle',
      'recruitment-cycle-v1',
      ['recruitmentCycle'],
      'repository-defined',
      'Paper specifies competitive hiring; repository defines cycle duration and capacities.',
    ),
    registryEntry(
      'residentialPhysiologyCaps',
      'residential-physiology-cap-v1',
      [],
      'paper-derived',
      'Paper specifies residential-tier physiological maxima.',
    ),
    registryEntry(
      'sleep',
      'canonical-sleep-recovery-v1',
      [],
      'repository-defined',
      'Paper specifies sleep recovery; repository calibrates its rate.',
    ),
    registryEntry(
      'healthcare',
      'canonical-healthcare-v1',
      [],
      'repository-defined',
      'Paper specifies healthcare activity; repository defines recovery and treatment price.',
    ),
    registryEntry(
      'production',
      'production-efficiency-v2',
      [],
      'repository-defined',
      'Paper defines monotone G(S,E,J,R,H) but not its exact functional form; v2 adds the discrete education-level multiplier on the education factor.',
    ),
    registryEntry(
      'survival',
      'canonical-survival-time-v2',
      ['physiologicalSafetyNet', 'residentialUpkeep', 'landValue', 'stochasticIllness'],
      'repository-defined',
      'Paper requires physiology and safety-net behavior; illness, upkeep, land value and timing parameters are repository-defined.',
    ),
    registryEntry(
      'residentialUpgrade',
      'canonical-residential-upgrade-v1',
      [],
      'repository-defined',
      'Paper specifies tier prerequisites; repository defines currency costs and atomic settlement.',
    ),
    registryEntry(
      'residentialAssignment',
      society.housing.assignment.policyVersion,
      ['residentialAssignment'],
      'repository-defined',
      'Durable home assignment is distinct from physical location; the authority freezes vacancy evidence and deterministic migrant selection.',
    ),
    registryEntry(
      'occupations',
      'paper-occupation-catalog-v1',
      [],
      'paper-derived',
      'AIvilization Appendix occupation and tier catalogs.',
    ),
    // The town-weather entry is appended only when the opt-in switch placed the
    // policy in the manifest, so a weather-off run keeps a manifest identical
    // to pre-weather builds.
    ...AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS.filter(
      (spec) => spec.key in manifest.parameters,
    ).map((spec) =>
      registryEntry(spec.key, spec.policyVersion, [spec.key], 'experimental', spec.registrySource),
    ),
  ] as const satisfies readonly CanonicalPolicyRegistryEntry[];
  const registeredParameterPaths = new Set(entries.map((entry) => entry.parameterPath));
  const registeredPolicyVersionKeys = new Set(entries.flatMap((entry) => entry.policyVersionKeys));
  return {
    schemaVersion: 'canonical-policy-provenance-registry-v1',
    classifications: ['paper-derived', 'repository-defined', 'experimental'],
    entries,
    unregisteredParameterPaths: Object.keys(manifest.parameters)
      .filter((path) => !registeredParameterPaths.has(path))
      .sort(),
    unregisteredPolicyVersionKeys: Object.keys(manifest.policyVersions)
      .filter((key) => !registeredPolicyVersionKeys.has(key))
      .sort(),
  } as const;
}

function registryEntry(
  parameterPath: string,
  policyVersion: string,
  policyVersionKeys: readonly string[],
  provenance: CanonicalPolicyProvenance,
  source: string,
): CanonicalPolicyRegistryEntry {
  return {
    parameterPath,
    policyVersion,
    policyVersionKeys: [...policyVersionKeys],
    provenance,
    source,
    compatibilityBoundary:
      'value-or-semantics-change-requires-new-policy-version-and-replay-boundary',
  };
}

/** The eat policy: what a unit of each edible good restores, derived from profiles when present. */
function createSatietyRecoveryByCommodity(
  goods: GoodsCatalog,
  useSpace?: ReturnType<typeof industryUseSpaceConfigOf>,
): Record<string, number> {
  return Object.fromEntries(
    goods.goods.flatMap((good) => {
      const derived =
        useSpace === undefined ? undefined : useSpaceSatietyRecovery(useSpace, good.name);
      const satiety = useSpace === undefined ? good.satiety : derived;
      return satiety === undefined ? [] : [[good.name, satiety]];
    }),
  );
}

/** final-consumption-v1: the rules come from the use-space profiles when present, else catalog. */
function createConsumptionPolicy(
  goods: GoodsCatalog,
  useSpace?: ReturnType<typeof industryUseSpaceConfigOf>,
): ConsumptionPolicy {
  return {
    policyVersion:
      useSpace === undefined ? FINAL_CONSUMPTION_POLICY_VERSION : useSpace.policy.version,
    rules: Object.fromEntries(
      goods.goods.flatMap((good) => {
        const derived =
          useSpace === undefined ? undefined : useSpaceConsumptionRule(useSpace, good.name);
        const rule = useSpace === undefined ? good.consumption : derived;
        return rule === undefined ? [] : [[good.name, { ...rule }]];
      }),
    ),
  };
}

/** Base wages from the town's occupations (the projection-backed policies index them later). */
function occupationBaseWage(catalog: OccupationCatalog): (occupationName: string) => number {
  return (occupationName) => {
    const occupation = catalog.occupations.find((candidate) => candidate.name === occupationName);
    if (occupation === undefined) {
      throw new Error(`unknown occupation: ${occupationName}`);
    }
    return occupation.baseWage;
  };
}

function residentialAssignmentPolicy(
  terms: ResidentialAssignmentPolicy,
): ResidentialAssignmentPolicy {
  const policy: ResidentialAssignmentPolicy = {
    policyVersion: terms.policyVersion,
    arrivalSelection: terms.arrivalSelection,
    ...(terms.permit === undefined ? {} : { permit: terms.permit }),
  };
  assertValidResidentialAssignmentPolicy(policy);
  return policy;
}
