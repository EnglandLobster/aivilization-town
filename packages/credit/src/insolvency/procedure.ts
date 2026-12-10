/**
 * `insolvency-procedure-v1`: the case aggregate and its decisions (RFC W3 §4 D5, invariants 4–5).
 *
 * The code only runs the procedure. A creditor holding a verified default fact (or the debtor)
 * files; a sitting judge who is not a party accepts on procedural grounds; the claims window opens;
 * the administrator admits or disputes claims and a judge rules on a dispute; a plan is filed and
 * voted by priority group (count majority and the definition's amount share, no cramdown); then
 * the case liquidates through the auction ladder or reorganizes under the plan, distributes by the
 * five-member priority set and closes. A small estate skips the vote.
 *
 * Every decision is pure over the committed case and its inputs: no clock, no randomness, no I/O.
 * The fold (`applyInsolvency*`) applies exactly what a decision returned, so a replay never decides.
 */
import {
  INSOLVENCY_DEBTOR_KINDS,
  INSOLVENCY_PRIORITY_TIERS,
  assertInsolvencyPlan,
  groupVotePassed,
  type InsolvencyClaim,
  type InsolvencyDebtorKind,
  type InsolvencyDistribution,
  type InsolvencyPlan,
  type InsolvencyPriorityTier,
  type InsolvencyProcedureRecord,
  type InsolvencyProcedureTerms,
  INSOLVENCY_PROCEDURE_VERSION,
} from './contracts';
import type { AdjudicatedGrant } from '@aivilization/authority';

const DAY_MS = 86_400_000;

export type InsolvencyDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): InsolvencyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): InsolvencyDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export type InsolvencyClaimStatus = 'filed' | 'admitted' | 'disputed' | 'rejected';

/** A filed claim as the case keeps it; amounts are whole currency units. */
export type InsolvencyCaseClaim = InsolvencyClaim & {
  readonly status: InsolvencyClaimStatus;
  readonly admittedAmount: number;
  /** A secured claim names the auction lots its collateral is; the rest is ordinary. */
  readonly collateralLotIds?: readonly string[];
};

export type InsolvencyBallot = {
  readonly creditorId: string;
  readonly approve: boolean;
  readonly at: number;
};

export type InsolvencyGroupTally = {
  readonly tier: InsolvencyPriorityTier;
  readonly inFavorCount: number;
  readonly againstCount: number;
  readonly inFavorAmount: number;
  readonly againstAmount: number;
  readonly passed: boolean;
};

export type InsolvencyPath = 'liquidation' | 'reorganization';

export type InsolvencyCase = {
  readonly record: InsolvencyProcedureRecord;
  readonly applicantId: string;
  /** The debtor (through its owner) filed itself; acceptance then needs no overdue debt. */
  readonly selfFiled?: boolean;
  readonly factRefs: readonly string[];
  readonly administratorId?: string;
  readonly custodyId?: string;
  readonly suspendedGrantIds: readonly string[];
  readonly claimsCloseAt?: number;
  readonly claims: Readonly<Record<string, InsolvencyCaseClaim>>;
  readonly plan?: InsolvencyPlan;
  readonly votingClosesAt?: number;
  readonly ballots: Readonly<Record<string, InsolvencyBallot>>;
  readonly tally?: readonly InsolvencyGroupTally[];
  readonly path?: InsolvencyPath;
  readonly smallEstate?: boolean;
  readonly auctionIds: readonly string[];
  readonly distribution?: InsolvencyDistribution;
  readonly outcome?: 'liquidated' | 'reorganized' | 'dismissed';
};

export type InsolvencyCases = Readonly<Record<string, InsolvencyCase>>;

/** The tiers that vote on a plan: insiders (subordinated) do not vote. */
export const INSOLVENCY_VOTING_TIERS: readonly InsolvencyPriorityTier[] = [
  'secured',
  'wages',
  'tax',
  'ordinary',
];

const OPEN_STATUSES = new Set(['filed', 'accepted', 'claims-open', 'plan-voted', 'liquidating']);

/** True while the case has not closed or been dismissed. */
export function insolvencyCaseOpen(entry: InsolvencyCase | undefined): boolean {
  return entry !== undefined && OPEN_STATUSES.has(entry.record.status);
}

/** True while individual recovery against the debtor is stayed (accepted and not yet closed). */
export function insolvencyStayActive(entry: InsolvencyCase | undefined): boolean {
  return entry !== undefined && entry.record.acceptedAt !== undefined && insolvencyCaseOpen(entry);
}

/** The open case over a debtor, if any. */
export function openCaseOfDebtor(
  cases: InsolvencyCases,
  debtorId: string,
): InsolvencyCase | undefined {
  return Object.values(cases).find(
    (entry) => entry.record.debtorId === debtorId && insolvencyCaseOpen(entry),
  );
}

// --- filing and acceptance -------------------------------------------------------------------

export type InsolvencyFilingInput = {
  readonly caseId: string;
  readonly debtorId: string;
  /** The debtor's kind as the owning context names it; natural persons and public bodies fail. */
  readonly debtorKind: string;
  readonly applicantId: string;
  readonly applicantIsDebtor: boolean;
  /** Fact references the caller verified against committed state (default facts). */
  readonly verifiedDefaultFactRefs: readonly string[];
  readonly at: number;
};

/** A creditor with a verified default fact, or the debtor itself, files. */
export function decideInsolvencyFiling(
  cases: InsolvencyCases,
  input: InsolvencyFilingInput,
): InsolvencyDecision<InsolvencyCase> {
  if (!isName(input.caseId) || !isName(input.debtorId) || !isName(input.applicantId))
    return no('payload');
  if (!(INSOLVENCY_DEBTOR_KINDS as readonly string[]).includes(input.debtorKind))
    return no('debtor-not-eligible');
  if (cases[input.caseId] !== undefined) return no('duplicate-case');
  if (openCaseOfDebtor(cases, input.debtorId) !== undefined) return no('case-already-open');
  if (!input.applicantIsDebtor && input.verifiedDefaultFactRefs.length === 0)
    return no('no-default-fact');
  return ok({
    record: {
      caseId: input.caseId,
      debtorId: input.debtorId,
      debtorKind: input.debtorKind as InsolvencyDebtorKind,
      status: 'filed',
      filedAt: input.at,
    },
    applicantId: input.applicantId,
    ...(input.applicantIsDebtor ? { selfFiled: true } : {}),
    factRefs: [...input.verifiedDefaultFactRefs],
    suspendedGrantIds: [],
    claims: {},
    ballots: {},
    auctionIds: [],
  });
}

/**
 * A sitting judge who is not a party accepts on procedural grounds only: an unpaid debt exists
 * past the definition's grace period (or the debtor filed itself). Acceptance opens the claims
 * window; the world commit suspends grants, issues the adjudicated grant and opens custody in the
 * same commit.
 */
export function decideInsolvencyAcceptance(
  entry: InsolvencyCase | undefined,
  input: {
    readonly judgeId: string;
    readonly isSittingJudge: boolean;
    readonly administratorId: string;
    readonly administratorGrant: AdjudicatedGrant;
    readonly custodyId: string;
    readonly suspendedGrantIds: readonly string[];
    readonly overdueBeyondGrace: boolean;
    readonly at: number;
    readonly terms: InsolvencyProcedureTerms;
  },
): InsolvencyDecision<InsolvencyCase> {
  if (entry === undefined) return no('unknown-case');
  if (entry.record.status !== 'filed') return no('not-filed');
  if (!input.isSittingJudge) return no('not-a-sitting-judge');
  if (input.judgeId === entry.record.debtorId || input.judgeId === entry.applicantId)
    return no('judge-is-party');
  if (!isName(input.administratorId)) return no('administrator');
  if (input.administratorId === entry.record.debtorId || input.administratorId === input.judgeId)
    return no('administrator-conflict');
  if (entry.selfFiled !== true && !input.overdueBeyondGrace) return no('no-overdue-debt');
  return ok({
    ...entry,
    record: {
      ...entry.record,
      status: 'claims-open',
      acceptedAt: input.at,
      administratorGrant: input.administratorGrant,
    },
    administratorId: input.administratorId,
    custodyId: input.custodyId,
    suspendedGrantIds: [...input.suspendedGrantIds],
    claimsCloseAt: input.at + input.terms.claimFilingDays * DAY_MS,
  });
}

/** A filing nobody accepted lapses at the court limit; a judge may also dismiss it. */
export function decideInsolvencyDismissal(
  entry: InsolvencyCase | undefined,
  input: {
    readonly at: number;
    readonly terms: InsolvencyProcedureTerms;
    readonly byJudge: boolean;
  },
): InsolvencyDecision<InsolvencyCase> {
  if (entry === undefined) return no('unknown-case');
  if (entry.record.status !== 'filed') return no('not-filed');
  const limit = entry.record.filedAt + (input.terms.acceptanceWindowDays ?? 30) * DAY_MS;
  if (!input.byJudge && input.at < limit) return no('court-limit-not-reached');
  return ok({
    ...entry,
    record: { ...entry.record, status: 'dismissed', closedAt: input.at },
    outcome: 'dismissed',
  });
}

// --- claims ----------------------------------------------------------------------------------

/**
 * File a claim inside the window. A wage claim above the per-employee cap splits: the cap stays in
 * the wage tier and the rest becomes ordinary. An insider's claim is subordinated whatever tier it
 * names. Returns the claim lines to record (one or two).
 */
export function decideClaimFiling(
  entry: InsolvencyCase | undefined,
  input: {
    readonly claimId: string;
    readonly creditorId: string;
    readonly tier: string;
    readonly amount: number;
    readonly factRefs: readonly string[];
    readonly collateralLotIds?: readonly string[];
    readonly insider: boolean;
    readonly at: number;
    readonly terms: InsolvencyProcedureTerms;
  },
): InsolvencyDecision<readonly InsolvencyCaseClaim[]> {
  if (entry === undefined) return no('unknown-case');
  if (entry.record.status !== 'claims-open' || entry.claimsCloseAt === undefined)
    return no('claims-not-open');
  if (input.at >= entry.claimsCloseAt) return no('claims-window-closed');
  if (!isName(input.claimId) || !isName(input.creditorId)) return no('payload');
  if (input.creditorId === entry.record.debtorId) return no('debtor-cannot-claim');
  if (!(INSOLVENCY_PRIORITY_TIERS as readonly string[]).includes(input.tier)) return no('tier');
  if (!isWhole(input.amount)) return no('amount');
  if (input.factRefs.length === 0 || !input.factRefs.every(isName)) return no('fact-refs');
  if (entry.claims[input.claimId] !== undefined) return no('duplicate-claim');
  const base = {
    version: INSOLVENCY_PROCEDURE_VERSION,
    caseId: entry.record.caseId,
    creditorId: input.creditorId,
    factRefs: [...input.factRefs],
    filedAt: input.at,
    status: 'filed' as const,
    admittedAmount: 0,
  };
  const tier = input.insider ? 'subordinated' : (input.tier as InsolvencyPriorityTier);
  if (tier === 'secured') {
    const lots = input.collateralLotIds ?? [];
    if (lots.length === 0 || !lots.every(isName)) return no('secured-requires-collateral');
    return ok([
      { ...base, claimId: input.claimId, tier, amount: input.amount, collateralLotIds: [...lots] },
    ]);
  }
  if (tier === 'wages' && input.amount > input.terms.wagePriorityCap) {
    const capped = Math.floor(input.terms.wagePriorityCap);
    return ok([
      { ...base, claimId: input.claimId, tier: 'wages', amount: capped },
      {
        ...base,
        claimId: `${input.claimId}:excess`,
        tier: 'ordinary',
        amount: input.amount - capped,
      },
    ]);
  }
  return ok([{ ...base, claimId: input.claimId, tier, amount: input.amount }]);
}

/** The administrator admits a claim (in full or in part) or disputes it. */
export function decideClaimReview(
  entry: InsolvencyCase | undefined,
  input: {
    readonly claimId: string;
    readonly reviewerId: string;
    readonly verdict: 'admit' | 'dispute';
    readonly admittedAmount?: number;
  },
): InsolvencyDecision<InsolvencyCaseClaim> {
  if (entry === undefined) return no('unknown-case');
  if (entry.administratorId !== input.reviewerId) return no('not-the-administrator');
  if (entry.record.status !== 'claims-open' || entry.plan !== undefined) return no('review-closed');
  const claim = entry.claims[input.claimId];
  if (claim === undefined) return no('unknown-claim');
  if (claim.status !== 'filed') return no('already-reviewed');
  if (input.verdict === 'dispute') return ok({ ...claim, status: 'disputed', admittedAmount: 0 });
  const admitted = input.admittedAmount ?? claim.amount;
  if (!(Number.isSafeInteger(admitted) && admitted > 0 && admitted <= claim.amount))
    return no('admitted-amount');
  return ok({ ...claim, status: 'admitted', admittedAmount: admitted });
}

/** A sitting judge rules on a disputed claim: admitted (whole units up to the claim) or rejected. */
export function decideClaimRuling(
  entry: InsolvencyCase | undefined,
  input: {
    readonly claimId: string;
    readonly judgeId: string;
    readonly isSittingJudge: boolean;
    readonly admittedAmount: number;
  },
): InsolvencyDecision<InsolvencyCaseClaim> {
  if (entry === undefined) return no('unknown-case');
  if (!input.isSittingJudge) return no('not-a-sitting-judge');
  const claim = entry.claims[input.claimId];
  if (claim === undefined) return no('unknown-claim');
  if (claim.status !== 'disputed') return no('claim-not-disputed');
  if (input.judgeId === claim.creditorId || input.judgeId === entry.record.debtorId)
    return no('judge-is-party');
  if (!(Number.isSafeInteger(input.admittedAmount) && input.admittedAmount >= 0))
    return no('admitted-amount');
  if (input.admittedAmount > claim.amount) return no('admitted-amount');
  return input.admittedAmount === 0
    ? ok({ ...claim, status: 'rejected', admittedAmount: 0 })
    : ok({ ...claim, status: 'admitted', admittedAmount: input.admittedAmount });
}

/** Admitted claims, in id order. */
export function admittedClaims(entry: InsolvencyCase): readonly InsolvencyCaseClaim[] {
  return Object.keys(entry.claims)
    .sort()
    .map((claimId) => entry.claims[claimId]!)
    .filter((claim) => claim.status === 'admitted' && claim.admittedAmount > 0);
}

// --- plan, vote and path ---------------------------------------------------------------------

/** The administrator files a plan once the claims window has closed and no claim waits. */
export function decidePlanFiling(
  entry: InsolvencyCase | undefined,
  input: {
    readonly plan: InsolvencyPlan;
    readonly by: string;
    readonly at: number;
    readonly terms: InsolvencyProcedureTerms;
  },
): InsolvencyDecision<InsolvencyCase> {
  if (entry === undefined) return no('unknown-case');
  if (entry.administratorId !== input.by) return no('not-the-administrator');
  if (entry.record.status !== 'claims-open') return no('not-in-claims-stage');
  if (entry.claimsCloseAt === undefined || input.at < entry.claimsCloseAt)
    return no('claims-window-open');
  if (entry.plan !== undefined) return no('plan-already-filed');
  if (
    Object.values(entry.claims).some(
      (claim) => claim.status === 'filed' || claim.status === 'disputed',
    )
  )
    return no('claims-unresolved');
  try {
    assertInsolvencyPlan(input.plan);
  } catch (error) {
    return no(
      error instanceof Error ? error.message.replace(/^invalid-insolvency-plan:/, 'plan:') : 'plan',
    );
  }
  if (input.plan.caseId !== entry.record.caseId) return no('plan:case');
  if (input.plan.kind === 'reorganization') {
    const admitted = new Map<string, number>();
    for (const claim of admittedClaims(entry))
      admitted.set(claim.creditorId, (admitted.get(claim.creditorId) ?? 0) + claim.admittedAmount);
    const treated = new Map<string, number>();
    for (const line of input.plan.reorganizationLines ?? []) {
      if (!Number.isSafeInteger(line.amount)) return no('plan:whole-units');
      treated.set(line.creditorId, (treated.get(line.creditorId) ?? 0) + line.amount);
    }
    for (const [creditorId, amount] of treated)
      if (amount > (admitted.get(creditorId) ?? 0)) return no('plan:treats-more-than-admitted');
  }
  return ok({
    ...entry,
    plan: input.plan,
    votingClosesAt: input.at + input.terms.votingDays * DAY_MS,
  });
}

/** Who holds a claim's vote: its registered holder after an assignment, else its creditor. */
export type ClaimHolderOf = (claimId: string, creditorId: string) => string;
const ownCreditor: ClaimHolderOf = (_claimId, creditorId) => creditorId;

/** A holder of an admitted voting claim casts (or changes) one ballot while voting is open. */
export function decidePlanBallot(
  entry: InsolvencyCase | undefined,
  input: {
    readonly creditorId: string;
    readonly approve: boolean;
    readonly at: number;
    readonly holderOf?: ClaimHolderOf;
  },
): InsolvencyDecision<InsolvencyBallot> {
  if (entry === undefined) return no('unknown-case');
  if (entry.plan === undefined || entry.votingClosesAt === undefined) return no('no-plan');
  if (entry.record.status !== 'claims-open') return no('voting-closed');
  if (input.at >= entry.votingClosesAt) return no('voting-closed');
  const holderOf = input.holderOf ?? ownCreditor;
  const votes = admittedClaims(entry).some(
    (claim) =>
      holderOf(claim.claimId, claim.creditorId) === input.creditorId &&
      INSOLVENCY_VOTING_TIERS.includes(claim.tier),
  );
  if (!votes) return no('not-a-voting-creditor');
  return ok({ creditorId: input.creditorId, approve: input.approve, at: input.at });
}

/** Group tallies over the ballots: an absent creditor counts against (count and amount). */
export function tallyPlanVotes(
  entry: InsolvencyCase,
  terms: InsolvencyProcedureTerms,
  holderOf: ClaimHolderOf = ownCreditor,
): readonly InsolvencyGroupTally[] {
  const tallies: InsolvencyGroupTally[] = [];
  for (const tier of INSOLVENCY_VOTING_TIERS) {
    const byCreditor = new Map<string, number>();
    for (const claim of admittedClaims(entry))
      if (claim.tier === tier) {
        const holder = holderOf(claim.claimId, claim.creditorId);
        byCreditor.set(holder, (byCreditor.get(holder) ?? 0) + claim.admittedAmount);
      }
    if (byCreditor.size === 0) continue;
    let inFavorCount = 0;
    let againstCount = 0;
    let inFavorAmount = 0;
    let againstAmount = 0;
    for (const creditorId of [...byCreditor.keys()].sort()) {
      const amount = byCreditor.get(creditorId)!;
      if (entry.ballots[creditorId]?.approve === true) {
        inFavorCount += 1;
        inFavorAmount += amount;
      } else {
        againstCount += 1;
        againstAmount += amount;
      }
    }
    const vote = { tier, inFavorCount, againstCount, inFavorAmount, againstAmount };
    tallies.push({ ...vote, passed: groupVotePassed(vote, terms) });
  }
  return tallies;
}

/**
 * Close the vote after the voting window (or once every voting creditor approved). The plan
 * carries only when every group passes; v1 has no cramdown, so any rejection means liquidation.
 */
export function decidePlanTally(
  entry: InsolvencyCase | undefined,
  input: {
    readonly at: number;
    readonly terms: InsolvencyProcedureTerms;
    readonly holderOf?: ClaimHolderOf;
  },
): InsolvencyDecision<InsolvencyCase> {
  if (entry === undefined) return no('unknown-case');
  if (entry.plan === undefined || entry.votingClosesAt === undefined) return no('no-plan');
  if (entry.record.status !== 'claims-open') return no('already-tallied');
  const tally = tallyPlanVotes(entry, input.terms, input.holderOf);
  const unanimous =
    tally.length > 0 && tally.every((group) => group.againstCount === 0 && group.passed);
  if (input.at < entry.votingClosesAt && !unanimous) return no('voting-open');
  const passed = tally.length > 0 && tally.every((group) => group.passed);
  const path: InsolvencyPath =
    passed && entry.plan.kind === 'reorganization' ? 'reorganization' : 'liquidation';
  return ok({ ...entry, record: { ...entry.record, status: 'plan-voted' }, tally, path });
}

/**
 * Liquidation starts from a voted case, or directly after the claims window for a small estate
 * (custody cash plus admitted claims below the definition's threshold): no vote is held.
 */
export function decideLiquidationStart(
  entry: InsolvencyCase | undefined,
  input: {
    readonly by: string;
    readonly at: number;
    readonly custodyBalance: number;
    readonly terms: InsolvencyProcedureTerms;
  },
): InsolvencyDecision<InsolvencyCase> {
  if (entry === undefined) return no('unknown-case');
  if (entry.administratorId !== input.by) return no('not-the-administrator');
  if (entry.record.status === 'plan-voted') {
    if (entry.path !== 'liquidation') return no('plan-is-reorganization');
    return ok({ ...entry, record: { ...entry.record, status: 'liquidating' } });
  }
  if (entry.record.status !== 'claims-open') return no('not-in-claims-stage');
  if (entry.claimsCloseAt === undefined || input.at < entry.claimsCloseAt)
    return no('claims-window-open');
  if (entry.plan !== undefined) return no('plan-pending-vote');
  if (
    Object.values(entry.claims).some(
      (claim) => claim.status === 'filed' || claim.status === 'disputed',
    )
  )
    return no('claims-unresolved');
  const claimed = admittedClaims(entry).reduce((sum, claim) => sum + claim.admittedAmount, 0);
  if (input.custodyBalance + claimed >= input.terms.smallEstateThreshold)
    return no('not-a-small-estate');
  return ok({
    ...entry,
    record: { ...entry.record, status: 'liquidating' },
    path: 'liquidation',
    smallEstate: true,
  });
}

/** The administrator's fee ceiling over the estate realized into custody. */
export function administratorFeeCap(estate: number, terms: InsolvencyProcedureTerms): number {
  return Math.floor((Math.max(0, estate) * terms.administratorFeeCapBps) / 10_000);
}

/** The claim units a reorganization settles in cash now: admitted less every plan treatment. */
export function reorganizationCashClaims(
  entry: InsolvencyCase,
): readonly { readonly claim: InsolvencyCaseClaim; readonly cashAmount: number }[] {
  const treatment = new Map<string, number>();
  for (const line of entry.plan?.reorganizationLines ?? [])
    treatment.set(line.creditorId, (treatment.get(line.creditorId) ?? 0) + line.amount);
  const out: { claim: InsolvencyCaseClaim; cashAmount: number }[] = [];
  // Treatments reduce the lowest-priority claims of a creditor first.
  const claims = [...admittedClaims(entry)].sort(
    (a, b) =>
      INSOLVENCY_PRIORITY_TIERS.indexOf(b.tier) - INSOLVENCY_PRIORITY_TIERS.indexOf(a.tier) ||
      a.claimId.localeCompare(b.claimId, 'en'),
  );
  for (const claim of claims) {
    const left = treatment.get(claim.creditorId) ?? 0;
    const used = Math.min(left, claim.admittedAmount);
    treatment.set(claim.creditorId, left - used);
    out.push({ claim, cashAmount: claim.admittedAmount - used });
  }
  return out.sort((a, b) => a.claim.claimId.localeCompare(b.claim.claimId, 'en'));
}
