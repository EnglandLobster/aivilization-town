/**
 * `insolvency-procedure-v1`: the creditor-driven procedure (RFC W3 §4 D5).
 *
 * The code never decides whether a debtor *should* fail. A creditor holding a committed default
 * fact (or the debtor) files; a sitting judge accepts on procedural grounds only; acceptance
 * suspends individual recovery and the debtor's original grants in the same commit; the
 * administrator gets an `adjudicated` grant; claims are filed, grouped and voted; liquidation or a
 * reorganization plan distributes by the five-member priority set.
 *
 * Wave 0 freezes the states, the priority set, the voting parameters and the shape validators. The
 * accept/abort/allocate decisions arrive with block Ⅰ.
 */
import type { AdjudicatedGrant } from '@aivilization/authority';

export const INSOLVENCY_PROCEDURE_VERSION = 'insolvency-procedure-v1' as const;
export type InsolvencyProcedureVersion = typeof INSOLVENCY_PROCEDURE_VERSION;

/** The closed procedure states; a plan decision moves only from `plan-voted`. */
export const INSOLVENCY_STATUSES = [
  'filed',
  'accepted',
  'claims-open',
  'plan-voted',
  'liquidating',
  'distributing',
  'closed',
  'dismissed',
] as const;
export type InsolvencyStatus = (typeof INSOLVENCY_STATUSES)[number];

/**
 * The five-member priority set, highest first. A distribution never pays a lower tier before the
 * higher one is satisfied; same-tier creditors share pro rata.
 */
export const INSOLVENCY_PRIORITY_TIERS = [
  'secured',
  'wages',
  'tax',
  'ordinary',
  'subordinated',
] as const;
export type InsolvencyPriorityTier = (typeof INSOLVENCY_PRIORITY_TIERS)[number];

/** Debtor subject kinds the procedure applies to. Natural persons and public bodies do not. */
export const INSOLVENCY_DEBTOR_KINDS = [
  'enterprise',
  'partnership',
  'organization',
  'common-account',
] as const;
export type InsolvencyDebtorKind = (typeof INSOLVENCY_DEBTOR_KINDS)[number];

/** A definition's procedural parameters. */
export type InsolvencyProcedureTerms = {
  readonly version: typeof INSOLVENCY_PROCEDURE_VERSION;
  readonly claimFilingDays: number;
  readonly votingDays: number;
  /** Below this combined property-and-claim threshold the small-estate path skips the vote. */
  readonly smallEstateThreshold: number;
  /** The wage tier is capped at this amount per employee. */
  readonly wagePriorityCap: number;
  readonly countMajority: true;
  readonly amountMajorityBps: number;
  /** v1 has no cramdown: one rejecting group sends the case to liquidation. */
  readonly allowCramdown: false;
  readonly administratorFeeCapBps: number;
  /** Block Ⅰ (additive): an unpaid debt must be this many days past due before a case is accepted. */
  readonly acceptanceGraceDays?: number;
  /** Block Ⅰ (additive): a filing no judge accepts within this many days lapses (court limit). */
  readonly acceptanceWindowDays?: number;
};

/** One creditor's filed claim. */
export type InsolvencyClaim = {
  readonly version: typeof INSOLVENCY_PROCEDURE_VERSION;
  readonly claimId: string;
  readonly caseId: string;
  readonly creditorId: string;
  readonly tier: InsolvencyPriorityTier;
  readonly amount: number;
  /** The committed default or agreement fact the claim rests on. */
  readonly factRefs: readonly string[];
  readonly filedAt: number;
};

/** One group's vote at the voting boundary. */
export type InsolvencyGroupVote = {
  readonly tier: InsolvencyPriorityTier;
  readonly inFavorCount: number;
  readonly againstCount: number;
  readonly inFavorAmount: number;
  readonly againstAmount: number;
};

/** A liquidation or reorganization proposal. */
export type InsolvencyPlan = {
  readonly version: typeof INSOLVENCY_PROCEDURE_VERSION;
  readonly planId: string;
  readonly caseId: string;
  readonly kind: 'liquidation' | 'reorganization';
  /** For a reorganization: the debt reduction, extension and debt-to-equity lines. */
  readonly reorganizationLines?: readonly {
    readonly creditorId: string;
    readonly treatment: 'reduce' | 'extend' | 'equity';
    readonly amount: number;
  }[];
  readonly filedAt: number;
};

/** One distribution line; all lines must sum to the realized amount. */
export type InsolvencyDistributionLine = {
  readonly claimId: string;
  readonly tier: InsolvencyPriorityTier;
  readonly amount: number;
};

export type InsolvencyDistribution = {
  readonly version: typeof INSOLVENCY_PROCEDURE_VERSION;
  readonly caseId: string;
  readonly realizedAmount: number;
  readonly lines: readonly InsolvencyDistributionLine[];
  readonly at: number;
};

/** The procedure's committed record after a fact; the next decision reads it. */
export type InsolvencyProcedureRecord = {
  readonly caseId: string;
  readonly debtorId: string;
  readonly debtorKind: InsolvencyDebtorKind;
  readonly status: InsolvencyStatus;
  readonly administratorGrant?: AdjudicatedGrant;
  readonly filedAt: number;
  readonly acceptedAt?: number;
  readonly closedAt?: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-insolvency-terms:<detail>`. */
export function assertInsolvencyProcedureTerms(terms: InsolvencyProcedureTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-insolvency-terms:shape');
  if (terms.version !== INSOLVENCY_PROCEDURE_VERSION)
    throw new Error('invalid-insolvency-terms:version');
  for (const field of ['claimFilingDays', 'votingDays'] as const)
    if (!Number.isSafeInteger(terms[field]) || terms[field] <= 0)
      throw new Error(`invalid-insolvency-terms:${field}`);
  if (!isAmount(terms.smallEstateThreshold))
    throw new Error('invalid-insolvency-terms:small-estate-threshold');
  if (!isAmount(terms.wagePriorityCap)) throw new Error('invalid-insolvency-terms:wage-cap');
  if (terms.countMajority !== true) throw new Error('invalid-insolvency-terms:count-majority');
  if (!isBps(terms.amountMajorityBps) || terms.amountMajorityBps <= 5_000)
    throw new Error('invalid-insolvency-terms:amount-majority');
  if (terms.allowCramdown !== false) throw new Error('invalid-insolvency-terms:cramdown');
  if (!isBps(terms.administratorFeeCapBps))
    throw new Error('invalid-insolvency-terms:administrator-fee');
  for (const field of ['acceptanceGraceDays', 'acceptanceWindowDays'] as const)
    if (terms[field] !== undefined && (!Number.isSafeInteger(terms[field]) || terms[field] < 0))
      throw new Error(`invalid-insolvency-terms:${field}`);
}

/** Throws `invalid-insolvency-claim:<detail>`. */
export function assertInsolvencyClaim(claim: InsolvencyClaim): void {
  if (!isRecord(claim)) throw new Error('invalid-insolvency-claim:shape');
  if (claim.version !== INSOLVENCY_PROCEDURE_VERSION)
    throw new Error('invalid-insolvency-claim:version');
  if (!isName(claim.claimId) || !isName(claim.caseId) || !isName(claim.creditorId))
    throw new Error('invalid-insolvency-claim:identity');
  if (!(INSOLVENCY_PRIORITY_TIERS as readonly string[]).includes(claim.tier))
    throw new Error('invalid-insolvency-claim:tier');
  if (!isAmount(claim.amount) || claim.amount <= 0)
    throw new Error('invalid-insolvency-claim:amount');
  if (
    !isArrayOf<string>(claim.factRefs) ||
    claim.factRefs.length === 0 ||
    !claim.factRefs.every(isName)
  )
    throw new Error('invalid-insolvency-claim:fact-refs');
  if (!isTime(claim.filedAt)) throw new Error('invalid-insolvency-claim:filed-at');
}

/** Throws `invalid-insolvency-plan:<detail>`. */
export function assertInsolvencyPlan(plan: InsolvencyPlan): void {
  if (!isRecord(plan)) throw new Error('invalid-insolvency-plan:shape');
  if (plan.version !== INSOLVENCY_PROCEDURE_VERSION)
    throw new Error('invalid-insolvency-plan:version');
  if (!isName(plan.planId) || !isName(plan.caseId))
    throw new Error('invalid-insolvency-plan:identity');
  if (plan.kind !== 'liquidation' && plan.kind !== 'reorganization')
    throw new Error('invalid-insolvency-plan:kind');
  if (!isTime(plan.filedAt)) throw new Error('invalid-insolvency-plan:filed-at');
  if (plan.kind === 'reorganization') {
    const lines = plan.reorganizationLines;
    if (
      !isArrayOf<NonNullable<InsolvencyPlan['reorganizationLines']>[number]>(lines) ||
      lines.length === 0
    )
      throw new Error('invalid-insolvency-plan:reorganization-lines');
    for (const line of lines) {
      if (
        !isRecord(line) ||
        !isName(line.creditorId) ||
        !['reduce', 'extend', 'equity'].includes(line.treatment)
      )
        throw new Error('invalid-insolvency-plan:reorganization-line');
      if (!isAmount(line.amount) || line.amount <= 0)
        throw new Error('invalid-insolvency-plan:reorganization-amount');
    }
  }
}

/**
 * True when a group carries: a strict count majority and at least the definition's amount share.
 * This is a pure predicate over committed vote counts; it decides nothing about the case.
 */
export function groupVotePassed(
  vote: InsolvencyGroupVote,
  terms: InsolvencyProcedureTerms,
): boolean {
  const count = vote.inFavorCount + vote.againstCount;
  const amount = vote.inFavorAmount + vote.againstAmount;
  if (count === 0 || amount === 0) return false;
  return (
    vote.inFavorCount * 2 > count && vote.inFavorAmount * 10_000 >= amount * terms.amountMajorityBps
  );
}

/** Throws `invalid-insolvency-distribution:<detail>`; every line must sum to the realization. */
export function assertInsolvencyDistribution(distribution: InsolvencyDistribution): void {
  if (!isRecord(distribution)) throw new Error('invalid-insolvency-distribution:shape');
  if (distribution.version !== INSOLVENCY_PROCEDURE_VERSION)
    throw new Error('invalid-insolvency-distribution:version');
  if (!isName(distribution.caseId)) throw new Error('invalid-insolvency-distribution:case');
  if (!isAmount(distribution.realizedAmount) || distribution.realizedAmount <= 0)
    throw new Error('invalid-insolvency-distribution:realized');
  if (!isTime(distribution.at)) throw new Error('invalid-insolvency-distribution:at');
  if (!isArrayOf<InsolvencyDistributionLine>(distribution.lines) || distribution.lines.length === 0)
    throw new Error('invalid-insolvency-distribution:lines');
  let total = 0;
  for (const line of distribution.lines) {
    if (!isRecord(line) || !isName(line.claimId))
      throw new Error('invalid-insolvency-distribution:line');
    if (!(INSOLVENCY_PRIORITY_TIERS as readonly string[]).includes(line.tier))
      throw new Error('invalid-insolvency-distribution:tier');
    if (!isAmount(line.amount)) throw new Error('invalid-insolvency-distribution:amount');
    total += line.amount;
  }
  if (Math.abs(total - distribution.realizedAmount) > 1e-9)
    throw new Error('invalid-insolvency-distribution:sum');
}

// ---------------------------------------------------------------------------------------------
// W4 Wave 0 (append-only): `insolvency-procedure-v2` (RFC W4 §1 D8). The v1 constant above, its
// validators and every v3 town stay byte-for-byte; v2 adds no event type, only the optional
// `priorityVersion: 'v2'` and the `depositors` tier on the W3 distribution facts.
// ---------------------------------------------------------------------------------------------

export const INSOLVENCY_PROCEDURE_V2_VERSION = 'insolvency-procedure-v2' as const;
export type InsolvencyProcedureV2Version = typeof INSOLVENCY_PROCEDURE_V2_VERSION;

/**
 * The v2 priority order, highest first: procedure costs, secured (collateral realised by judicial
 * auction inside the procedure, liened real property included), wages, tax (from `TaxClaimPort`),
 * depositors (with the subrogated insurance fund), ordinary, subordinated (insiders, bank insider
 * loans included), then equity holders.
 */
export const INSOLVENCY_PRIORITY_TIERS_V2 = [
  'procedure-costs',
  'secured',
  'wages',
  'tax',
  'depositors',
  'ordinary',
  'subordinated',
  'equity',
] as const;
export type InsolvencyPriorityTierV2 = (typeof INSOLVENCY_PRIORITY_TIERS_V2)[number];

/** Which priority order a distribution fact follows; absent on every v1 fact. */
export type InsolvencyPriorityVersion = 'v1' | 'v2';

/** `w4.insolvencyV2`: the v2 procedure's switch and its liened-property rule. */
export type InsolvencyProcedureV2Terms = {
  readonly version: typeof INSOLVENCY_PROCEDURE_V2_VERSION;
  readonly tiers: readonly InsolvencyPriorityTierV2[];
  /** True: a liened property is part of the estate and is sold inside the procedure. */
  readonly lienedPropertyInEstate: true;
};

/** Throws `invalid-insolvency-v2-terms:<detail>`. */
export function assertInsolvencyProcedureV2Terms(terms: InsolvencyProcedureV2Terms): void {
  if (typeof terms !== 'object' || terms === null || Array.isArray(terms))
    throw new Error('invalid-insolvency-v2-terms:shape');
  if (terms.version !== INSOLVENCY_PROCEDURE_V2_VERSION)
    throw new Error('invalid-insolvency-v2-terms:version');
  if (
    !Array.isArray(terms.tiers) ||
    terms.tiers.length !== INSOLVENCY_PRIORITY_TIERS_V2.length ||
    terms.tiers.some((tier, index) => tier !== INSOLVENCY_PRIORITY_TIERS_V2[index])
  )
    throw new Error('invalid-insolvency-v2-terms:tiers');
  if (terms.lienedPropertyInEstate !== true)
    throw new Error('invalid-insolvency-v2-terms:liened-property');
}
