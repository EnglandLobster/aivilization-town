/**
 * Definition-transfer execution (Track D): the public, resident-immutable schedule is turned into
 * postings for one period. A posting names the rule and period that produced it, carries a
 * balanced accounting transaction and targets the treasury (a superior grant) or a household's
 * common account (a remittance).
 *
 * The function takes the eligible population and filled offices as arguments, never a resident's
 * claim: a resident cannot change an amount, a target or a cadence by writing text. Every posting
 * is created before any is returned, so a bad rule fails the whole period instead of crediting
 * half of it.
 */
import { createMoneyTransfer, economicAccount, type AccountingTransaction } from './accounting';
import {
  definitionTransferAmount,
  type DefinitionTransferRule,
  type DefinitionTransferSchedule,
  type TransferCadence,
} from './definitionTransfers';

export const TRANSFER_PERIOD_DAYS: Readonly<Record<TransferCadence, number>> = {
  daily: 1,
  monthly: 30,
  quarterly: 90,
  annual: 365,
};

const DAY_MS = 86_400_000;

/** The whole number of complete periods before `at`; the current period is index `at / length`. */
export function definitionTransferPeriodIndex(cadence: TransferCadence, at: number): number {
  if (!Number.isFinite(at) || at < 0) throw new Error('invalid-transfer-instant');
  const length = TRANSFER_PERIOD_DAYS[cadence] * DAY_MS;
  return Math.floor(at / length);
}

/** A stable, traceable period key: `monthly:0`, `quarterly:1`, `annual:0`. */
export function definitionTransferPeriod(cadence: TransferCadence, at: number): string {
  return `${cadence}:${definitionTransferPeriodIndex(cadence, at)}`;
}

/** True on a whole-period boundary strictly after the epoch (founding is not a transfer). */
export function definitionTransferDueAt(cadence: TransferCadence, at: number): boolean {
  if (!Number.isFinite(at) || at <= 0) return false;
  return at % (TRANSFER_PERIOD_DAYS[cadence] * DAY_MS) === 0;
}

/**
 * Every whole-period boundary in `(from, to]`, ascending. A clock that steps over a boundary
 * still owes that period: the schedule is enumerated, never sampled at the step's end.
 */
export function definitionTransferBoundariesBetween(
  cadence: TransferCadence,
  from: number,
  to: number,
): readonly number[] {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0)
    throw new Error('invalid-transfer-interval');
  const length = TRANSFER_PERIOD_DAYS[cadence] * DAY_MS;
  const boundaries: number[] = [];
  for (let at = (Math.floor(from / length) + 1) * length; at <= to; at += length)
    boundaries.push(at);
  return boundaries;
}

/** The first whole-period boundary of any rule strictly after `at`, or `undefined` for no rule. */
export function nextDefinitionTransferBoundary(
  schedule: DefinitionTransferSchedule,
  at: number,
): number | undefined {
  let next: number | undefined;
  for (const rule of schedule.rules) {
    const length = TRANSFER_PERIOD_DAYS[rule.cadence] * DAY_MS;
    const boundary = (Math.floor(at / length) + 1) * length;
    if (next === undefined || boundary < next) next = boundary;
  }
  return next;
}

/** One period's posting. The transaction is what the event payload carries. */
export type DefinitionTransferPosting = {
  readonly ruleId: string;
  readonly kind: DefinitionTransferRule['kind'];
  readonly cadence: TransferCadence;
  readonly period: string;
  readonly periodIndex: number;
  readonly amount: number;
  readonly accountId: string;
  readonly householdId?: string;
  readonly at: number;
  readonly transaction: AccountingTransaction;
};

/**
 * The account a rule credits, by convention: a superior grant enters the public treasury, a
 * remittance enters the household's collective account, or the named recipient resident's own
 * account when the rule names one. The convention is data the event records,
 * so a reader never has to guess where the money landed.
 */
export function definitionTransferAccountId(rule: DefinitionTransferRule): string {
  if (rule.kind === 'superior-grant') return 'treasury:public-treasury';
  if (rule.recipientResidentId !== undefined) return `agent:${rule.recipientResidentId}`;
  if (rule.householdId === undefined)
    throw new Error('invalid-definition-transfer:remittance-household');
  return `collective:${rule.householdId}`;
}

/** The outside account the transfer comes from, named by its public source. */
function transferSourceAccount(rule: DefinitionTransferRule) {
  return economicAccount(
    'external',
    rule.kind === 'superior-grant' ? 'superior-government' : 'migrant-remittance',
  );
}

function transferTargetAccount(rule: DefinitionTransferRule) {
  if (rule.kind === 'superior-grant') return economicAccount('treasury', 'public-treasury');
  if (rule.recipientResidentId !== undefined)
    return economicAccount('agent', rule.recipientResidentId);
  if (rule.householdId === undefined)
    throw new Error('invalid-definition-transfer:remittance-household');
  return economicAccount('collective', rule.householdId);
}

/**
 * Every posting due at `at` for the schedule, in schedule order. Rules whose amount is zero this
 * period produce no posting (there is nothing to post), but a malformed rule still throws before
 * any posting is built.
 *
 * `accountOpen`, when given, says whether the account a rule credits still exists at `at`. A rule
 * whose recipient has left the town (a remittance to a resident who has died, a household account
 * that was closed) is not paid this period: the money never leaves the outside, so no posting, no
 * money-supply change and no ledger entry exist for it, and the rest of the period posts as usual.
 * The rule itself is unchanged; a later period pays again if the account exists then.
 */
export function postDefinitionTransfers(input: {
  readonly schedule: DefinitionTransferSchedule;
  readonly at: number;
  readonly eligiblePeople: number;
  readonly filledOffices: number;
  /** Override the period used in the trace; defaults to the period `at` falls in. */
  readonly period?: string;
  readonly periodIndex?: number;
  readonly accountOpen?: (accountId: string) => boolean;
}): DefinitionTransferPosting[] {
  const postings: DefinitionTransferPosting[] = [];
  const explicitPeriod = input.period !== undefined || input.periodIndex !== undefined;
  for (const rule of input.schedule.rules) {
    if (!explicitPeriod && !definitionTransferDueAt(rule.cadence, input.at)) continue;
    const amount = definitionTransferAmount(rule, input.eligiblePeople, input.filledOffices);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('invalid-transfer-amount');
    if (amount === 0) continue;
    if (input.accountOpen !== undefined && !input.accountOpen(definitionTransferAccountId(rule)))
      continue;
    const periodIndex = input.periodIndex ?? definitionTransferPeriodIndex(rule.cadence, input.at);
    const period = input.period ?? definitionTransferPeriod(rule.cadence, input.at);
    const transaction = createMoneyTransfer({
      transactionId: `definition-transfer:${rule.ruleId}:${period}`,
      // `transfer` is part of the balance-of-payments classification vocabulary.
      reason: `definition-transfer-${rule.kind}`,
      from: transferSourceAccount(rule),
      to: transferTargetAccount(rule),
      amount,
    });
    postings.push({
      ruleId: rule.ruleId,
      kind: rule.kind,
      cadence: rule.cadence,
      period,
      periodIndex,
      amount,
      accountId: definitionTransferAccountId(rule),
      ...(rule.householdId === undefined ? {} : { householdId: rule.householdId }),
      at: input.at,
      transaction,
    });
  }
  return postings;
}

/** The rules due at `at`, each with the period it is paid for. */
export function dueDefinitionTransferRules(
  schedule: DefinitionTransferSchedule,
  at: number,
): readonly { readonly rule: DefinitionTransferRule; readonly period: string }[] {
  return schedule.rules
    .filter((rule) => definitionTransferDueAt(rule.cadence, at))
    .map((rule) => ({ rule, period: definitionTransferPeriod(rule.cadence, at) }));
}
