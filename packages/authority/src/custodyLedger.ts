/**
 * `court-custody-v1`: the custody ledger and its decisions (RFC W3 §4 D4).
 *
 * A custody account is a domestic circulating account held for a case, a procedure or an
 * adjudication. These pure decisions answer only "may this money move into or out of this
 * account?"; the applier moves the balance the decision allowed. Money never appears or disappears
 * here: a deposit is debited from a named payer and a release is credited to named payees, so the
 * account stays inside "money held = money supply" at every step.
 *
 * A release is discretionary (D4): only a releaser the opening fact named (the court, the agreed
 * adjudicator, an insolvency administrator) may divide the balance, and never beyond it.
 */
import { refusal } from '@aivilization/sim-core';
import {
  COURT_CUSTODY_VERSION,
  CUSTODY_SUBJECT_KINDS,
  type CourtCustodyAccount,
  type CustodySubjectKind,
} from './custody';

export type CustodyRecord = {
  readonly account: CourtCustodyAccount;
  readonly balance: number;
  /** Who may decide a release; fixed by the opening fact. */
  readonly releaserIds: readonly string[];
  readonly closedAt?: number;
};

export type CustodyLedger = Readonly<Record<string, CustodyRecord>>;

export type CustodyDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

export type CustodyAllocationLine = { readonly partyId: string; readonly amount: number };

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const EPSILON = 1e-9;

/** The id of the custody account opened for one subject; both sides of a replay derive it. */
export function custodyIdFor(subjectKind: CustodySubjectKind, subjectId: string): string {
  return `custody:${subjectKind}:${subjectId}`;
}

/** Open one account for a subject. A subject has at most one account. */
export function openCustodyAccount(
  ledger: CustodyLedger,
  input: {
    readonly subjectKind: CustodySubjectKind;
    readonly subjectId: string;
    readonly releaserIds: readonly string[];
    readonly at: number;
    readonly currencyUnit?: string;
  },
): CustodyDecision<CustodyRecord> {
  if (!(CUSTODY_SUBJECT_KINDS as readonly string[]).includes(input.subjectKind))
    return no('custody:subject-kind');
  if (!isName(input.subjectId)) return no('custody:subject');
  if (!isTime(input.at)) return no('custody:at');
  if (input.releaserIds.length === 0 || !input.releaserIds.every(isName))
    return no('custody:releasers');
  const custodyId = custodyIdFor(input.subjectKind, input.subjectId);
  if (ledger[custodyId] !== undefined) return no('custody:already-open');
  return ok({
    account: {
      version: COURT_CUSTODY_VERSION,
      custodyId,
      subjectKind: input.subjectKind,
      subjectId: input.subjectId,
      ...(input.currencyUnit === undefined ? {} : { currencyUnit: input.currencyUnit }),
      inCirculation: true,
      openedAt: input.at,
    },
    balance: 0,
    releaserIds: [...new Set(input.releaserIds)].sort(),
  });
}

/** A payer moves part of its own balance into an open account. */
export function decideCustodyDeposit(
  ledger: CustodyLedger,
  input: { readonly custodyId: string; readonly amount: number; readonly payerBalance: number },
): CustodyDecision<{ readonly balanceAfter: number }> {
  const record = ledger[input.custodyId];
  if (record === undefined) return no('custody:unknown');
  if (record.closedAt !== undefined) return no('custody:closed');
  if (!isPositive(input.amount)) return no('custody:amount');
  if (input.payerBalance + EPSILON < input.amount)
    return no(refusal('custody:payer-insufficient-funds'));
  return ok({ balanceAfter: record.balance + input.amount });
}

/**
 * A releaser divides part (or all) of the balance among named payees. The sum never exceeds the
 * balance; the account closes when the release empties it and `close` is asked.
 */
export function decideCustodyRelease(
  ledger: CustodyLedger,
  input: {
    readonly custodyId: string;
    readonly by: string;
    readonly allocation: readonly CustodyAllocationLine[];
    /** Releases on behalf of a procedure the code runs (an enforcement) skip the releaser check. */
    readonly procedural?: boolean;
  },
): CustodyDecision<{ readonly total: number; readonly balanceAfter: number }> {
  const record = ledger[input.custodyId];
  if (record === undefined) return no('custody:unknown');
  if (record.closedAt !== undefined) return no('custody:closed');
  if (input.procedural !== true && !record.releaserIds.includes(input.by))
    return no('custody:not-a-releaser');
  if (input.allocation.length === 0) return no('custody:allocation');
  let total = 0;
  for (const line of input.allocation) {
    if (!isName(line.partyId) || !isPositive(line.amount)) return no('custody:allocation');
    total += line.amount;
  }
  if (total > record.balance + EPSILON) return no('custody:allocation-exceeds-balance');
  return ok({ total, balanceAfter: Math.max(0, record.balance - total) });
}

/** Pure applier: move a signed amount through one account (the decision already checked it). */
export function applyCustodyMovement(
  ledger: CustodyLedger,
  custodyId: string,
  delta: number,
): CustodyLedger {
  const record = ledger[custodyId];
  if (record === undefined) throw new Error(`custody-unknown:${custodyId}`);
  const balance = record.balance + delta;
  if (balance < -EPSILON) throw new Error(`custody-overdrawn:${custodyId}`);
  return {
    ...ledger,
    [custodyId]: { ...record, balance: Math.abs(balance) < EPSILON ? 0 : balance },
  };
}

/** The total the custody accounts hold; it is part of the domestic money supply. */
export function custodyLedgerTotal(ledger: CustodyLedger): number {
  return Object.values(ledger).reduce((sum, record) => sum + record.balance, 0);
}
