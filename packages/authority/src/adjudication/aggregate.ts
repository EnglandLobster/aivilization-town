/**
 * The `escrow-adjudicator-v1` aggregate: terms, procedure and settlement (RFC W2b §4 D8).
 *
 * A clause attaches to one escrow and names an adjudicator who is not a party, each party's exact
 * consent cap (fine plus fee), a hearing window and an appeal window. A decision allocates the
 * escrow exactly and the adjudicator receives only its agreed fee, carved from the escrow so no
 * money is created. The hearing window must have elapsed before a decision. The public court can
 * take the case at any time before enforcement; a takeover freezes the escrow until judgment.
 *
 * Pure decisions and folds only; the authority package owns the invariants.
 */
import {
  assertAdjudicationDecision,
  assertAdjudicationTerms,
  ESCROW_ADJUDICATOR_VERSION,
  type AdjudicationAllocation,
  type AdjudicationDecision,
  type AdjudicationStatus,
  type AdjudicationTerms,
  type EscrowAdjudicatorTerms,
} from '../adjudication';

export type AdjudicationRecord = {
  readonly termsId: string;
  readonly escrowId: string;
  readonly escrowAmount: number;
  readonly adjudicatorId: string;
  /** Each party's exact consented ceiling for fine plus fee. */
  readonly consentCap: number;
  readonly partyIds: readonly string[];
  readonly status: AdjudicationStatus;
  readonly openedBy: string;
  readonly openedAt: number;
  readonly notifiedAt?: number;
  readonly defendedAt?: number;
  readonly decidedAt?: number;
  readonly decision?: AdjudicationDecision;
  readonly courtCaseId?: string;
  readonly frozenAt?: number;
  readonly enforcedAt?: number;
  readonly supersededAt?: number;
};

/** The ledger is a map from adjudication id to its record. */
export type AdjudicationLedger = Readonly<Record<string, AdjudicationRecord>>;

export type AdjudicationDecisionResult<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accepted = <T>(value: T): AdjudicationDecisionResult<T> => ({ accepted: true, value });
const refused = <T>(reason: string): AdjudicationDecisionResult<T> => ({
  accepted: false,
  reason,
});

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function emptyAdjudicationLedger(): AdjudicationLedger {
  return {};
}

/** The definition floor and fee ceiling are checked before any term is accepted. */
export function adjudicationTermsRefusal(
  terms: AdjudicationTerms,
  clause: EscrowAdjudicatorTerms,
): string | undefined {
  try {
    assertAdjudicationTerms(terms);
  } catch (error) {
    return error instanceof Error ? error.message : 'invalid-terms';
  }
  if (terms.hearingWindowMs < clause.minimumHearingWindowMs) return 'hearing-window-below-floor';
  if (terms.appealWindowMs < clause.minimumAppealWindowMs) return 'appeal-window-below-floor';
  if (terms.fee * 10_000 > terms.escrowAmount * clause.feeCapBps) return 'fee-above-definition-cap';
  return undefined;
}

/** Open one procedure. The opener must be a party and the adjudicator never is. */
export function openAdjudication(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly terms: AdjudicationTerms;
    readonly clause?: EscrowAdjudicatorTerms;
    readonly openedBy: string;
    readonly at: number;
  },
): AdjudicationDecisionResult<{
  readonly ledger: AdjudicationLedger;
  readonly record: AdjudicationRecord;
}> {
  if (!isName(input.adjudicationId)) return refused('invalid-adjudication-id');
  if (ledger[input.adjudicationId] !== undefined) return refused('duplicate-adjudication');
  if (!isTime(input.at)) return refused('invalid-opened-at');
  const termsReason =
    input.clause === undefined ? undefined : adjudicationTermsRefusal(input.terms, input.clause);
  if (termsReason !== undefined) return refused(termsReason);
  else {
    try {
      assertAdjudicationTerms(input.terms);
    } catch (error) {
      return refused(error instanceof Error ? error.message : 'invalid-terms');
    }
  }
  if (input.openedBy !== input.terms.partyIds[0] && !input.terms.partyIds.includes(input.openedBy))
    return refused('opener-not-party');
  const record: AdjudicationRecord = {
    termsId: input.terms.termsId,
    escrowId: input.terms.escrowId,
    escrowAmount: input.terms.escrowAmount,
    adjudicatorId: input.terms.adjudicatorId,
    consentCap: input.terms.consentCap,
    partyIds: [...input.terms.partyIds],
    status: 'opened',
    openedBy: input.openedBy,
    openedAt: input.at,
  };
  return accepted({ ledger: { ...ledger, [input.adjudicationId]: record }, record });
}

/** Fold an opened fact. The terms travel beside the ledger because the payload carries their id. */
export function applyAdjudicationOpened(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly terms: AdjudicationTerms;
    readonly openedBy: string;
    readonly at: number;
  },
): AdjudicationLedger {
  if (ledger[input.adjudicationId] !== undefined) return ledger;
  return {
    ...ledger,
    [input.adjudicationId]: {
      termsId: input.terms.termsId,
      escrowId: input.terms.escrowId,
      escrowAmount: input.terms.escrowAmount,
      adjudicatorId: input.terms.adjudicatorId,
      consentCap: input.terms.consentCap,
      partyIds: [...input.terms.partyIds],
      status: 'opened',
      openedBy: input.openedBy,
      openedAt: input.at,
    },
  };
}

/** Notify the other party; the hearing window runs from this fact. */
export function notifyAdjudication(
  ledger: AdjudicationLedger,
  input: { readonly adjudicationId: string; readonly by: string; readonly at: number },
): AdjudicationDecisionResult<{
  readonly ledger: AdjudicationLedger;
  readonly record: AdjudicationRecord;
}> {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return refused('unknown-adjudication');
  if (record.status !== 'opened') return refused(`illegal-status:${record.status}`);
  if (!isTime(input.at)) return refused('invalid-notified-at');
  const next: AdjudicationRecord = { ...record, status: 'notified', notifiedAt: input.at };
  return accepted({ ledger: { ...ledger, [input.adjudicationId]: next }, record: next });
}

export function applyAdjudicationNotified(
  ledger: AdjudicationLedger,
  input: { readonly adjudicationId: string; readonly at: number },
): AdjudicationLedger {
  const record = ledger[input.adjudicationId];
  if (record === undefined || record.status !== 'opened') return ledger;
  return {
    ...ledger,
    [input.adjudicationId]: { ...record, status: 'notified', notifiedAt: input.at },
  };
}

/** The other party argues inside the window. */
export function defendAdjudication(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly by: string;
    readonly at: number;
    readonly hearingWindowMs: number;
  },
): AdjudicationDecisionResult<{
  readonly ledger: AdjudicationLedger;
  readonly record: AdjudicationRecord;
}> {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return refused('unknown-adjudication');
  if (record.status !== 'notified') return refused(`illegal-status:${record.status}`);
  if (!record.partyIds.includes(input.by)) return refused('not-party');
  const notifiedAt = record.notifiedAt ?? record.openedAt;
  if (input.at < notifiedAt || input.at > notifiedAt + input.hearingWindowMs)
    return refused('hearing-window-closed');
  const next: AdjudicationRecord = { ...record, status: 'defended', defendedAt: input.at };
  return accepted({ ledger: { ...ledger, [input.adjudicationId]: next }, record: next });
}

function fineFor(
  record: AdjudicationRecord,
  partyId: string,
  allocation: readonly AdjudicationAllocation[],
): number {
  const share = record.escrowAmount / record.partyIds.length;
  const received = allocation.find((line) => line.partyId === partyId)?.amount ?? 0;
  return Math.max(0, share - received);
}

/**
 * Decide within the terms. The allocation lines sum to the escrow; the fee is within the consent
 * cap together with every party's loss; the adjudicator receives no allocation line; the hearing
 * window has elapsed.
 */
export function decideAdjudication(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly decision: AdjudicationDecision;
    readonly hearingWindowMs: number;
    readonly at: number;
  },
): AdjudicationDecisionResult<{
  readonly ledger: AdjudicationLedger;
  readonly record: AdjudicationRecord;
  readonly decision: AdjudicationDecision;
}> {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return refused('unknown-adjudication');
  if (record.status !== 'notified' && record.status !== 'defended')
    return refused(`illegal-status:${record.status}`);
  if (record.frozenAt !== undefined) return refused('escrow-frozen');
  const notifiedAt = record.notifiedAt ?? record.openedAt;
  if (input.at < notifiedAt + input.hearingWindowMs) return refused('hearing-window-open');
  if (input.decision.termsId !== record.termsId) return refused('terms-mismatch');
  try {
    assertAdjudicationDecision(input.decision, {
      version: ESCROW_ADJUDICATOR_VERSION,
      termsId: record.termsId,
      escrowId: record.escrowId,
      escrowKind: 'escrow-order',
      escrowAmount: record.escrowAmount,
      adjudicatorId: record.adjudicatorId,
      partyIds: record.partyIds,
      consentCap: record.consentCap,
      hearingWindowMs: input.hearingWindowMs,
      appealWindowMs: 0,
      fee: input.decision.fee,
    });
  } catch (error) {
    return refused(error instanceof Error ? error.message : 'invalid-decision');
  }
  if (
    input.decision.allocation.some(
      (line) => line.partyId === record.adjudicatorId && line.amount > 0,
    )
  )
    return refused('adjudicator-must-not-benefit');
  for (const partyId of record.partyIds)
    if (
      fineFor(record, partyId, input.decision.allocation) + input.decision.fee >
      record.consentCap
    )
      return refused(`consent-cap-exceeded:${partyId}`);
  const decision: AdjudicationDecision = {
    ...input.decision,
    status: 'decided',
    decidedAt: input.at,
  };
  const next: AdjudicationRecord = {
    ...record,
    status: 'decided',
    decidedAt: input.at,
    decision,
  };
  return accepted({ ledger: { ...ledger, [input.adjudicationId]: next }, record: next, decision });
}

/** Fold a decided fact; the payload carries the full decision so no term lookup is needed. */
export function applyAdjudicationDecided(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly decision: AdjudicationDecision;
    readonly at: number;
  },
): AdjudicationLedger {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return ledger;
  return {
    ...ledger,
    [input.adjudicationId]: {
      ...record,
      status: input.decision.status === 'enforced' ? 'decided' : input.decision.status,
      decidedAt: input.at,
      decision: input.decision,
    },
  };
}

/** A party appeals inside the window; the escrow freezes while the court decides. */
export function appealAdjudication(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly by: string;
    readonly at: number;
    readonly appealWindowMs: number;
  },
): AdjudicationDecisionResult<{
  readonly ledger: AdjudicationLedger;
  readonly record: AdjudicationRecord;
}> {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return refused('unknown-adjudication');
  if (record.status !== 'decided') return refused(`illegal-status:${record.status}`);
  if (!record.partyIds.includes(input.by)) return refused('not-party');
  const decidedAt = record.decidedAt ?? record.openedAt;
  if (input.at > decidedAt + input.appealWindowMs) return refused('appeal-window-closed');
  const next: AdjudicationRecord = { ...record, status: 'appealed', frozenAt: input.at };
  return accepted({ ledger: { ...ledger, [input.adjudicationId]: next }, record: next });
}

/**
 * A public court takes the case. The takeover supersedes the private decision and freezes the
 * escrow until judgment; the private adjudicator can never be excluded from public review.
 */
export function courtTakesOverAdjudication(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly courtCaseId: string;
    readonly at: number;
    readonly appealWindowMs: number;
  },
): AdjudicationDecisionResult<{
  readonly ledger: AdjudicationLedger;
  readonly record: AdjudicationRecord;
}> {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return refused('unknown-adjudication');
  if (record.status === 'enforced' || record.status === 'superseded')
    return refused(`illegal-status:${record.status}`);
  if (!isName(input.courtCaseId)) return refused('invalid-court-case');
  if (record.status === 'decided' || record.status === 'appealed') {
    const decidedAt = record.decidedAt ?? record.openedAt;
    if (input.at > decidedAt + input.appealWindowMs) return refused('appeal-window-closed');
  }
  const next: AdjudicationRecord = {
    ...record,
    status: 'superseded',
    courtCaseId: input.courtCaseId,
    frozenAt: input.at,
    supersededAt: input.at,
  };
  return accepted({ ledger: { ...ledger, [input.adjudicationId]: next }, record: next });
}

export function applyAdjudicationSuperseded(
  ledger: AdjudicationLedger,
  input: { readonly adjudicationId: string; readonly courtCaseId: string; readonly at: number },
): AdjudicationLedger {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return ledger;
  return {
    ...ledger,
    [input.adjudicationId]: {
      ...record,
      status: 'superseded',
      courtCaseId: input.courtCaseId,
      frozenAt: input.at,
      supersededAt: input.at,
    },
  };
}

/**
 * The fee is carved from the escrow before the parties are paid, so the sum of payouts plus the
 * fee equals the escrow exactly. When a fee payer's line is smaller than the fee, the carve spills
 * deterministically to the next largest line (party id breaks ties).
 */
export function settleAdjudication(input: { readonly decision: AdjudicationDecision }): {
  readonly payouts: readonly AdjudicationAllocation[];
  readonly feeToAdjudicator: number;
  readonly total: number;
} {
  const remaining = input.decision.allocation
    .map((line) => ({ partyId: line.partyId, amount: line.amount }))
    .sort((left, right) =>
      right.amount === left.amount
        ? left.partyId.localeCompare(right.partyId)
        : right.amount - left.amount,
    );
  let fee = input.decision.fee;
  for (const line of remaining) {
    if (fee <= 0) break;
    const taken = Math.min(line.amount, fee);
    line.amount -= taken;
    fee -= taken;
  }
  if (fee > 0) throw new Error('adjudication-fee-exceeds-escrow');
  // The decision's allocation sum equals the escrow; payouts plus the fee therefore equal it.
  const payouts = remaining
    .filter((line) => line.amount > 0)
    .sort((left, right) => left.partyId.localeCompare(right.partyId));
  return {
    payouts,
    feeToAdjudicator: input.decision.fee,
    total: payouts.reduce((sum, line) => sum + line.amount, 0) + input.decision.fee,
  };
}

/** Enforcement only after the appeal window has closed and no court froze the escrow. */
export function enforceAdjudication(
  ledger: AdjudicationLedger,
  input: {
    readonly adjudicationId: string;
    readonly at: number;
    readonly appealWindowMs: number;
  },
): AdjudicationDecisionResult<{
  readonly ledger: AdjudicationLedger;
  readonly record: AdjudicationRecord;
  readonly settlement: ReturnType<typeof settleAdjudication>;
}> {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return refused('unknown-adjudication');
  if (record.status === 'superseded') return refused('court-took-over');
  if (record.status === 'enforced') return refused('already-enforced');
  if (record.status !== 'decided' || record.decision === undefined)
    return refused(`illegal-status:${record.status}`);
  if (record.frozenAt !== undefined) return refused('escrow-frozen');
  const decidedAt = record.decidedAt ?? record.openedAt;
  if (input.at < decidedAt + input.appealWindowMs) return refused('appeal-window-open');
  const settlement = settleAdjudication({ decision: record.decision });
  const next: AdjudicationRecord = { ...record, status: 'enforced', enforcedAt: input.at };
  return accepted({
    ledger: { ...ledger, [input.adjudicationId]: next },
    record: next,
    settlement,
  });
}

export function applyAdjudicationEnforced(
  ledger: AdjudicationLedger,
  input: { readonly adjudicationId: string; readonly at: number },
): AdjudicationLedger {
  const record = ledger[input.adjudicationId];
  if (record === undefined) return ledger;
  return {
    ...ledger,
    [input.adjudicationId]: { ...record, status: 'enforced', enforcedAt: input.at },
  };
}

/** True while a court has taken the escrow and judgment is still pending. */
export function isAdjudicationFrozen(record: AdjudicationRecord): boolean {
  return record.frozenAt !== undefined && record.courtCaseId !== undefined;
}

/** The decision a caller may read, or undefined before a private decision exists. */
export function adjudicationDecisionOf(
  ledger: AdjudicationLedger,
  adjudicationId: string,
): AdjudicationDecision | undefined {
  return ledger[adjudicationId]?.decision;
}

/** Fine plus fee for one party, as the consent-cap test measures it. */
export function partyBurden(
  record: AdjudicationRecord,
  decision: AdjudicationDecision,
  partyId: string,
): number {
  return fineFor(record, partyId, decision.allocation) + decision.fee;
}
