/**
 * Who among those who moved here may vote and stand (`voting-qualification-v1`). It is an
 * institution, apart from being a resident: somebody who arrived lives, works and trades like
 * everybody else from the first minute, and gets the vote once these observable facts hold. Whoever
 * was here when the town opened, or was born here, has it without them.
 */
export const VOTING_QUALIFICATION_VERSION = 'voting-qualification-v1' as const;

export type VotingQualificationTerms = {
  readonly version: typeof VOTING_QUALIFICATION_VERSION;
  readonly minimumResidentDays: number;
  readonly minimumEmployedDays: number;
  /** A home of their own, a tenancy or a family's home; a night at the inn is not one. */
  readonly requiresHome: true;
  /** An unpaid debt may be at most this many days past due. */
  readonly maximumArrearsDays: number;
};

export type VotingFacts = {
  readonly residentDays: number;
  readonly employedDays: number;
  readonly hasHome: boolean;
  readonly arrearsDays: number;
};

/** Throws `invalid-voting-qualification:<detail>`. */
export function assertVotingQualificationTerms(terms: VotingQualificationTerms): void {
  if (terms.version !== VOTING_QUALIFICATION_VERSION)
    throw new Error('invalid-voting-qualification:version');
  for (const key of ['minimumResidentDays', 'minimumEmployedDays', 'maximumArrearsDays'] as const)
    if (!Number.isSafeInteger(terms[key]) || terms[key] < 0)
      throw new Error(`invalid-voting-qualification:${key}`);
  if (terms.requiresHome !== true) throw new Error('invalid-voting-qualification:requiresHome');
}

export const qualifiesToVote = (facts: VotingFacts, terms: VotingQualificationTerms): boolean =>
  facts.residentDays >= terms.minimumResidentDays &&
  facts.employedDays >= terms.minimumEmployedDays &&
  facts.hasHome &&
  facts.arrearsDays <= terms.maximumArrearsDays;
