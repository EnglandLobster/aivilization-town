/**
 * `naturalization-v1` decisions (RFC W3 §4 D13, invariants 11 and 12).
 *
 * The public rule is made of observable facts only: continuous days in town, lawful housing,
 * employed days and days in arrears, each measured by the caller from committed facts. A claim that
 * meets the rule is registered by code without any discretion; one that does not is refused by name,
 * listing every unmet condition. Private proofs (attestations, memberships, references) are never
 * part of a public qualification (higher law HL3): a claim that offers one is refused.
 */
import {
  assertNaturalizationClaim,
  meetsNaturalizationConditions,
  NATURALIZATION_VERSION,
  type NaturalizationClaim,
  type NaturalizationConditions,
} from '../migrantLabor';

const DAY_MS = 86_400_000;

/** The committed facts a claim measures, as the caller read them from the ledger. */
export type NaturalizationFacts = {
  readonly arrivedAt: number;
  /** The instant the stay was interrupted by a departure; absent when continuous. */
  readonly departedAt?: number;
  readonly housing?: { readonly since: number; readonly paidThrough: number };
  readonly employmentSpans: readonly { readonly from: number; readonly to?: number }[];
  readonly factRefs: readonly string[];
};

/** Payload keys that would offer a private proof; HL3 forbids every one of them. */
export const PRIVATE_PROOF_KEYS = [
  'attestationId',
  'attestation',
  'membership',
  'membershipId',
  'reference',
  'sponsorId',
  'endorsement',
] as const;

const wholeDays = (ms: number): number => Math.max(0, Math.floor(ms / DAY_MS));

/** Measures a claim from committed facts; every number is derived, none is self-declared. */
export function measureNaturalizationClaim(input: {
  readonly claimId: string;
  readonly applicantId: string;
  readonly facts: NaturalizationFacts;
  readonly at: number;
}): NaturalizationClaim {
  const facts = input.facts;
  const residentDays = facts.departedAt === undefined ? wholeDays(input.at - facts.arrivedAt) : 0;
  const lawfulHousing =
    facts.housing !== undefined &&
    facts.housing.since <= input.at &&
    facts.housing.paidThrough >= input.at;
  const employedDays = facts.employmentSpans.reduce(
    (sum, span) => sum + wholeDays(Math.min(span.to ?? input.at, input.at) - span.from),
    0,
  );
  const arrearsDays =
    facts.housing === undefined ? 0 : wholeDays(input.at - facts.housing.paidThrough);
  const claim: NaturalizationClaim = {
    version: NATURALIZATION_VERSION,
    claimId: input.claimId,
    applicantId: input.applicantId,
    residentDays,
    lawfulHousing,
    employedDays,
    arrearsDays,
    factRefs: facts.factRefs.length === 0 ? ['no-committed-fact'] : [...facts.factRefs],
    claimedAt: input.at,
  };
  assertNaturalizationClaim(claim);
  return claim;
}

/** The names of the conditions a claim does not meet, in rule order. */
export function unmetNaturalizationConditions(
  claim: NaturalizationClaim,
  conditions: NaturalizationConditions,
): readonly string[] {
  const unmet: string[] = [];
  if (claim.residentDays < conditions.minimumResidentDays) unmet.push('resident-days');
  if (!claim.lawfulHousing) unmet.push('lawful-housing');
  if (claim.employedDays < conditions.minimumEmployedDays) unmet.push('employed-days');
  if (claim.arrearsDays > conditions.maximumArrearsDays) unmet.push('arrears');
  return unmet;
}

export type NaturalizationDecision =
  | { readonly accepted: true; readonly claim: NaturalizationClaim }
  | { readonly accepted: false; readonly reason: string };

/** Registers a claim that meets the rule; otherwise refuses it naming every unmet condition. */
export function decideNaturalization(input: {
  readonly claim: NaturalizationClaim;
  readonly conditions: NaturalizationConditions;
  readonly offered: Readonly<Record<string, unknown>>;
}): NaturalizationDecision {
  const privateProof = PRIVATE_PROOF_KEYS.find((key) => input.offered[key] !== undefined);
  if (privateProof !== undefined)
    return { accepted: false, reason: `naturalization:private-proof-not-accepted:${privateProof}` };
  const unmet = unmetNaturalizationConditions(input.claim, input.conditions);
  if (unmet.length > 0 || !meetsNaturalizationConditions(input.claim, input.conditions))
    return { accepted: false, reason: `naturalization:conditions-not-met:${unmet.join(',')}` };
  return { accepted: true, claim: input.claim };
}
