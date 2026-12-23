/**
 * `insolvency-procedure-v2`: the creditor-driven procedure (RFC W3 §4 D5).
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

export const INSOLVENCY_PROCEDURE_VERSION = 'insolvency-procedure-v2' as const;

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

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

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
