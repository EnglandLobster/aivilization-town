import {
  calculateDynamicWage,
  calculateStaticWage,
  resolveOccupation,
  type KnowledgePremiumFunction,
  type OccupationCatalog,
  type SortedEducationScores,
} from '@aivilization/society';
import {
  latestMarketPriceIndex,
  populationEducationScores as projectionEducationScores,
  sortedPopulationEducationScores,
  type WorldCommandPolicies,
  type WorldProjection,
} from '@aivilization/world';
import type { WorldCommandPolicyResolver } from './worldCommandPolicySource';

export type ProjectionBackedWagePolicyInput = {
  readonly projection: WorldProjection;
  /** The town's occupations; a wage asked for without them is refused (occupation-catalog-required). */
  readonly occupations: OccupationCatalog | undefined;
  readonly knowledgePremium: KnowledgePremiumFunction;
  readonly shortTermAdjustment?: number;
  readonly maxShortTermAdjustment?: number;
  readonly missingMarketPriceIndexStrategy?: 'error' | 'neutral';
};

/** The occupation catalog is the base policies' own. */
export type ProjectionBackedWorldCommandPoliciesInput = Omit<
  ProjectionBackedWagePolicyInput,
  'occupations'
> & {
  readonly basePolicies: WorldCommandPolicies;
};

export type ProjectionBackedWorldCommandPolicySourceInput = Omit<
  ProjectionBackedWorldCommandPoliciesInput,
  'projection'
>;

export function createProjectionBackedWageCalculator(
  input: ProjectionBackedWagePolicyInput,
): (occupationName: string) => number {
  const overallPriceChangeRatio = resolveLatestOverallPriceChangeRatio(
    input.projection,
    input.missingMarketPriceIndexStrategy ?? 'error',
  );
  // Read when a dynamic wage is asked for, so a town nobody lives in (yet) still has policies.
  // Sorted once per world revision and shared by every wage read against it.
  let populationEducationScores: SortedEducationScores | undefined;

  const shortTermAdjustment = input.shortTermAdjustment ?? 0;
  const maxShortTermAdjustment = input.maxShortTermAdjustment ?? Math.abs(shortTermAdjustment);

  return (occupationName) => {
    const catalog = input.occupations;
    if (catalog === undefined) throw new Error('occupation-catalog-required');
    const occupation = resolveOccupation({ occupationName, catalog });
    if (occupation.wageRegime === 'static') {
      return calculateStaticWage({
        occupationName,
        overallPriceChangeRatio,
        catalog,
      });
    }

    populationEducationScores ??= sortedPopulationEducationScores(
      extractPopulationEducationScores(input.projection),
    );
    return calculateDynamicWage({
      occupationName,
      populationEducationScores,
      overallPriceChangeRatio,
      shortTermAdjustment,
      maxShortTermAdjustment,
      knowledgePremium: input.knowledgePremium,
      catalog,
    });
  };
}

export function createProjectionBackedWorldCommandPolicies(
  input: ProjectionBackedWorldCommandPoliciesInput,
): WorldCommandPolicies {
  const governance = input.projection.governance;
  return {
    ...input.basePolicies,
    ...(governance?.tax === undefined
      ? {}
      : {
          tax: {
            ...governance.tax,
            incomeTaxBrackets: governance.tax.incomeTaxBrackets.map((bracket) => ({ ...bracket })),
          },
        }),
    ...(governance?.publicBudget === undefined
      ? {}
      : {
          publicBudget: {
            ...governance.publicBudget,
            allocations: governance.publicBudget.allocations.map((allocation) => ({
              ...allocation,
            })),
          },
        }),
    ...(governance?.subsidy === undefined
      ? {}
      : {
          safetyNetSubsidy: {
            minimumBalance: governance.subsidy.minimumBalance,
            maxSubsidy: governance.subsidy.maxSubsidy,
          },
        }),
    wageCalculator: createProjectionBackedWageCalculator({
      projection: input.projection,
      occupations: input.basePolicies.occupations,
      knowledgePremium: input.knowledgePremium,
      ...(input.shortTermAdjustment === undefined
        ? {}
        : { shortTermAdjustment: input.shortTermAdjustment }),
      ...(input.maxShortTermAdjustment === undefined
        ? {}
        : { maxShortTermAdjustment: input.maxShortTermAdjustment }),
      ...(input.missingMarketPriceIndexStrategy === undefined
        ? {}
        : { missingMarketPriceIndexStrategy: input.missingMarketPriceIndexStrategy }),
    }),
    ...(input.basePolicies.jobApplication === undefined
      ? {}
      : {
          jobApplication: {
            ...input.basePolicies.jobApplication,
            // Nobody to compare with in an empty town: no application can be made there either.
            populationEducationScores: projectionEducationScores(input.projection.agents),
          },
        }),
  };
}

export function createProjectionBackedWorldCommandPolicySource(
  input: ProjectionBackedWorldCommandPolicySourceInput,
): WorldCommandPolicyResolver {
  return (projection) =>
    createProjectionBackedWorldCommandPolicies({
      basePolicies: input.basePolicies,
      projection,
      knowledgePremium: input.knowledgePremium,
      ...(input.shortTermAdjustment === undefined
        ? {}
        : { shortTermAdjustment: input.shortTermAdjustment }),
      ...(input.maxShortTermAdjustment === undefined
        ? {}
        : { maxShortTermAdjustment: input.maxShortTermAdjustment }),
      ...(input.missingMarketPriceIndexStrategy === undefined
        ? {}
        : { missingMarketPriceIndexStrategy: input.missingMarketPriceIndexStrategy }),
    });
}

function extractPopulationEducationScores(projection: WorldProjection): readonly number[] {
  const scores = projectionEducationScores(projection.agents);
  if (scores.length === 0) {
    throw new Error('projection-backed wage policy requires at least one agent education score');
  }

  return scores;
}

function resolveLatestOverallPriceChangeRatio(
  projection: WorldProjection,
  missingMarketPriceIndexStrategy: 'error' | 'neutral',
): number {
  const firstIndex = projection.marketPriceIndices[0];
  if (firstIndex === undefined) {
    if (missingMarketPriceIndexStrategy === 'neutral') {
      return 1;
    }
    throw new Error('projection-backed wage policy requires at least one market price index');
  }

  // The first index with the greatest recordedAt, read once per recorded list.
  const latestIndex = latestMarketPriceIndex(projection.marketPriceIndices) ?? firstIndex;
  if (!Number.isFinite(latestIndex.overall) || latestIndex.overall <= 0) {
    throw new Error('latest market price index overall must be positive');
  }

  return latestIndex.overall;
}
