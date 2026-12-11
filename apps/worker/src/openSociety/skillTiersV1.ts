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

type SkillTiersV1Terms = W1Terms['skills'];

/** The pure mechanism's policy; it deliberately excludes founding facts, which are ledger data. */
function skillTiersV1Policy(terms: SkillTiersV1Terms): SkillTierPolicy {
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
function assertSkillTiersV1Terms(terms: SkillTiersV1Terms): void {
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
