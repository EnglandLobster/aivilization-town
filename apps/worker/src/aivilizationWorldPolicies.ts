import {
  assertValidResidentialAssignmentPolicy,
  residentialTierUpgradePolicy,
  type ConsumptionPolicy,
  type OccupationCatalog,
  type ResidentialAssignmentPolicy,
} from '@aivilization/society';
import type { GoodsCatalog } from '@aivilization/economy';
import {
  populationEducationScores,
  type TownDefinition,
  type WorldCommandPolicies,
  industryUseSpaceConfigOf,
  useSpaceConsumptionRule,
  useSpaceSatietyRecovery,
} from '@aivilization/world';
import { CANONICAL_TRADE_ACTIVITY_DURATION_SECONDS } from './educationOpportunityCost';
import { commercePolicies } from './featureTerms';
import type { WorldCommandPolicyResolver } from './worldCommandPolicySource';
import { createProjectionBackedWorldCommandPolicies } from './wagePolicy';

/** final-consumption-v1 is the mechanism; which goods are final consumption goods is town data. */
const FINAL_CONSUMPTION_POLICY_VERSION = 'final-consumption-v1';

/** The town's world command policies, assembled from its definition. */
export function createAivilizationWorldCommandPolicies(
  randomSeed: string,
  commerce: boolean,
  definition: TownDefinition,
): WorldCommandPolicyResolver {
  const wage = definition.society.wage;
  return (projection) => {
    // The snapshot depends on the projection only through the population's education scores, which
    // it carries in `jobApplication`; everything else is built once per resolver inputs and shared.
    const snapshot = memoizedSnapshot(randomSeed, commerce, definition);
    const basePolicies =
      snapshot.jobApplication === undefined
        ? snapshot
        : {
            ...snapshot,
            jobApplication: {
              ...snapshot.jobApplication,
              // One array per agents record, shared by every resolve against the same world revision.
              populationEducationScores: populationEducationScores(projection.agents),
            },
          };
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
 * Snapshots without population scores, by definition (identity) and the plain inputs. Shared
 * snapshots are read-only like every `WorldCommandPolicies` (its type is readonly).
 */
const snapshotsByDefinition = new WeakMap<TownDefinition, Map<string, WorldCommandPolicies>>();
function memoizedSnapshot(
  randomSeed: string,
  commerce: boolean,
  definition: TownDefinition,
): WorldCommandPolicies {
  let byInputs = snapshotsByDefinition.get(definition);
  if (byInputs === undefined)
    snapshotsByDefinition.set(definition, (byInputs = new Map<string, WorldCommandPolicies>()));
  const key = `${commerce}:${randomSeed}`;
  let snapshot = byInputs.get(key);
  if (snapshot === undefined)
    byInputs.set(key, (snapshot = policiesSnapshot(randomSeed, commerce, definition)));
  return snapshot;
}

function policiesSnapshot(
  randomSeed: string,
  commerce: boolean,
  definition: TownDefinition,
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
  return {
    randomSeed,
    ...(commerce ? commercePolicies(definition) : {}),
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
    educationSystem: structuredClone(society.education.system),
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
    externalMarket: { ...economy.externalMarket },
    publicBudget: {
      ...society.publicBudget,
      allocations: society.publicBudget.allocations.map((allocation) => ({ ...allocation })),
    },
    credit: { ...credit.bank },
    externalTrade: { ...economy.externalTrade },
    enterprise: structuredClone(enterprise.firms),
    jobApplication: {
      populationEducationScores: [],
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
