/**
 * `skill-tiers-v1` contract (W1.1): an earned qualification fact per person and industry tag with
 * three tiers. The fact is owned by `society`; a process asks through a port "which tier does this
 * person hold for this tag" and never reads a wage table. A higher tier can cover lower-tier work;
 * a tier is never lost except by an explicit revocation fact.
 *
 * Contract only: earning through practice, training, exam or education is a later track.
 */

export const SKILL_TIERS_VERSION = 'skill-tiers-v1' as const;
export type SkillTiersVersion = typeof SKILL_TIERS_VERSION;

export const SKILL_TIER_LEVELS = ['general', 'skilled', 'professional'] as const;
export type SkillTierLevel = (typeof SKILL_TIER_LEVELS)[number];

/** How a qualification was earned. The list is closed; `revoked` is a separate fact below. */
export const QUALIFICATION_ORIGINS = [
  'practice',
  'training',
  'exam',
  'education',
  'founding',
] as const;
export type QualificationOriginKind = (typeof QUALIFICATION_ORIGINS)[number];

/** One person's earned tier in one industry tag. */
export type SkillTierQualificationFact = {
  readonly version: SkillTiersVersion;
  readonly residentId: string;
  /** The industry tag shared with process recipes and sector tax. */
  readonly industryTag: string;
  readonly tier: SkillTierLevel;
  readonly origin: QualificationOriginKind;
  readonly earnedAt: number;
};

/** An explicit loss of a qualification; the only way a tier goes down. */
export type QualificationRevocationFact = {
  readonly version: SkillTiersVersion;
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierLevel;
  readonly revokedAt: number;
  readonly reason: string;
};

const TIER_RANK: Readonly<Record<SkillTierLevel, number>> = {
  general: 0,
  skilled: 1,
  professional: 2,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The numeric rank of a tier (higher covers lower). */
export function skillTierRank(tier: SkillTierLevel): number {
  return TIER_RANK[tier];
}

/** True when a person holding `held` may do work a recipe requires at `required`. */
export function skillTierCovers(held: SkillTierLevel, required: SkillTierLevel): boolean {
  return skillTierRank(held) >= skillTierRank(required);
}

/** Throws `invalid-skill-qualification:<detail>`. */
export function assertSkillTierQualificationFact(fact: SkillTierQualificationFact): void {
  if (!isRecord(fact)) throw new Error('invalid-skill-qualification:shape');
  if (fact.version !== SKILL_TIERS_VERSION)
    throw new Error(`invalid-skill-qualification:version:${String(fact.version)}`);
  if (!isName(fact.residentId)) throw new Error('invalid-skill-qualification:resident');
  if (!isName(fact.industryTag)) throw new Error('invalid-skill-qualification:tag');
  if (!(SKILL_TIER_LEVELS as readonly unknown[]).includes(fact.tier))
    throw new Error(`invalid-skill-qualification:tier:${String(fact.tier)}`);
  if (!(QUALIFICATION_ORIGINS as readonly unknown[]).includes(fact.origin))
    throw new Error(`invalid-skill-qualification:origin:${String(fact.origin)}`);
  if (!isTime(fact.earnedAt)) throw new Error('invalid-skill-qualification:earned-at');
}

/** Throws `invalid-qualification-revocation:<detail>`. */
export function assertQualificationRevocationFact(fact: QualificationRevocationFact): void {
  if (!isRecord(fact)) throw new Error('invalid-qualification-revocation:shape');
  if (fact.version !== SKILL_TIERS_VERSION)
    throw new Error(`invalid-qualification-revocation:version:${String(fact.version)}`);
  if (!isName(fact.residentId)) throw new Error('invalid-qualification-revocation:resident');
  if (!isName(fact.industryTag)) throw new Error('invalid-qualification-revocation:tag');
  if (!(SKILL_TIER_LEVELS as readonly unknown[]).includes(fact.tier))
    throw new Error(`invalid-qualification-revocation:tier:${String(fact.tier)}`);
  if (!isTime(fact.revokedAt)) throw new Error('invalid-qualification-revocation:at');
  if (!isName(fact.reason)) throw new Error('invalid-qualification-revocation:reason');
}

/**
 * The highest tier a set of facts supports for a person and tag, ignoring a revocation at or after
 * `at`. An absent fact is `undefined`: the caller decides whether general labor is open by default.
 */
export function heldSkillTier(
  facts: readonly SkillTierQualificationFact[],
  residentId: string,
  industryTag: string,
): SkillTierLevel | undefined {
  let held: SkillTierLevel | undefined;
  for (const fact of facts) {
    if (fact.residentId !== residentId || fact.industryTag !== industryTag) continue;
    if (held === undefined || skillTierRank(fact.tier) > skillTierRank(held)) held = fact.tier;
  }
  return held;
}
