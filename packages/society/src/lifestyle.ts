export type LifestylePolicy = {
  readonly policyVersion: string;
  // Strictly increasing net-worth ceilings, exactly 3 entries:
  // netWorth < boundaries[0] → struggling; < boundaries[1] → stable;
  // < boundaries[2] → comfortable; otherwise affluent.
  readonly netWorthBoundaries: readonly [number, number, number];
  // Struggling-tier cap on non-survival spending, as a share (0..1) of the
  // spendable balance. Survival spending (food purchases, medical treatment)
  // is exempt.
  readonly strugglingNonSurvivalSpendCapRatio: number;
  /**
   * Optional wellbeing modulation range for the cap (town-wellbeing
   * interlock): the effective ratio = base × multiplier, the multiplier
   * lerping inside this range by (wellbeing − 50)/100. The FINAL ratio is
   * clamped to [0, 1] so a valid base can never produce a downstream-invalid
   * share. Absent keeps the static ratio.
   */
  readonly wellbeingSpendCapMultiplierRange?: readonly [number, number];
  readonly source: string;
};

export function assertValidLifestylePolicy(policy: LifestylePolicy): void {
  if (policy.policyVersion.trim().length === 0) {
    throw new Error('lifestyle policyVersion must not be empty');
  }
  const boundaries = policy.netWorthBoundaries;
  if (boundaries.length !== 3) {
    throw new Error('lifestyle netWorthBoundaries must contain exactly 3 boundaries');
  }
  boundaries.forEach((boundary, index) => {
    if (!Number.isFinite(boundary)) {
      throw new Error('lifestyle netWorthBoundaries must be finite');
    }
    if (index > 0 && boundary <= (boundaries[index - 1] ?? Number.NEGATIVE_INFINITY)) {
      throw new Error('lifestyle netWorthBoundaries must be strictly increasing');
    }
  });
  const ratio = policy.strugglingNonSurvivalSpendCapRatio;
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
    throw new Error('lifestyle strugglingNonSurvivalSpendCapRatio must be between 0 and 1');
  }
  const range = policy.wellbeingSpendCapMultiplierRange;
  if (
    range !== undefined &&
    (!Number.isFinite(range[0]) ||
      !Number.isFinite(range[1]) ||
      range[0] <= 0 ||
      range[1] < range[0])
  ) {
    throw new Error('lifestyle wellbeingSpendCapMultiplierRange must be [positive min, max ≥ min]');
  }
}
