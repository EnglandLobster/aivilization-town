import { asAgentId, asLoanId, type AgentId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  applyCreditDomainEvent,
  decideDeposit,
  decideIssueLoan,
  decideWithdraw,
  type CreditDecision,
} from './aggregate';
import {
  applyCreditV2DomainEvent,
  assertCreditV2RiskPolicy,
  CREDIT_V2_RISK_POLICY,
  decideDepositV2,
  decideIssueLoanV2,
  decideLiquidateDeceasedCustomerV2,
  decideRecoverDefaultedLoan,
  decideStartTimeWeightedDepositAccrual,
  decideWithdrawV2,
  decideWriteOffDefaultedLoan,
  delinquentDebt,
  evaluateDailyCreditAccrualV2,
  outstandingDebt,
  resolveCreditLimitV2,
  unresolvedDefaultedDebt,
  withdrawableDepositBalance,
  type CreditV2Decision,
  type CreditV2DomainEvent,
  type CreditV2RiskPolicy,
} from './creditV2';
import { evaluateDailyCreditAccrual } from './lifecycle';
import { createBankState, normalizeBankState, type BankState, type LoanState } from './model';
import { resolveCreditLimit, type CreditPolicy } from './policy';

const DAY = 86_400_000;
const borrower = asAgentId('borrower');
const shop = asAgentId('shop');
const saver = asAgentId('saver');
const risk = CREDIT_V2_RISK_POLICY;
const rich = { [saver]: 100_000 };

const policy: CreditPolicy = {
  policyVersion: 'credit-v1',
  depositDailyInterestRate: 0.001,
  loanDailyInterestRate: 0.01,
  loanTermDays: 30,
  accrualCadenceMs: DAY,
  reserveRatio: 0.2,
  maxLoansPerAgent: 1,
  graceMissedPayments: 3,
  baseLoanLimit: 5000,
  creditLimitRepaidBonusRatio: 0.2,
  creditLimitDefaultPenaltyRatio: 0.5,
  creditLimitMinMultiplier: 0.1,
  creditLimitMaxMultiplier: 3,
  source: 'credit-v2 test fixture',
};

/**
 * A tiny town ledger: the bank aggregate plus every customer's wallet. Each
 * event moves wallet cash exactly as the world adapter does, so the money
 * supply (bank cash + all wallets) must stay constant under every fold.
 */
class Town {
  bank: BankState | undefined;
  readonly wallets = new Map<AgentId, number>();
  readonly log: CreditV2DomainEvent[] = [];
  private readonly supply: number;

  constructor(bank: BankState | undefined, wallets: Record<string, number>) {
    this.bank = bank;
    for (const [id, cash] of Object.entries(wallets)) this.wallets.set(asAgentId(id), cash);
    this.supply = this.moneySupply();
  }

  wallet(id: AgentId): number {
    return this.wallets.get(id) ?? 0;
  }

  moneySupply(): number {
    return (this.bank?.balance ?? 0) + [...this.wallets.values()].reduce((a, b) => a + b, 0);
  }

  pay(from: AgentId, to: AgentId, amount: number): void {
    this.move(from, -amount);
    this.move(to, amount);
  }

  accept(decision: CreditDecision | CreditV2Decision): readonly CreditV2DomainEvent[] {
    if (decision.status !== 'accepted') throw new Error(`rejected: ${decision.reason}`);
    for (const event of decision.events) this.apply(event);
    return decision.events;
  }

  apply(event: CreditV2DomainEvent): void {
    const before = this.bank;
    this.bank = applyCreditV2DomainEvent(this.bank, event);
    this.log.push(event);
    switch (event.type) {
      case 'LoanIssued':
        this.move(event.borrowerAgentId, event.principal);
        break;
      case 'DepositMade':
      case 'TimedDepositMade':
        this.move(event.agentId, -event.amount);
        break;
      case 'WithdrawalMade':
      case 'TimedWithdrawalMade':
        this.move(event.agentId, event.amount);
        break;
      case 'LoanRepaid':
      case 'LoanDefaulted':
        this.move(event.borrowerAgentId, -event.paidAmount);
        break;
      case 'LoanInstallmentCollected': {
        this.move(event.borrowerAgentId, -event.cashPaid);
        // Set-off is a book entry: the deposit falls by exactly the set-off amount.
        const depositBefore = before?.deposits[event.borrowerAgentId] ?? 0;
        const depositAfter = this.bank.deposits[event.borrowerAgentId] ?? 0;
        expect(depositBefore - depositAfter).toBeCloseTo(event.depositSetOff, 9);
        break;
      }
      case 'DefaultedLoanRecovered':
        this.move(event.borrowerAgentId, -event.paidAmount);
        break;
      case 'DepositInterestPaid':
        for (const payment of event.payments) this.move(payment.agentId, payment.amount);
        break;
      case 'TimeWeightedDepositInterestPaid':
        for (const settlement of event.settlements) {
          this.move(settlement.agentId, settlement.amount);
        }
        break;
      default:
        break;
    }
    expect(this.moneySupply()).toBeCloseTo(this.supply, 6);
  }

  cadenceV1(now: number): readonly CreditV2DomainEvent[] {
    const decision = evaluateDailyCreditAccrual({
      bank: this.mustBank(),
      now,
      policy,
      borrowerBalance: (id) => this.wallet(id),
    });
    for (const event of decision.events) this.apply(event);
    return decision.events;
  }

  cadenceV2(now: number, settles?: (id: AgentId) => boolean): readonly CreditV2DomainEvent[] {
    const decision = evaluateDailyCreditAccrualV2({
      bank: this.mustBank(),
      now,
      policy,
      riskPolicy: risk,
      borrowerBalance: (id) => (settles === undefined || settles(id) ? this.wallet(id) : undefined),
    });
    for (const event of decision.events) this.apply(event);
    return decision.events;
  }

  mustBank(): BankState {
    if (this.bank === undefined) throw new Error('no bank');
    return this.bank;
  }

  private move(id: AgentId, delta: number): void {
    const next = this.wallet(id) + delta;
    expect(next).toBeGreaterThanOrEqual(-1e-9);
    this.wallets.set(id, next);
  }
}

function v2Town(wallets: Record<string, number>, reserves = 10_000): Town {
  const town = new Town(createBankState({ reserves }), wallets);
  town.accept(
    decideStartTimeWeightedDepositAccrual({ bank: town.bank, startedAt: 0, riskPolicy: risk }),
  );
  return town;
}

function loanOf(town: Town, loanId: string): LoanState {
  const loan = town.mustBank().loans[loanId];
  if (loan === undefined) throw new Error(`no loan ${loanId}`);
  return loan;
}

describe('E-02 reproduction: v1 lets a defaulter borrow again and withdraw the deposit', () => {
  test('borrow → deposit at the same bank → default after 4 days → re-borrow → withdraw all', () => {
    const town = new Town(createBankState({ reserves: 10_000 }), { [borrower]: 0 });
    town.accept(
      decideIssueLoan({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrower,
        amount: 5000,
        issuedAt: 0,
        policy,
      }),
    );
    town.accept(decideDeposit({ bank: town.bank, agentId: borrower, amount: 5000 }));

    for (let day = 1; day <= 4; day += 1) town.cadenceV1(day * DAY);
    expect(loanOf(town, 'loan-1').status).toBe('defaulted');
    // The deposit was never touched by collection, and kept earning interest.
    expect(town.mustBank().deposits[borrower]).toBe(5000);
    expect(town.log.filter((event) => event.type === 'DepositInterestPaid')).toHaveLength(4);
    // The default leaves a 0.5× limit (min multiplier keeps it above 0) and
    // the cap counts only active loans, so the same borrower borrows again.
    expect(
      resolveCreditLimit({ history: town.mustBank().creditHistoryByAgent[borrower], policy }),
    ).toBe(2500);
    town.accept(
      decideIssueLoan({
        bank: town.bank,
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrower,
        amount: 2500,
        issuedAt: 4 * DAY,
        policy,
      }),
    );
    // ...and the whole deposit walks out while 5000+ of defaulted debt stays unpaid.
    town.accept(decideWithdraw({ bank: town.bank, agentId: borrower, amount: 5000 }));
    expect(town.wallet(borrower)).toBeGreaterThan(7500);
    expect(unresolvedDefaultedDebt(town.mustBank(), borrower)).toBeGreaterThan(5000);
  });
});

describe('credit-v2 closes the default loop', () => {
  test('set-off collects installments from the same-bank deposit, so parking the loan cannot default', () => {
    const town = v2Town({ [borrower]: 0 });
    town.accept(
      decideIssueLoanV2({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrower,
        amount: 5000,
        issuedAt: 0,
        policy,
        riskPolicy: risk,
      }),
    );
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: borrower,
        amount: 5000,
        madeAt: 0,
        riskPolicy: risk,
      }),
    );
    const day1 = town.cadenceV2(DAY);
    expect(day1[0]).toMatchObject({
      type: 'LoanInstallmentCollected',
      cashPaid: 0,
      missedPayments: 0,
      status: 'active',
    });
    const due = Math.round(5000 / 30) + 50;
    expect(day1[0]?.type === 'LoanInstallmentCollected' && day1[0].depositSetOff).toBeCloseTo(
      due,
      9,
    );
    for (let day = 2; day <= 4; day += 1) town.cadenceV2(day * DAY);
    const loan = loanOf(town, 'loan-1');
    expect(loan.status).toBe('active');
    expect(loan.missedPayments).toBe(0);
    expect(town.mustBank().deposits[borrower]).toBeLessThan(5000 - 3 * due);
  });

  test('a defaulter cannot borrow, cannot withdraw held deposit, and new deposits are set off', () => {
    const town = v2Town({ [borrower]: 0, [shop]: 10_000 });
    town.accept(
      decideIssueLoanV2({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrower,
        amount: 5000,
        issuedAt: 0,
        policy,
        riskPolicy: risk,
      }),
    );
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: borrower,
        amount: 5000,
        madeAt: 0,
        riskPolicy: risk,
      }),
    );
    // While the loan is current the deposit is the borrower's to withdraw.
    town.accept(
      decideWithdrawV2({
        bank: town.bank,
        agentId: borrower,
        amount: 5000,
        withdrawnAt: 1,
        riskPolicy: risk,
      }),
    );
    town.pay(borrower, shop, town.wallet(borrower));
    for (let day = 1; day <= 4; day += 1) town.cadenceV2(day * DAY);
    expect(loanOf(town, 'loan-1').status).toBe('defaulted');
    const bank = town.mustBank();
    expect(bank.creditHistoryByAgent[borrower]).toEqual({ repaidCount: 0, defaultedCount: 1 });

    // No new loan: effective limit 0 (v1 would still offer 2500).
    expect(resolveCreditLimitV2({ bank, borrowerAgentId: borrower, policy })).toBe(0);
    expect(resolveCreditLimit({ history: bank.creditHistoryByAgent[borrower], policy })).toBe(2500);
    const reborrow = decideIssueLoanV2({
      bank,
      loanId: asLoanId('loan-2'),
      borrowerAgentId: borrower,
      amount: 100,
      issuedAt: 4 * DAY,
      policy,
      riskPolicy: risk,
    });
    expect(reborrow).toMatchObject({ status: 'rejected' });
    expect(reborrow.status === 'rejected' && reborrow.reason).toMatch(/defaulted debt outstanding/);

    // Fresh income deposited is held against the debt and swept at the next cadence.
    town.pay(shop, borrower, 1000);
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: borrower,
        amount: 1000,
        madeAt: 4 * DAY + 10,
        riskPolicy: risk,
      }),
    );
    expect(withdrawableDepositBalance(town.bank, borrower)).toBe(0);
    expect(
      decideWithdrawV2({
        bank: town.bank,
        agentId: borrower,
        amount: 1,
        withdrawnAt: 4 * DAY + 20,
        riskPolicy: risk,
      }),
    ).toMatchObject({ status: 'rejected' });
    const debtBefore = unresolvedDefaultedDebt(town.mustBank(), borrower);
    const day5 = town.cadenceV2(5 * DAY);
    expect(day5).toContainEqual(
      expect.objectContaining({ type: 'DefaultedDebtSetOff', amount: 1000, setOffAt: 5 * DAY }),
    );
    // Held deposit earned no interest (wallet unchanged by the interest step).
    expect(day5).toContainEqual(
      expect.objectContaining({
        type: 'TimeWeightedDepositInterestPaid',
        settlements: [expect.objectContaining({ agentId: borrower, amount: 0 })],
      }),
    );
    expect(town.mustBank().deposits[borrower]).toBeUndefined();
    expect(unresolvedDefaultedDebt(town.mustBank(), borrower)).toBeCloseTo(debtBefore - 1000, 9);
    // Defaulted debt does not grow or sweep the wallet on later cadences.
    const walletBefore = town.wallet(borrower);
    town.cadenceV2(6 * DAY);
    expect(town.wallet(borrower)).toBe(walletBefore);
    expect(unresolvedDefaultedDebt(town.mustBank(), borrower)).toBeCloseTo(debtBefore - 1000, 9);

    // Recovery path: paying the debt in cash lifts the block.
    const remaining = unresolvedDefaultedDebt(town.mustBank(), borrower);
    town.pay(shop, borrower, remaining);
    town.accept(
      decideRecoverDefaultedLoan({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        amount: remaining + 50,
        recoveredAt: 6 * DAY + 1,
        riskPolicy: risk,
      }),
    );
    expect(town.wallet(borrower)).toBeCloseTo(0, 9);
    expect(unresolvedDefaultedDebt(town.mustBank(), borrower)).toBe(0);
    expect(loanOf(town, 'loan-1').status).toBe('defaulted');
    expect(resolveCreditLimitV2({ bank: town.mustBank(), borrowerAgentId: borrower, policy })).toBe(
      2500,
    );
    town.accept(
      decideIssueLoanV2({
        bank: town.bank,
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrower,
        amount: 2500,
        issuedAt: 6 * DAY + 2,
        policy,
        riskPolicy: risk,
      }),
    );
  });

  test('write-off is the bank-side resolution: book loss, no cash, block lifted, history kept', () => {
    const town = v2Town({ [borrower]: 0, [shop]: 0 });
    town.accept(
      decideIssueLoanV2({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrower,
        amount: 1000,
        issuedAt: 0,
        policy,
        riskPolicy: risk,
      }),
    );
    town.pay(borrower, shop, 1000);
    for (let day = 1; day <= 4; day += 1) town.cadenceV2(day * DAY);
    const cashBefore = town.mustBank().balance;
    town.accept(
      decideWriteOffDefaultedLoan({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        writtenOffAt: 4 * DAY + 1,
        riskPolicy: risk,
      }),
    );
    expect(town.mustBank().balance).toBe(cashBefore);
    expect(loanOf(town, 'loan-1').status).toBe('written-off');
    expect(unresolvedDefaultedDebt(town.mustBank(), borrower)).toBe(0);
    expect(town.mustBank().creditHistoryByAgent[borrower]?.defaultedCount).toBe(1);
    expect(
      decideWriteOffDefaultedLoan({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        writtenOffAt: 4 * DAY + 2,
        riskPolicy: risk,
      }),
    ).toMatchObject({ status: 'rejected' });
    expect(
      decideIssueLoanV2({
        bank: town.bank,
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrower,
        amount: 2500,
        issuedAt: 4 * DAY + 3,
        policy,
        riskPolicy: risk,
      }),
    ).toMatchObject({ status: 'accepted' });
  });

  test('an overdue active loan holds the deposit up to the outstanding debt', () => {
    const town = v2Town({ [borrower]: 0, [shop]: 0 });
    town.accept(
      decideIssueLoanV2({
        bank: town.bank,
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrower,
        amount: 3000,
        issuedAt: 0,
        policy,
        riskPolicy: risk,
      }),
    );
    town.pay(borrower, shop, 3000);
    town.cadenceV2(DAY);
    expect(loanOf(town, 'loan-1').missedPayments).toBe(1);
    const debt = delinquentDebt(town.mustBank(), borrower);
    expect(debt).toBeCloseTo(3030, 9);
    town.pay(shop, borrower, 3000);
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: borrower,
        amount: 3000,
        madeAt: DAY + 1,
        riskPolicy: risk,
      }),
    );
    expect(withdrawableDepositBalance(town.bank, borrower)).toBe(0);
    expect(
      decideWithdrawV2({
        bank: town.bank,
        agentId: borrower,
        amount: 1,
        withdrawnAt: DAY + 2,
        riskPolicy: risk,
      }),
    ).toMatchObject({ status: 'rejected' });
    // Paying the next installment (from the deposit) cures the delinquency.
    town.cadenceV2(2 * DAY);
    expect(loanOf(town, 'loan-1').missedPayments).toBe(0);
    expect(delinquentDebt(town.mustBank(), borrower)).toBe(0);
    const free = withdrawableDepositBalance(town.bank, borrower);
    expect(free).toBe(town.mustBank().deposits[borrower]);
    town.accept(
      decideWithdrawV2({
        bank: town.bank,
        agentId: borrower,
        amount: free,
        withdrawnAt: 2 * DAY + 1,
        riskPolicy: risk,
      }),
    );
  });

  test('recovered defaults and write-offs no longer count against the loan cap', () => {
    const twoLoans: CreditPolicy = {
      ...policy,
      maxLoansPerAgent: 2,
      creditLimitDefaultPenaltyRatio: 1,
    };
    const issue = (loans: Record<string, LoanState>) =>
      decideIssueLoanV2({
        bank: normalizeBankState({
          ...createBankState({ reserves: 10_000 }),
          depositAccrual: {},
          loans,
        }),
        loanId: asLoanId('d'),
        borrowerAgentId: borrower,
        amount: 10,
        issuedAt: 0,
        policy: twoLoans,
        riskPolicy: risk,
      });
    const active = loanFixture({ loanId: 'a' });
    const recovered = loanFixture({ loanId: 'b', status: 'defaulted', principal: 0 });
    const writtenOff = loanFixture({ loanId: 'c', status: 'written-off' });
    expect(issue({ a: active, b: recovered, c: writtenOff })).toMatchObject({
      status: 'accepted',
    });
    expect(issue({ a: active, b: { ...recovered, principal: 5 } })).toMatchObject({
      status: 'rejected',
    });
    expect(issue({ a: active, e: loanFixture({ loanId: 'e' }) })).toMatchObject({
      status: 'rejected',
    });
    const bank = normalizeBankState({
      ...createBankState({ reserves: 0 }),
      loans: { a: active, b: { ...recovered, principal: 5 }, c: writtenOff },
    });
    expect(outstandingDebt(bank, borrower)).toBe(105);
    expect(delinquentDebt(bank, borrower)).toBe(5);
  });

  test('multiple loans share one cash read and one deposit per cadence', () => {
    const town = new Town(
      normalizeBankState({
        ...createBankState({ reserves: 8000 }),
        balance: 8100,
        deposits: { borrower: 100 },
        depositAccrual: {
          borrower: { periodStartedAt: 0, lastChangedAt: 0, weightedBalanceMs: 0 },
        },
        loans: {
          a: loanFixture({ loanId: 'a', principal: 1000, termDays: 1 }),
          b: loanFixture({ loanId: 'b', principal: 1000, termDays: 1 }),
        },
      }),
      { [borrower]: 100 },
    );
    const events = town.cadenceV2(DAY);
    const collected = events.filter((event) => event.type === 'LoanInstallmentCollected');
    expect(collected.map((event) => [event.cashPaid, event.depositSetOff])).toEqual([
      [100, 100],
      [0, 0],
    ]);
    expect(town.wallet(borrower)).toBe(0);
  });
});

describe('E-07: deposit interest on time-weighted balance', () => {
  test('v1 pays a full day of interest on a 1 ms snapshot', () => {
    const town = new Town(createBankState({ reserves: 1000 }), rich);
    town.accept(decideDeposit({ bank: town.bank, agentId: saver, amount: 100_000 }));
    town.cadenceV1(DAY);
    town.accept(decideWithdraw({ bank: town.bank, agentId: saver, amount: 100_000 }));
    expect(town.wallet(saver)).toBeCloseTo(100_100, 9);
  });

  test('credit-v2: deposit 1 ms before the boundary and withdraw 1 ms after earns ~0', () => {
    const town = v2Town(rich, 1000);
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: saver,
        amount: 100_000,
        madeAt: DAY - 1,
        riskPolicy: risk,
      }),
    );
    const first = town.cadenceV2(DAY);
    town.accept(
      decideWithdrawV2({
        bank: town.bank,
        agentId: saver,
        amount: 100_000,
        withdrawnAt: DAY + 1,
        riskPolicy: risk,
      }),
    );
    const second = town.cadenceV2(2 * DAY);
    const oneMs = (100_000 * 0.001 * 1) / DAY;
    for (const events of [first, second]) {
      expect(events).toEqual([
        expect.objectContaining({
          type: 'TimeWeightedDepositInterestPaid',
          settlements: [expect.objectContaining({ agentId: saver, weightedBalanceMs: 100_000 })],
        }),
      ]);
      const paid =
        events[0]?.type === 'TimeWeightedDepositInterestPaid'
          ? events[0].settlements[0]?.amount
          : NaN;
      // money-cents-v1: interest the bank pays rounds down to the cent; a millisecond earns none.
      expect(paid).toBe(Math.floor(oneMs));
    }
    expect(town.wallet(saver)).toBe(100_000);
    // The closed, empty period is dropped.
    expect(town.mustBank().depositAccrual).toEqual({});
  });

  test('a full day earns the full rate, and partial balances earn pro rata', () => {
    const town = v2Town(rich, 1000);
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: saver,
        amount: 100_000,
        madeAt: 0,
        riskPolicy: risk,
      }),
    );
    town.cadenceV2(DAY);
    expect(town.wallet(saver)).toBeCloseTo(100, 9);
    town.accept(
      decideWithdrawV2({
        bank: town.bank,
        agentId: saver,
        amount: 50_000,
        withdrawnAt: DAY + DAY / 2,
        riskPolicy: risk,
      }),
    );
    town.cadenceV2(2 * DAY);
    expect(town.wallet(saver)).toBeCloseTo(100 + 50_000 + 75, 9);
    expect(town.mustBank().depositAccrual?.[saver]).toEqual({
      periodStartedAt: 2 * DAY,
      lastChangedAt: 2 * DAY,
      weightedBalanceMs: 0,
    });
  });

  test('a skipped cadence keeps the period open and pays it at the next one', () => {
    const town = v2Town(rich, 1000);
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: saver,
        amount: 100_000,
        madeAt: 0,
        riskPolicy: risk,
      }),
    );
    expect(town.cadenceV2(DAY, () => false)).toEqual([]);
    town.cadenceV2(2 * DAY);
    expect(town.wallet(saver)).toBeCloseTo(200, 9);
  });

  test('starting the ledger opens a period for existing depositors at the start time', () => {
    const v1Bank = applyCreditDomainEvent(createBankState({ reserves: 1000 }), {
      type: 'DepositMade',
      agentId: saver,
      amount: 10_000,
    });
    const start = decideStartTimeWeightedDepositAccrual({
      bank: v1Bank,
      startedAt: 5 * DAY,
      riskPolicy: risk,
    });
    if (start.status !== 'accepted') throw new Error('start rejected');
    const bank = start.events.reduce(applyCreditV2DomainEvent, v1Bank);
    expect(bank.depositAccrual).toEqual({
      saver: { periodStartedAt: 5 * DAY, lastChangedAt: 5 * DAY, weightedBalanceMs: 0 },
    });
    expect(
      decideStartTimeWeightedDepositAccrual({ bank, startedAt: 6 * DAY, riskPolicy: risk }),
    ).toMatchObject({ status: 'rejected' });
  });

  test('a bank short of cash pays what it has in agentId order and closes every period', () => {
    const town = v2Town({ a: 100_000, b: 100_000 }, 0);
    for (const id of ['a', 'b']) {
      town.accept(
        decideDepositV2({
          bank: town.bank,
          agentId: asAgentId(id),
          amount: 100_000,
          madeAt: 0,
          riskPolicy: risk,
        }),
      );
    }
    // Lend almost all bank cash away (reserve requirement waived for the fixture).
    town.bank = normalizeBankState({ ...town.mustBank(), balance: 150 });
    town.wallets.set(shop, 199_850);
    const events = town.cadenceV2(DAY);
    expect(events).toEqual([
      expect.objectContaining({
        settlements: [
          expect.objectContaining({ agentId: 'a', amount: 100 }),
          expect.objectContaining({ agentId: 'b', amount: 50 }),
        ],
      }),
    ]);
    expect(town.mustBank().balance).toBe(0);
  });
});

describe('credit-v2 guards and replay checks', () => {
  test('v1 banks are byte-identical: no depositAccrual key appears', () => {
    const bank = normalizeBankState(createBankState({ reserves: 10 }));
    expect(Object.keys(bank)).toEqual(['balance', 'deposits', 'loans', 'creditHistoryByAgent']);
    const after = applyCreditV2DomainEvent(bank, {
      type: 'DepositMade',
      agentId: saver,
      amount: 5,
    });
    expect('depositAccrual' in after).toBe(false);
  });

  test('untimed v1 deposit facts fail closed on a time-weighted bank', () => {
    const town = v2Town(rich, 1000);
    for (const event of [
      { type: 'DepositMade', agentId: saver, amount: 1 },
      { type: 'WithdrawalMade', agentId: saver, amount: 1 },
      { type: 'DepositInterestPaid', paidAt: DAY, payments: [] },
    ] as const) {
      expect(() => applyCreditDomainEvent(town.bank, event)).toThrow(/untimed/);
    }
  });

  test('v1 deposit forfeiture drops the open interest period with the deposit', () => {
    const town = v2Town(rich, 1000);
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: saver,
        amount: 100,
        madeAt: 0,
        riskPolicy: risk,
      }),
    );
    const bank = applyCreditV2DomainEvent(town.bank, {
      type: 'DepositForfeited',
      agentId: saver,
      forfeitedAmount: 100,
      forfeitedAt: 10,
    });
    expect(bank.depositAccrual).toEqual({});
  });

  test('the first timed deposit bootstraps a time-weighted bank', () => {
    const decision = decideDepositV2({
      bank: undefined,
      agentId: saver,
      amount: 50,
      madeAt: 7,
      riskPolicy: risk,
    });
    if (decision.status !== 'accepted') throw new Error('rejected');
    const bank = decision.events.reduce(
      applyCreditV2DomainEvent,
      undefined as BankState | undefined,
    );
    expect(bank).toMatchObject({
      balance: 50,
      deposits: { saver: 50 },
      depositAccrual: { saver: { periodStartedAt: 7, lastChangedAt: 7, weightedBalanceMs: 0 } },
    });
  });

  test('v2 decisions and cadence refuse a bank without the time-weighted ledger', () => {
    const bank = createBankState({ reserves: 100 });
    expect(
      decideDepositV2({ bank, agentId: saver, amount: 1, madeAt: 0, riskPolicy: risk }),
    ).toMatchObject({ status: 'rejected' });
    expect(
      decideWithdrawV2({ bank, agentId: saver, amount: 1, withdrawnAt: 0, riskPolicy: risk }),
    ).toMatchObject({ status: 'rejected' });
    expect(() =>
      evaluateDailyCreditAccrualV2({
        bank,
        now: DAY,
        policy,
        riskPolicy: risk,
        borrowerBalance: () => 0,
      }),
    ).toThrow(/time-weighted/);
    expect(() =>
      applyCreditV2DomainEvent(bank, {
        type: 'TimedWithdrawalMade',
        agentId: saver,
        amount: 1,
        withdrawnAt: 0,
      }),
    ).toThrow(/time-weighted/);
  });

  test('replay rejects payloads that do not match the ledger', () => {
    const town = v2Town(rich, 1000);
    town.accept(
      decideDepositV2({
        bank: town.bank,
        agentId: saver,
        amount: 1000,
        madeAt: 0,
        riskPolicy: risk,
      }),
    );
    const bank = town.mustBank();
    const settlement = {
      agentId: saver,
      weightedBalanceMs: 1000 * DAY,
      interestBearingBalanceMs: 1000 * DAY,
      amount: 1,
    };
    const paid = (settlements: readonly (typeof settlement)[]) =>
      applyCreditV2DomainEvent(bank, {
        type: 'TimeWeightedDepositInterestPaid',
        paidAt: DAY,
        policyVersion: 'credit-v2',
        settlements,
      });
    expect(() => paid([settlement])).not.toThrow();
    expect(() => paid([{ ...settlement, weightedBalanceMs: 2000 * DAY }])).toThrow(/weighting/);
    expect(() => paid([settlement, settlement])).toThrow(/duplicate/);
    expect(() => paid([{ ...settlement, agentId: shop }])).toThrow(/no open/);
    expect(() => paid([{ ...settlement, interestBearingBalanceMs: 3000 * DAY }])).toThrow(/within/);
    expect(() => paid([{ ...settlement, amount: 5000 }])).toThrow(/exceeds bank cash/);
    expect(() =>
      applyCreditV2DomainEvent(bank, {
        type: 'TimedDepositMade',
        agentId: saver,
        amount: 1,
        madeAt: -1,
      }),
    ).toThrow();
    expect(() =>
      applyCreditV2DomainEvent(
        applyCreditV2DomainEvent(bank, {
          type: 'TimedDepositMade',
          agentId: saver,
          amount: 1,
          madeAt: 10,
        }),
        { type: 'TimedDepositMade', agentId: saver, amount: 1, madeAt: 5 },
      ),
    ).toThrow(/backwards/);
    expect(() =>
      applyCreditV2DomainEvent(bank, {
        type: 'TimedWithdrawalMade',
        agentId: saver,
        amount: 2000,
        withdrawnAt: 1,
      }),
    ).toThrow();
  });

  test('installment and set-off facts are checked against the loan book', () => {
    const bank = normalizeBankState({
      ...createBankState({ reserves: 1000 }),
      deposits: { borrower: 50 },
      depositAccrual: { borrower: { periodStartedAt: 0, lastChangedAt: 0, weightedBalanceMs: 0 } },
      loans: {
        a: loanFixture({ loanId: 'a', principal: 100 }),
        d: loanFixture({ loanId: 'd', principal: 100, status: 'defaulted' }),
      },
    });
    const installment = {
      type: 'LoanInstallmentCollected',
      loanId: asLoanId('a'),
      borrowerAgentId: borrower,
      settledAt: DAY,
      interestAccrued: 1,
      cashPaid: 10,
      depositSetOff: 10,
      interestPaid: 1,
      principalPaid: 19,
      missedPayments: 0,
      status: 'active',
      policyVersion: 'credit-v2',
    } as const;
    expect(applyCreditV2DomainEvent(bank, installment).deposits['borrower']).toBe(40);
    expect(() => applyCreditV2DomainEvent(bank, { ...installment, principalPaid: 5 })).toThrow(
      /equal/,
    );
    expect(() => applyCreditV2DomainEvent(bank, { ...installment, status: 'repaid' })).toThrow(
      /outstanding/,
    );
    expect(() =>
      applyCreditV2DomainEvent(bank, { ...installment, depositSetOff: 60, principalPaid: 69 }),
    ).toThrow(/exceeds deposit/);
    expect(() => applyCreditV2DomainEvent(bank, { ...installment, loanId: asLoanId('d') })).toThrow(
      /defaulted loan/,
    );
    expect(() => applyCreditV2DomainEvent(bank, { ...installment, borrowerAgentId: shop })).toThrow(
      /borrower/,
    );
    expect(() =>
      applyCreditV2DomainEvent(bank, { ...installment, cashPaid: 200, principalPaid: 209 }),
    ).toThrow(/overpays/);
    expect(() => applyCreditV2DomainEvent(bank, { ...installment, missedPayments: 0.5 })).toThrow(
      /integer/,
    );
    expect(() =>
      applyCreditV2DomainEvent(bank, {
        type: 'DefaultedDebtSetOff',
        loanId: asLoanId('d'),
        borrowerAgentId: borrower,
        setOffAt: DAY,
        amount: 50,
        interestApplied: 0,
        principalApplied: 40,
      }),
    ).toThrow(/equal/);
    expect(() =>
      applyCreditV2DomainEvent(bank, {
        type: 'DefaultedLoanWrittenOff',
        loanId: asLoanId('d'),
        borrowerAgentId: borrower,
        writtenOffAt: DAY,
        outstandingPrincipal: 1,
        outstandingInterest: 0,
      }),
    ).toThrow(/does not match/);
    expect(
      decideRecoverDefaultedLoan({
        bank,
        loanId: asLoanId('a'),
        amount: 1,
        recoveredAt: 0,
        riskPolicy: risk,
      }),
    ).toMatchObject({ status: 'rejected' });
    expect(
      decideRecoverDefaultedLoan({
        bank,
        loanId: asLoanId('d'),
        amount: 0,
        recoveredAt: 0,
        riskPolicy: risk,
      }),
    ).toMatchObject({ status: 'rejected' });
  });

  test('the risk policy constant is exact', () => {
    expect(() => assertCreditV2RiskPolicy(risk)).not.toThrow();
    const drifted = { ...risk, setOff: 'none' } as unknown as CreditV2RiskPolicy;
    expect(() => assertCreditV2RiskPolicy(drifted)).toThrow(/unsupported/);
  });
});

function loanFixture(
  overrides: Omit<Partial<LoanState>, 'loanId'> & { readonly loanId: string },
): LoanState {
  return {
    borrowerAgentId: borrower,
    principal: 100,
    dailyInterestRate: 0.01,
    termDays: 30,
    issuedAt: 0,
    accruedInterest: 0,
    lastAccrualAt: 0,
    missedPayments: 0,
    status: 'active',
    ...overrides,
    loanId: asLoanId(overrides.loanId),
  };
}

describe('leaving the town with a time-weighted position', () => {
  const started = (): BankState => {
    let bank = normalizeBankState({ ...createBankState({ reserves: 10_000 }), depositAccrual: {} });
    bank = applyCreditV2DomainEvent(bank, {
      type: 'TimedDepositMade',
      agentId: shop,
      amount: 50,
      madeAt: 0,
    });
    // The shop empties its deposit: a zero-balance interest period stays open until a cadence.
    bank = applyCreditV2DomainEvent(bank, {
      type: 'TimedWithdrawalMade',
      agentId: shop,
      amount: 50,
      withdrawnAt: 1_000,
    });
    return bank;
  };
  const withDefault = (bank: BankState): BankState =>
    normalizeBankState({
      ...bank,
      loans: {
        d1: {
          loanId: asLoanId('d1'),
          borrowerAgentId: shop,
          principal: 300,
          dailyInterestRate: 0.01,
          termDays: 30,
          issuedAt: 0,
          accruedInterest: 10,
          lastAccrualAt: 0,
          missedPayments: 3,
          status: 'defaulted',
        },
      },
    });

  test('a leftover zero-balance period is closed, with nothing paid, and cannot linger', () => {
    const bank = started();
    expect(bank.depositAccrual![shop]).toBeDefined();
    const decision = decideLiquidateDeceasedCustomerV2({ bank, agentId: shop, settledAt: 5_000 });
    expect(decision.status).toBe('accepted');
    if (decision.status !== 'accepted') return;
    expect(decision.events.map((e) => e.type)).toEqual(['TimeWeightedDepositInterestPaid']);
    const settled = decision.events.reduce(applyCreditV2DomainEvent, bank);
    expect(settled.depositAccrual).toEqual({});
    expect(settled.balance).toBe(bank.balance);
    // An agent with a deposit keeps the v1 shape: forfeiture drops its period along with it.
    const funded = applyCreditV2DomainEvent(bank, {
      type: 'TimedDepositMade',
      agentId: saver,
      amount: 80,
      madeAt: 2_000,
    });
    const forfeit = decideLiquidateDeceasedCustomerV2({
      bank: funded,
      agentId: saver,
      settledAt: 5_000,
    });
    expect(forfeit.status === 'accepted' && forfeit.events.map((e) => e.type)).toEqual([
      'DepositForfeited',
    ]);
  });

  test('defaulted debt still on the book is written off too, so nothing stays blocked behind the dead', () => {
    const bank = withDefault(started());
    expect(unresolvedDefaultedDebt(bank, shop)).toBe(310);
    const decision = decideLiquidateDeceasedCustomerV2({ bank, agentId: shop, settledAt: 5_000 });
    if (decision.status !== 'accepted') throw Error(decision.reason);
    expect(decision.events.map((e) => e.type)).toEqual([
      'DefaultedLoanWrittenOff',
      'TimeWeightedDepositInterestPaid',
    ]);
    const settled = decision.events.reduce(applyCreditV2DomainEvent, bank);
    expect(settled.loans.d1).toMatchObject({ status: 'written-off' });
    expect(unresolvedDefaultedDebt(settled, shop)).toBe(0);
    expect(settled.depositAccrual).toEqual({});
  });

  test('a v1 bank is liquidated exactly as before', () => {
    const v1 = createBankState({ reserves: 100 });
    const decision = decideLiquidateDeceasedCustomerV2({ bank: v1, agentId: shop, settledAt: 1 });
    expect(decision).toEqual({ status: 'accepted', events: [] });
  });
});
