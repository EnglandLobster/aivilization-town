/**
 * Accounting facts carried by world money events that predate nested `transactions` payloads.
 *
 * New writers attach the same balanced `createMoneyTransfer` transaction the reducer applies, so
 * the generic ledger read model, balance-of-payments fold and observers see these paths from the
 * committed journal without a second book. Events written before this field existed omit it and
 * keep replaying through the appliers' legacy fallback.
 */
import {
  createAccountingTransaction,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';

export const RESIDENTIAL_UPKEEP_ACCOUNTING_REASON = 'residential-upkeep' as const;
export const HOUSEHOLD_CARE_ACCOUNTING_REASON = 'household-care-payment' as const;

/** Paid residential upkeep (passive cadence or cost-share): agent -> housing-maintenance. */
export function residentialUpkeepAccountingTransaction(input: {
  readonly eventId: string;
  readonly agentId: string;
  readonly amount: number;
}): AccountingTransaction | undefined {
  if (!(Number.isFinite(input.amount) && input.amount > 0)) return undefined;
  return createMoneyTransfer({
    transactionId: input.eventId,
    reason: RESIDENTIAL_UPKEEP_ACCOUNTING_REASON,
    from: economicAccount('agent', input.agentId),
    to: economicAccount('external', 'housing-maintenance'),
    amount: input.amount,
  });
}

/** A domestic household-care transfer: payer -> beneficiary, both circulating accounts. */
export function householdCareAccountingTransaction(input: {
  readonly eventId: string;
  readonly payerId: string;
  readonly beneficiaryId: string;
  readonly amount: number;
}): AccountingTransaction | undefined {
  if (!(Number.isFinite(input.amount) && input.amount > 0)) return undefined;
  return createMoneyTransfer({
    transactionId: input.eventId,
    reason: HOUSEHOLD_CARE_ACCOUNTING_REASON,
    from: economicAccount('agent', input.payerId),
    to: economicAccount('agent', input.beneficiaryId),
    amount: input.amount,
  });
}

/**
 * Validate carried transactions against the one shape the reducer expects. An absent field is an
 * old archive and keeps the legacy fallback; a present field must balance and match exactly.
 */
export function assertCarriedAccountingTransactions(
  carried: readonly AccountingTransaction[] | undefined,
  expected: readonly AccountingTransaction[],
  errorCode: string,
): void {
  if (carried === undefined) return;
  if (!Array.isArray(carried) || carried.length !== expected.length) throw new Error(errorCode);
  const items: readonly AccountingTransaction[] = carried;
  for (let index = 0; index < expected.length; index += 1) {
    const want = expected[index]!;
    const item = items[index];
    if (item === undefined) throw new Error(errorCode);
    let actual: AccountingTransaction;
    try {
      actual = createAccountingTransaction(item);
    } catch {
      throw new Error(errorCode);
    }
    if (
      actual.transactionId !== want.transactionId ||
      actual.reason !== want.reason ||
      actual.entries.length !== want.entries.length ||
      !actual.entries.every((entry, entryIndex) => {
        const other = want.entries[entryIndex]!;
        return (
          entry.account.accountId === other.account.accountId &&
          entry.account.sector === other.account.sector &&
          entry.amount === other.amount
        );
      })
    )
      throw new Error(errorCode);
  }
}
