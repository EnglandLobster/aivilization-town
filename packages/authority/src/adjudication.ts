/**
 * `escrow-adjudicator-v1`: a private adjudicator over three escrow kinds (RFC W2b §4 D8).
 *
 * The terms are agreed exactly by the parties: an adjudicator who is not a party, a consent cap
 * (fine plus fee), an argument window at least the definition's minimum and an appeal window.
 * An allocation always sums to the escrow; the adjudicator receives only the agreed fee; the
 * public court cannot be excluded, and taking the case freezes the escrow until judgment.
 *
 * Types, version constants and structural validators only. The flow state machine and the court
 * takeover arrive with Track E1.
 */

export const ESCROW_ADJUDICATOR_VERSION = 'escrow-adjudicator-v1' as const;
export type EscrowAdjudicatorVersion = typeof ESCROW_ADJUDICATOR_VERSION;

/** The three escrows a private clause may attach to. */
export const ADJUDICATION_ESCROW_KINDS = [
  'escrow-order',
  'organization-deposit',
  'access-deposit',
] as const;
export type AdjudicationEscrowKind = (typeof ADJUDICATION_ESCROW_KINDS)[number];

/** The procedure's states; `superseded` is a public-court takeover, not a private decision. */
export const ADJUDICATION_STATUSES = [
  'opened',
  'notified',
  'defended',
  'decided',
  'appealed',
  'enforced',
  'superseded',
] as const;
export type AdjudicationStatus = (typeof ADJUDICATION_STATUSES)[number];

/** A party's exact consent to one clause. */
export type AdjudicationTerms = {
  readonly version: typeof ESCROW_ADJUDICATOR_VERSION;
  readonly termsId: string;
  readonly escrowId: string;
  readonly escrowKind: AdjudicationEscrowKind;
  readonly escrowAmount: number;
  readonly adjudicatorId: string;
  readonly partyIds: readonly string[];
  /** Fine plus fee may never exceed what each party consented to. */
  readonly consentCap: number;
  readonly hearingWindowMs: number;
  readonly appealWindowMs: number;
  readonly fee: number;
};

/** One allocation line; the lines must sum to the escrow amount. */
export type AdjudicationAllocation = {
  readonly partyId: string;
  readonly amount: number;
};

export type AdjudicationDecision = {
  readonly version: typeof ESCROW_ADJUDICATOR_VERSION;
  readonly adjudicationId: string;
  readonly termsId: string;
  readonly status: AdjudicationStatus;
  readonly allocation: readonly AdjudicationAllocation[];
  readonly fee: number;
  readonly decidedAt: number;
};

/** A definition's floor for the argument window, plus the fee ceiling ratio. */
export type EscrowAdjudicatorTerms = {
  readonly version: typeof ESCROW_ADJUDICATOR_VERSION;
  readonly minimumHearingWindowMs: number;
  readonly minimumAppealWindowMs: number;
  readonly feeCapBps: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

/** Throws `invalid-adjudication-terms:<detail>`. */
export function assertAdjudicationTerms(terms: AdjudicationTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-adjudication-terms:shape');
  if (terms.version !== ESCROW_ADJUDICATOR_VERSION)
    throw new Error('invalid-adjudication-terms:version');
  if (!isName(terms.termsId) || !isName(terms.escrowId) || !isName(terms.adjudicatorId))
    throw new Error('invalid-adjudication-terms:identity');
  if (!(ADJUDICATION_ESCROW_KINDS as readonly string[]).includes(terms.escrowKind))
    throw new Error('invalid-adjudication-terms:escrow-kind');
  if (!isAmount(terms.escrowAmount) || terms.escrowAmount <= 0)
    throw new Error('invalid-adjudication-terms:escrow');
  if (!isArrayOf(terms.partyIds) || terms.partyIds.length < 2 || !terms.partyIds.every(isName))
    throw new Error('invalid-adjudication-terms:parties');
  if (new Set(terms.partyIds).size !== terms.partyIds.length)
    throw new Error('invalid-adjudication-terms:duplicate-party');
  if (terms.partyIds.includes(terms.adjudicatorId))
    throw new Error('invalid-adjudication-terms:adjudicator-is-party');
  if (!isAmount(terms.consentCap)) throw new Error('invalid-adjudication-terms:cap');
  if (!isAmount(terms.fee) || terms.fee > terms.consentCap)
    throw new Error('invalid-adjudication-terms:fee');
  if (!Number.isSafeInteger(terms.hearingWindowMs) || terms.hearingWindowMs < 0)
    throw new Error('invalid-adjudication-terms:hearing-window');
  if (!Number.isSafeInteger(terms.appealWindowMs) || terms.appealWindowMs < 0)
    throw new Error('invalid-adjudication-terms:appeal-window');
}

/** Throws `invalid-adjudication-decision:<detail>`. */
export function assertAdjudicationDecision(
  decision: AdjudicationDecision,
  terms?: AdjudicationTerms,
): void {
  if (!isRecord(decision)) throw new Error('invalid-adjudication-decision:shape');
  if (decision.version !== ESCROW_ADJUDICATOR_VERSION)
    throw new Error('invalid-adjudication-decision:version');
  if (!isName(decision.adjudicationId) || !isName(decision.termsId))
    throw new Error('invalid-adjudication-decision:identity');
  if (!(ADJUDICATION_STATUSES as readonly string[]).includes(decision.status))
    throw new Error('invalid-adjudication-decision:status');
  if (!isTime(decision.decidedAt)) throw new Error('invalid-adjudication-decision:decided-at');
  if (!isAmount(decision.fee)) throw new Error('invalid-adjudication-decision:fee');
  if (!isArrayOf(decision.allocation) || decision.allocation.length === 0)
    throw new Error('invalid-adjudication-decision:allocation');
  let total = 0;
  for (const line of decision.allocation) {
    if (!isName(line.partyId) || !isAmount(line.amount))
      throw new Error('invalid-adjudication-decision:line');
    total += line.amount;
  }
  if (terms !== undefined) {
    if (decision.termsId !== terms.termsId) throw new Error('invalid-adjudication-decision:terms');
    const escrow = terms.escrowAmount;
    if (Math.abs(total - escrow) > 1e-9) throw new Error('invalid-adjudication-decision:sum');
    if (decision.fee > terms.consentCap) throw new Error('invalid-adjudication-decision:cap');
    for (const line of decision.allocation)
      if (!terms.partyIds.includes(line.partyId))
        throw new Error(`invalid-adjudication-decision:unknown-party:${line.partyId}`);
  }
}

/** Throws `invalid-escrow-adjudicator-terms:<detail>`. */
export function assertEscrowAdjudicatorTerms(terms: EscrowAdjudicatorTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-escrow-adjudicator-terms:shape');
  if (terms.version !== ESCROW_ADJUDICATOR_VERSION)
    throw new Error('invalid-escrow-adjudicator-terms:version');
  if (!Number.isSafeInteger(terms.minimumHearingWindowMs) || terms.minimumHearingWindowMs < 0)
    throw new Error('invalid-escrow-adjudicator-terms:hearing');
  if (!Number.isSafeInteger(terms.minimumAppealWindowMs) || terms.minimumAppealWindowMs < 0)
    throw new Error('invalid-escrow-adjudicator-terms:appeal');
  if (!isBps(terms.feeCapBps)) throw new Error('invalid-escrow-adjudicator-terms:fee-cap');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
