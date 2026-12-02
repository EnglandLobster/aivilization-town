import {
  occupationRequirements,
  resolveOccupation,
  type OccupationCatalog,
} from './occupation-catalog';

export type OccupationAgentState = {
  readonly residentialTier: number;
  readonly educationScore: number;
};

export type OccupationApplicationAgentState = OccupationAgentState & {
  readonly inventory: Readonly<Record<string, number>>;
};

export type OccupationApplicationRejectionReason =
  | 'residential-tier-too-low'
  | 'education-too-low'
  | 'missing-prerequisite';

export type OccupationApplicationDecision =
  | {
      readonly status: 'accepted';
      readonly occupationName: string;
      readonly jobTier: number;
      readonly effectiveEducationThreshold: number;
      readonly consumedInventory: Readonly<Record<string, number>>;
    }
  | {
      readonly status: 'rejected';
      readonly reason: OccupationApplicationRejectionReason;
      readonly detail: string;
    };

/**
 * A population's education scores sorted ascending, made once by `sortEducationScores` so that
 * repeated quantile reads (every wage and every admission against the same population) do not copy
 * and sort the whole population again. Holding the sorted copy, and knowing when it is stale, is
 * the caller's business: this module keeps no cache.
 */
export type SortedEducationScores = {
  readonly kind: 'sorted-education-scores';
  readonly ascending: readonly number[];
};

/** A population's education scores: as they come (sorted on every read), or sorted once. */
export type EducationScores = readonly number[] | SortedEducationScores;

/** The one ordering every knowledge-threshold quantile reads. */
export function sortEducationScores(scores: readonly number[]): SortedEducationScores {
  return {
    kind: 'sorted-education-scores',
    ascending: [...scores].sort((left, right) => left - right),
  };
}

function ascendingEducationScores(scores: EducationScores): readonly number[] {
  return 'ascending' in scores ? scores.ascending : sortEducationScores(scores).ascending;
}

export function calculateDynamicKnowledgeThreshold(input: {
  readonly educationScores: EducationScores;
  readonly eligibilityShare: number;
}): number {
  assertEligibilityShare(input.eligibilityShare);
  const sortedScores = ascendingEducationScores(input.educationScores);
  if (sortedScores.length === 0) {
    throw new Error('educationScores must not be empty');
  }

  const quantileProbability = 1 - input.eligibilityShare;
  const index = Math.ceil(quantileProbability * sortedScores.length) - 1;
  return sortedScores[Math.max(0, Math.min(sortedScores.length - 1, index))] ?? 0;
}

export function calculateEffectiveKnowledgeThreshold(input: {
  readonly educationScores: EducationScores;
  readonly educationFloor: number;
  readonly eligibilityShare: number;
}): number {
  assertNonNegativeFinite(input.educationFloor, 'educationFloor');
  return Math.max(
    input.educationFloor,
    calculateDynamicKnowledgeThreshold({
      educationScores: input.educationScores,
      eligibilityShare: input.eligibilityShare,
    }),
  );
}

export function isEligibleForOccupation(input: {
  readonly occupationName: string;
  readonly agent: OccupationAgentState;
  readonly populationEducationScores: EducationScores;
  readonly catalog: OccupationCatalog;
}): boolean {
  const occupation = resolveOccupation(input);
  const threshold = calculateEffectiveKnowledgeThreshold({
    educationScores: input.populationEducationScores,
    educationFloor: occupation.educationFloor,
    eligibilityShare: occupation.eligibilityShare,
  });

  return (
    input.agent.residentialTier >= occupation.minResidentialTier &&
    input.agent.educationScore >= threshold
  );
}

export function evaluateOccupationApplication(input: {
  readonly occupationName: string;
  readonly agent: OccupationApplicationAgentState;
  readonly populationEducationScores: EducationScores;
  readonly catalog: OccupationCatalog;
}): OccupationApplicationDecision {
  const occupation = resolveOccupation(input);
  const required = occupationRequirements(occupation, input.catalog);
  // The ladder's education minimum raises the floor; max(floor, quantile) is unchanged by order.
  const effectiveEducationThreshold = calculateEffectiveKnowledgeThreshold({
    educationScores: input.populationEducationScores,
    educationFloor: required.educationFloor,
    eligibilityShare: occupation.eligibilityShare,
  });

  return evaluateOccupationRequirements({
    occupationName: occupation.name,
    jobTier: occupation.jobTier,
    agent: input.agent,
    minimumResidentialTier: required.minimumResidentialTier,
    effectiveEducationThreshold,
    prerequisiteCommodity: required.prerequisiteCommodity,
  });
}

/** Shared admission effect: policy supplies requirements; the actor supplies actual holdings and knowledge. */
export function evaluateOccupationRequirements(input: {
  readonly occupationName: string;
  readonly jobTier: number;
  readonly agent: OccupationApplicationAgentState;
  readonly minimumResidentialTier: number;
  readonly effectiveEducationThreshold: number;
  readonly prerequisiteCommodity: string | null;
}): OccupationApplicationDecision {
  if (input.agent.residentialTier < input.minimumResidentialTier) {
    return rejectOccupationApplication(
      'residential-tier-too-low',
      `residentialTier requires ${input.minimumResidentialTier}, available ${input.agent.residentialTier}`,
    );
  }
  if (input.agent.educationScore < input.effectiveEducationThreshold) {
    return rejectOccupationApplication(
      'education-too-low',
      `educationScore requires ${input.effectiveEducationThreshold}, available ${input.agent.educationScore}`,
    );
  }

  const prerequisiteCommodity = input.prerequisiteCommodity;
  const consumedInventory = prerequisiteCommodity === null ? {} : { [prerequisiteCommodity]: 1 };
  for (const [itemName, requiredQuantity] of Object.entries(consumedInventory)) {
    const availableQuantity = input.agent.inventory[itemName] ?? 0;
    if (availableQuantity < requiredQuantity) {
      return rejectOccupationApplication(
        'missing-prerequisite',
        `${itemName} requires ${requiredQuantity}, available ${availableQuantity}`,
      );
    }
  }

  return {
    status: 'accepted',
    occupationName: input.occupationName,
    jobTier: input.jobTier,
    effectiveEducationThreshold: input.effectiveEducationThreshold,
    consumedInventory,
  };
}

export function calculateApplicationQuota(input: {
  readonly residentialTier: number;
  readonly quotaByResidentialTier: readonly number[];
}): number {
  if (!Number.isInteger(input.residentialTier) || input.residentialTier < 1) {
    throw new Error('residentialTier must be a positive integer');
  }
  if (input.quotaByResidentialTier.length === 0) {
    throw new Error('quotaByResidentialTier must not be empty');
  }

  let previousQuota = 0;
  for (const quota of input.quotaByResidentialTier) {
    if (!Number.isInteger(quota) || quota < 0) {
      throw new Error('quotaByResidentialTier values must be non-negative integers');
    }
    if (quota < previousQuota) {
      throw new Error('quotaByResidentialTier must be non-decreasing');
    }
    previousQuota = quota;
  }

  const index = Math.min(input.residentialTier - 1, input.quotaByResidentialTier.length - 1);
  return input.quotaByResidentialTier[index] ?? 0;
}

function rejectOccupationApplication(
  reason: OccupationApplicationRejectionReason,
  detail: string,
): OccupationApplicationDecision {
  return { status: 'rejected', reason, detail };
}

function assertEligibilityShare(value: number): void {
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new Error('eligibilityShare must be within (0, 1]');
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative`);
  }
}
