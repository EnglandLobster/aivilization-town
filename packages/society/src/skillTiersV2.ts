/**
 * `skill-tiers-v2` contract (W2a.1): five earned tiers and apprenticeship terms (RFC §4 D14).
 *
 * A tier is an objective certificate that never decays; the paths that earn it are definition data
 * and arrive with Track H. An apprenticeship is an employment agreement carrying a training
 * obligation: while the master is present, practice hours count by a definition factor.
 *
 * W1's three tiers stay valid; this contract widens the closed set and adds the apprentice clause.
 */

export const SKILL_TIERS_V2_VERSION = 'skill-tiers-v2' as const;
export type SkillTiersV2Version = typeof SKILL_TIERS_V2_VERSION;

/** The five tiers from least to most qualified. */
export const SKILL_TIERS_V2 = [
  'apprentice',
  'general',
  'skilled',
  'professional',
  'master',
] as const;
export type SkillTierV2 = (typeof SKILL_TIERS_V2)[number];

/** One tier's definition: the practice or exam path that earns it. */
export type SkillTierRule = {
  readonly tier: SkillTierV2;
  readonly practiceHours: number;
  readonly requiresExam: boolean;
};

/** The apprenticeship clause: a job agreement with a training obligation. */
export type ApprenticeshipTerms = {
  readonly version: 'apprenticeship-v1';
  readonly masterId: string;
  readonly apprenticeId: string;
  readonly industryTag: string;
  /** Practice hours the pair must accumulate before the apprentice may earn the next tier. */
  readonly trainingHours: number;
  /** Only while the master is present does practice count; the factor is the definition's. */
  readonly masterPresentFactor: number;
};

/** The definition's whole skill-tier terms. */
export type SkillTiersV2Terms = {
  readonly version: SkillTiersV2Version;
  readonly tiers: readonly SkillTierRule[];
  readonly apprenticeships: readonly ApprenticeshipTerms[];
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** True when `value` is one of the five tiers. */
export function isSkillTierV2(value: unknown): value is SkillTierV2 {
  return (SKILL_TIERS_V2 as readonly unknown[]).includes(value);
}

/** True when `tier` is at or above `minimum` in the five-tier order. */
export function tierCovers(tier: SkillTierV2, minimum: SkillTierV2): boolean {
  return SKILL_TIERS_V2.indexOf(tier) >= SKILL_TIERS_V2.indexOf(minimum);
}

/** Throws `invalid-skill-tiers-v2:<detail>`. */
export function assertSkillTiersV2Terms(terms: SkillTiersV2Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-skill-tiers-v2:shape');
  if (terms.version !== SKILL_TIERS_V2_VERSION)
    throw new Error(`invalid-skill-tiers-v2:version:${String(terms.version)}`);
  if (!isArrayOf(terms.tiers) || terms.tiers.length !== SKILL_TIERS_V2.length)
    throw new Error('invalid-skill-tiers-v2:tiers');
  const tiers = new Set<string>();
  for (const rule of terms.tiers) {
    if (!isRecord(rule)) throw new Error('invalid-skill-tiers-v2:tier');
    if (!isSkillTierV2(rule.tier))
      throw new Error(`invalid-skill-tiers-v2:tier:${String(rule.tier)}`);
    if (tiers.has(rule.tier)) throw new Error(`invalid-skill-tiers-v2:tier:duplicate:${rule.tier}`);
    tiers.add(rule.tier);
    if (
      typeof rule.practiceHours !== 'number' ||
      !Number.isFinite(rule.practiceHours) ||
      rule.practiceHours < 0
    )
      throw new Error(`invalid-skill-tiers-v2:practice:${rule.tier}`);
    if (typeof rule.requiresExam !== 'boolean')
      throw new Error(`invalid-skill-tiers-v2:exam:${rule.tier}`);
  }
  if (!isArrayOf(terms.apprenticeships)) throw new Error('invalid-skill-tiers-v2:apprentices');
  for (const apprenticeship of terms.apprenticeships) {
    if (!isRecord(apprenticeship) || apprenticeship.version !== 'apprenticeship-v1')
      throw new Error('invalid-skill-tiers-v2:apprenticeship');
    if (
      !isName(apprenticeship.masterId) ||
      !isName(apprenticeship.apprenticeId) ||
      !isName(apprenticeship.industryTag)
    )
      throw new Error('invalid-skill-tiers-v2:apprenticeship:party');
    if (apprenticeship.masterId === apprenticeship.apprenticeId)
      throw new Error('invalid-skill-tiers-v2:apprenticeship:self');
    if (
      typeof apprenticeship.trainingHours !== 'number' ||
      !Number.isFinite(apprenticeship.trainingHours) ||
      apprenticeship.trainingHours <= 0
    )
      throw new Error('invalid-skill-tiers-v2:apprenticeship:training-hours');
    if (
      typeof apprenticeship.masterPresentFactor !== 'number' ||
      !Number.isFinite(apprenticeship.masterPresentFactor) ||
      apprenticeship.masterPresentFactor <= 0 ||
      apprenticeship.masterPresentFactor > 1
    )
      throw new Error('invalid-skill-tiers-v2:apprenticeship:factor');
  }
}
