/**
 * `attribute-experience-v1`: body and mood consequences read a batch's attributes (W2a Track K).
 *
 * The W1 `resident-mood-v2` meal path is the special case: a meal's `hot` / `freshlyMade` /
 * `seated` flags become thresholds on declared attribute dimensions, and the same contribution
 * function computes the mood and stress deltas. A town without the attribute space keeps the W1
 * path untouched; a town with it gets the same numbers from coordinates instead of booleans.
 *
 * No dimension name is hardcoded: the definition supplies the mapping (AGENTS.md §2). Effects are
 * bounded per consumption; none of them is a ranking score.
 */
import {
  mealExperienceContribution,
  RESIDENT_MOOD_V2_TERMS,
  type MealExperienceAttributes,
} from '../mealExperienceV2';

export const ATTRIBUTE_EXPERIENCE_POLICY_VERSION = 'attribute-experience-v1' as const;
export type AttributeExperiencePolicyVersion = typeof ATTRIBUTE_EXPERIENCE_POLICY_VERSION;

export type AttributeBodyTarget = 'satiety' | 'health' | 'energy';

export type AttributeBodyTerm = {
  readonly dimensionId: string;
  readonly target: AttributeBodyTarget;
  /** Effect per unit of the dimension above its floor. */
  readonly perUnit: number;
  /** A single consumption cannot move the target further than this. */
  readonly max: number;
};

export type AttributeMealThreshold = {
  readonly dimensionId: string;
  readonly threshold: number;
};

export type AttributeExperiencePolicy = {
  readonly version: AttributeExperiencePolicyVersion;
  readonly body: readonly AttributeBodyTerm[];
  /** The W1 mood-v2 special case: each flag is a threshold on a declared dimension. */
  readonly meal: {
    readonly hot: AttributeMealThreshold;
    readonly freshlyMade: AttributeMealThreshold;
    readonly seated: AttributeMealThreshold;
  };
};

export type AttributeBodyConsequences = {
  readonly satietyDelta: number;
  readonly healthDelta: number;
  readonly energyDelta: number;
};

export type AttributeMoodConsequences = {
  readonly moodDelta: number;
  readonly stressDelta: number;
  /** The W1 boolean view this consequence reduces to. */
  readonly attributes: MealExperienceAttributes;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const above = (value: number | undefined, threshold: number): boolean =>
  value !== undefined && value >= threshold;

/** Body consequences from coordinates, each target bounded by its own `max`. */
export function attributeBodyConsequences(
  attributes: Readonly<Record<string, number>>,
  policy: AttributeExperiencePolicy,
): AttributeBodyConsequences {
  const totals: Record<AttributeBodyTarget, number> = { satiety: 0, health: 0, energy: 0 };
  for (const term of policy.body) {
    const raw = attributes[term.dimensionId];
    if (raw === undefined || !Number.isFinite(raw)) continue;
    totals[term.target] += term.perUnit * Math.max(0, raw);
  }
  return {
    satietyDelta: clamp(
      totals.satiety,
      0,
      policy.body.find((t) => t.target === 'satiety')?.max ?? 0,
    ),
    healthDelta: clamp(totals.health, 0, policy.body.find((t) => t.target === 'health')?.max ?? 0),
    energyDelta: clamp(totals.energy, 0, policy.body.find((t) => t.target === 'energy')?.max ?? 0),
  };
}

/** Turn coordinates into the W1 meal flags using the definition's thresholds. */
export function mealExperienceAttributesFromCoordinates(
  attributes: Readonly<Record<string, number>>,
  policy: AttributeExperiencePolicy,
): MealExperienceAttributes {
  return {
    hot: above(attributes[policy.meal.hot.dimensionId], policy.meal.hot.threshold),
    freshlyMade: above(
      attributes[policy.meal.freshlyMade.dimensionId],
      policy.meal.freshlyMade.threshold,
    ),
    seated: above(attributes[policy.meal.seated.dimensionId], policy.meal.seated.threshold),
  };
}

/**
 * Mood consequences from coordinates. This *is* W1 `resident-mood-v2` with the flags derived from
 * attributes, so the caps (`maxMoodGainPerMeal`, `maxStressReliefPerMeal`) are the same numbers.
 */
export function attributeMoodConsequences(
  attributes: Readonly<Record<string, number>>,
  policy: AttributeExperiencePolicy,
): AttributeMoodConsequences {
  const flags = mealExperienceAttributesFromCoordinates(attributes, policy);
  const contribution = mealExperienceContribution(flags);
  return {
    moodDelta: contribution.moodDelta,
    stressDelta: contribution.stressDelta,
    attributes: flags,
  };
}

/** The fixed caps the W1 mood-v2 special case keeps; exposed so a test can pin the identity. */
export const ATTRIBUTE_MOOD_CAPS = {
  maxMoodGainPerMeal: RESIDENT_MOOD_V2_TERMS.maxMoodGainPerMeal,
  maxStressReliefPerMeal: RESIDENT_MOOD_V2_TERMS.maxStressReliefPerMeal,
} as const;
