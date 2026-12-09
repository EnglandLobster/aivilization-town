/**
 * `skill-tiers-v1` feature module (W1 Track C): one policy key, one definition clause and the
 * activation checks a town must pass before the qualification mechanism runs.
 *
 * The registry row lives in `w1FeatureRegistry.ts`; this module only names the row, reads
 * `w1.skills` and turns it into the pure mechanism's policy. The feature adds no tool schema and no
 * Skill page in W1 (RFC §5.4), and is off unless the town explicitly enables it.
 */
import {
  assertSkillTierPolicy,
  createSkillTierLedger,
  type SkillTierPolicy,
} from '@aivilization/society';
import type { TownDefinition, W1Terms } from '@aivilization/world';
import { w1Feature, type W1FeatureKey, type W1FeatureRegistration } from './w1FeatureRegistry';

export const SKILL_TIERS_V1_KEY = 'skill-tiers-v1' as const satisfies W1FeatureKey;

/** The registry row this module owns; a test ties the two so a rename cannot drift. */
export const SKILL_TIERS_V1_REGISTRATION: W1FeatureRegistration = w1Feature(SKILL_TIERS_V1_KEY);

export type SkillTiersV1Terms = W1Terms['skills'];

/** True only when the feature and every declared dependency are explicitly enabled. */
export function skillTiersV1Active(enabled: readonly W1FeatureKey[]): boolean {
  const set = new Set(enabled);
  return (
    set.has(SKILL_TIERS_V1_KEY) &&
    SKILL_TIERS_V1_REGISTRATION.dependsOn.every((dependency) => set.has(dependency))
  );
}

/** The definition's skill calibration, or undefined when the town carries no W1 part. */
export function skillTiersV1Terms(definition: TownDefinition): SkillTiersV1Terms | undefined {
  return definition.w1?.skills;
}

/** The pure mechanism's policy; it deliberately excludes founding facts, which are ledger data. */
export function skillTiersV1Policy(terms: SkillTiersV1Terms): SkillTierPolicy {
  return {
    version: terms.version,
    industryTags: [...terms.industryTags],
    practiceHoursToTier: [...terms.practiceHoursToTier],
  };
}

/**
 * A town's skill clauses must be runnable before the feature is enabled: valid tags and thresholds,
 * and founding facts that name a known tag (checked by constructing the founding ledger).
 */
export function assertSkillTiersV1Terms(terms: SkillTiersV1Terms): void {
  try {
    const policy = skillTiersV1Policy(terms);
    assertSkillTierPolicy(policy);
    createSkillTierLedger(policy, terms.foundingQualifications);
  } catch (error) {
    throw new Error(
      `invalid-skill-tiers-v1-terms:${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** The policy a chosen town runs, or `undefined` when the feature is off. */
export function skillTiersV1PolicyOf(definition: TownDefinition): SkillTierPolicy | undefined {
  const terms = definition.w1?.skills;
  if (terms === undefined) return undefined;
  assertSkillTiersV1Terms(terms);
  return skillTiersV1Policy(terms);
}

/** The feature adds no catalog entry in W1; the reserved fragment stays empty. */
export function skillTiersV1CatalogFragment(): {
  readonly feature: typeof SKILL_TIERS_V1_KEY;
  readonly tools: readonly unknown[];
  readonly skillPages: readonly string[];
} {
  return { feature: SKILL_TIERS_V1_KEY, tools: [], skillPages: [] };
}
