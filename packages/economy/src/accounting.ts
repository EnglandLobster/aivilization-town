import { isCents } from '@aivilization/sim-core';

export type EconomicAccountSector =
  | 'agent'
  | 'enterprise'
  | 'collective'
  | 'estate'
  | 'treasury'
  | 'public-service'
  | 'social-insurance'
  | 'bank'
  | 'market'
  | 'external'
  | 'monetary-authority';

export type EconomicAccount = {
  readonly accountId: string;
  readonly sector: EconomicAccountSector;
};

export type AccountingEntry = {
  readonly account: EconomicAccount;
  /**
   * Signed balance delta in whole cents (`money-cents-v1`): positive credits the account, negative
   * debits it.
   */
  readonly amount: number;
};

export type AccountingTransaction = {
  readonly transactionId: string;
  readonly reason: string;
  readonly entries: readonly AccountingEntry[];
};

export const CIRCULATING_MONEY_SECTORS: ReadonlySet<EconomicAccountSector> = new Set([
  'agent',
  'enterprise',
  'collective',
  'estate',
  'treasury',
  'public-service',
  'social-insurance',
  'bank',
]);

export function economicAccount(sector: EconomicAccountSector, ownerId: string): EconomicAccount {
  if (ownerId.trim().length === 0) {
    throw new Error('economic account ownerId must not be empty');
  }
  return { accountId: `${sector}:${ownerId.trim()}`, sector };
}

export function createMoneyTransfer(input: {
  readonly transactionId: string;
  readonly reason: string;
  readonly from: EconomicAccount;
  readonly to: EconomicAccount;
  readonly amount: number;
}): AccountingTransaction {
  if (!isCents(input.amount) || input.amount <= 0)
    throw new Error(`accounting transfer amount must be positive whole cents, got ${input.amount}`);
  return createAccountingTransaction({
    transactionId: input.transactionId,
    reason: input.reason,
    entries: [
      { account: input.from, amount: -input.amount },
      { account: input.to, amount: input.amount },
    ],
  });
}

export function createAccountingTransaction(input: AccountingTransaction): AccountingTransaction {
  if (input.transactionId.trim().length === 0) {
    throw new Error('accounting transactionId must not be empty');
  }
  if (input.reason.trim().length === 0) {
    throw new Error('accounting reason must not be empty');
  }
  if (input.entries.length < 2) {
    throw new Error('accounting transaction requires at least two entries');
  }
  for (const entry of input.entries) {
    if (!isCents(entry.amount) || entry.amount === 0) {
      throw new Error(`accounting entry amount must be non-zero whole cents, got ${entry.amount}`);
    }
  }
  const total = input.entries.reduce((sum, entry) => sum + entry.amount, 0);
  if (total !== 0) {
    throw new Error(`accounting transaction is unbalanced by ${total}`);
  }
  return {
    transactionId: input.transactionId.trim(),
    reason: input.reason.trim(),
    entries: input.entries.map((entry) => ({
      account: { ...entry.account },
      amount: entry.amount,
    })),
  };
}

/**
 * The simulation's moneySupply tracks spendable balances owned by domestic
 * actors and public accounts (agents, enterprises, collectives, estate custody, the treasury, public
 * services, and the town bank). AMM reserves, the external sector and the
 * monetary authority are counterpart accounts outside that circulation scope.
 */
export function calculateCirculatingMoneyDelta(transaction: AccountingTransaction): number {
  createAccountingTransaction(transaction);
  return transaction.entries
    .filter((entry) => CIRCULATING_MONEY_SECTORS.has(entry.account.sector))
    .reduce((sum, entry) => sum + entry.amount, 0);
}

export function assertMoneySupplyDelta(input: {
  readonly transaction: AccountingTransaction;
  readonly moneySupplyDelta: number;
}): void {
  const expected = calculateCirculatingMoneyDelta(input.transaction);
  if (expected !== input.moneySupplyDelta) {
    throw new Error(
      `money supply delta ${input.moneySupplyDelta} does not match accounting transaction ${expected}`,
    );
  }
}
