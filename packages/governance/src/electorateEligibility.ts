/**
 * Voter eligibility on top of the live-electorate rule (Track V, RFC §4 D10, core invariant 10).
 *
 * The electorate must be pure: a non-resident in town never appears on it, and neither does a minor
 * or a ward. The predicate is a pure function of the candidate facts the world passes in; it reads
 * no clock, no ballot and no registration table. It is deliberately separate from `electorate.ts`
 * (which owns the threshold arithmetic) so neither rule is mirrored.
 */

export type VoterCandidate = {
  readonly residentId: string;
  /** A visitor/non-resident never votes; absent means an ordinary resident. */
  readonly visitor?: boolean;
  /** Age in simulation days; `undefined` cannot prove adulthood and is therefore not eligible. */
  readonly ageDays?: number;
  /** A child under statutory guardianship never votes, even at a boundary age. */
  readonly ward?: boolean;
};

export type VoterEligibilityRule = {
  /** The definition's adult age in simulation days. */
  readonly adultAgeDays: number;
};

/** Throws `invalid-voter-eligibility-rule`. */
export function assertVoterEligibilityRule(rule: VoterEligibilityRule): void {
  if (
    rule === null ||
    typeof rule !== 'object' ||
    !Number.isFinite(rule.adultAgeDays) ||
    rule.adultAgeDays < 0
  )
    throw new Error('invalid-voter-eligibility-rule');
}

/** True only for an adult resident who is neither a visitor nor a ward. */
export function isVoterEligible(candidate: VoterCandidate, rule: VoterEligibilityRule): boolean {
  assertVoterEligibilityRule(rule);
  if (candidate.visitor === true) return false;
  if (candidate.ward === true) return false;
  if (candidate.ageDays === undefined) return false;
  if (!Number.isFinite(candidate.ageDays) || candidate.ageDays < rule.adultAgeDays) return false;
  return true;
}

/** The eligible electorate, ascending and deduplicated. */
export function eligibleVoters(
  candidates: readonly VoterCandidate[],
  rule: VoterEligibilityRule,
): readonly string[] {
  const ids = new Set<string>();
  for (const candidate of candidates)
    if (isVoterEligible(candidate, rule)) ids.add(candidate.residentId);
  return [...ids].sort((left, right) => left.localeCompare(right));
}
