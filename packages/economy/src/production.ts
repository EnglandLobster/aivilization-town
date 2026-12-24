import type { ProductionRecipe } from './goods';

export type ProductionEfficiencyPhysiologyCap = {
  readonly residentialTier: number;
  readonly maxEnergy: number;
  readonly maxSatiety: number;
  readonly maxHealth: number;
};

export type ProductionEfficiencyPhysiologyCapPolicy = {
  readonly caps: readonly ProductionEfficiencyPhysiologyCap[];
};

export type ProductionEfficiencyPolicy = {
  readonly minEfficiency: number;
  readonly educationScoreForMaxEfficiency: number;
  /**
   * Per-level multiplier on the education efficiency factor
   * (production-efficiency-v2), indexed by discrete education level. The
   * multiplied factor is still clamped to [0, 1]. Applies only when the agent
   * state carries `educationLevel`; agents without a level keep the legacy
   * score-only factor, so continuous-score runs are unchanged.
   */
  readonly educationLevelMultipliers?: readonly number[];
  readonly physiologyCaps?: ProductionEfficiencyPhysiologyCapPolicy;
  readonly residentialTierForMaxEfficiency?: number;
};

export type ProductionRecipeOverride = {
  readonly output: string;
} & Partial<Omit<ProductionRecipe, 'output'>>;

/** Why a production-efficiency policy is invalid, or `undefined` when it is valid. */
export function productionEfficiencyPolicyError(
  policy: ProductionEfficiencyPolicy,
): string | undefined {
  const minEfficiencyError = validateMinEfficiency(policy.minEfficiency);
  if (minEfficiencyError !== undefined) {
    return minEfficiencyError;
  }
  if (
    !Number.isFinite(policy.educationScoreForMaxEfficiency) ||
    policy.educationScoreForMaxEfficiency <= 0
  ) {
    return 'educationScoreForMaxEfficiency must be positive';
  }
  const levelMultipliersError = validateEducationLevelMultipliers(policy.educationLevelMultipliers);
  if (levelMultipliersError !== undefined) {
    return levelMultipliersError;
  }
  if (
    policy.residentialTierForMaxEfficiency !== undefined &&
    !isPositiveFinite(policy.residentialTierForMaxEfficiency)
  ) {
    return 'residentialTierForMaxEfficiency must be positive';
  }
  return validatePhysiologyCapsPolicy(policy.physiologyCaps);
}

function validateEducationLevelMultipliers(
  multipliers: readonly number[] | undefined,
): string | undefined {
  if (multipliers === undefined) {
    return undefined;
  }
  if (multipliers.length === 0) {
    return 'educationLevelMultipliers must not be empty';
  }
  for (const multiplier of multipliers) {
    if (!isPositiveFinite(multiplier)) {
      return 'educationLevelMultipliers entries must be positive';
    }
  }
  return undefined;
}

function validatePhysiologyCapsPolicy(
  policy: ProductionEfficiencyPhysiologyCapPolicy | undefined,
): string | undefined {
  if (policy === undefined) {
    return undefined;
  }
  if (policy.caps.length === 0) {
    return 'physiologyCaps.caps must not be empty';
  }

  const residentialTiers = new Set<number>();
  for (const cap of policy.caps) {
    if (!Number.isInteger(cap.residentialTier) || cap.residentialTier <= 0) {
      return 'physiology cap residentialTier must be a positive integer';
    }
    if (residentialTiers.has(cap.residentialTier)) {
      return `duplicate physiology cap for residentialTier ${cap.residentialTier}`;
    }
    residentialTiers.add(cap.residentialTier);

    if (!isPositiveFinite(cap.maxEnergy)) {
      return 'physiology cap maxEnergy must be positive';
    }
    if (!isPositiveFinite(cap.maxSatiety)) {
      return 'physiology cap maxSatiety must be positive';
    }
    if (!isPositiveFinite(cap.maxHealth)) {
      return 'physiology cap maxHealth must be positive';
    }
  }
  return undefined;
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function validateMinEfficiency(value: number): string | undefined {
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    return 'minEfficiency must be within (0, 1]';
  }
  return undefined;
}
