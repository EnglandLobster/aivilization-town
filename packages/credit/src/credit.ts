import {
  asAgentId,
  ceilCents,
  floorCents,
  roundCents,
  type AgentId,
  type LoanId,
} from '@aivilization/sim-core';
import {
  applyCreditDomainEvent,
  decideIssueLoan,
  decideLiquidateDeceasedCustomer,
  splitLoanPayment,
  type CreditDecision,
  type CreditDomainEvent,
} from './aggregate';
import type { DailyCreditAccrualInput } from './lifecycle';
import {
  assertValidBankState,
  CREDIT_AMOUNT_EPSILON,
  createBankState,
  normalizeBankState,
  type BankState,
  type DepositAccrualState,
  type LoanState,
} from './model';
import { resolveCreditLimit, validateCreditPolicy, type CreditPolicy } from './policy';

/**
 * credit-v2: town-bank risk control and time-weighted deposit interest.
 *
 * Mechanism, not calibration: rates, limits and the grace window still come
 * from the town definition's `CreditPolicy`; this constant names how the bank
 * treats a delinquent customer and how deposit interest accrues. v1 functions
 * and v1 events keep their exact meaning; a town opts into these semantics by
 * calling the `*V2` decisions with this policy and folding its events with
 * `applyCreditV2DomainEvent`.
 *
 * - newLoans: a borrower with defaulted debt still outstanding gets no new
 *   loan (effective credit limit 0) until the debt is recovered or the bank
 *   writes it off.
 * - loanCount: `maxLoansPerAgent` counts active loans plus defaulted loans
 *   with debt outstanding.
 * - setOff: an installment the borrower's cash does not cover is collected
 *   from the borrower's deposit at this bank (a book transfer: the deposit
 *   liability and the loan asset fall by the same amount, no cash moves);
 *   defaulted debt is set off against the deposit at every later cadence. The
 *   borrower's cash is collected only for scheduled installments of active
 *   loans — defaulted debt never sweeps a wallet.
 * - withdrawalHold: while a loan is delinquent (an active loan with a missed
 *   payment, or a defaulted loan with debt outstanding), the borrower may
 *   withdraw only the deposit above that debt.
 * - depositInterest: interest accrues on Σ balance × Δt (not on the balance at
 *   the settlement instant), less the delinquent debt held against the deposit
 *   over the elapsed period; encumbered deposit earns nothing.
 */
export const CREDIT_V2_RISK_POLICY = {
  version: 'credit-v2',
  newLoans: 'blocked-while-defaulted-debt-outstanding',
  loanCount: 'active-plus-defaulted-with-debt-outstanding',
  setOff: 'wallet-then-same-bank-deposit',
  withdrawalHold: 'deposit-above-delinquent-debt',
  depositInterest: 'time-weighted-balance-less-delinquent-debt',
  cashRead: 'one-actual-source-read-per-customer-per-cadence',
} as const;

export type CreditV2RiskPolicy = typeof CREDIT_V2_RISK_POLICY;

export function assertCreditV2RiskPolicy(policy: CreditV2RiskPolicy): void {
  const expected = Object.entries(CREDIT_V2_RISK_POLICY);
  if (
    Object.keys(policy).length !== expected.length ||
    expected.some(([key, value]) => policy[key as keyof CreditV2RiskPolicy] !== value)
  ) {
    throw new Error('unsupported-credit-v2-risk-policy');
  }
}

/**
 * Events added by credit-v2. Every v1 event stays valid on a v2 bank except the
 * untimed deposit facts (`DepositMade`, `WithdrawalMade`, `DepositInterestPaid`),
 * which the shared applier refuses once the bank is time-weighted.
 */
export type CreditV2OnlyDomainEvent =
  | {
      /** Opens the time-weighted ledger: every current depositor starts a period now. */
      readonly type: 'TimeWeightedDepositAccrualStarted';
      readonly startedAt: number;
      readonly policyVersion: CreditV2RiskPolicy['version'];
    }
  | {
      readonly type: 'TimedDepositMade';
      readonly agentId: AgentId;
      readonly amount: number;
      readonly madeAt: number;
    }
  | {
      readonly type: 'TimedWithdrawalMade';
      readonly agentId: AgentId;
      readonly amount: number;
      readonly withdrawnAt: number;
    }
  | {
      /**
       * One installment of an active loan: the day's interest plus what was
       * collected, first from the borrower's cash (`cashPaid`, a transfer into
       * the bank cash account) and then by setting off the borrower's deposit
       * (`depositSetOff`, a book entry). `status` is the loan's resulting status.
       */
      readonly type: 'LoanInstallmentCollected';
      readonly loanId: LoanId;
      readonly borrowerAgentId: AgentId;
      readonly settledAt: number;
      readonly interestAccrued: number;
      readonly cashPaid: number;
      readonly depositSetOff: number;
      readonly interestPaid: number;
      readonly principalPaid: number;
      readonly missedPayments: number;
      readonly status: 'active' | 'repaid' | 'defaulted';
      readonly policyVersion: CreditV2RiskPolicy['version'];
    }
  | {
      /** Defaulted debt reduced by setting off the borrower's deposit (no cash moves). */
      readonly type: 'DefaultedDebtSetOff';
      readonly loanId: LoanId;
      readonly borrowerAgentId: AgentId;
      readonly setOffAt: number;
      readonly amount: number;
      readonly interestApplied: number;
      readonly principalApplied: number;
    }
  | {
      /** Cash repayment of defaulted debt (borrower cash → bank cash). */
      readonly type: 'DefaultedLoanRecovered';
      readonly loanId: LoanId;
      readonly borrowerAgentId: AgentId;
      readonly recoveredAt: number;
      readonly paidAmount: number;
      readonly interestPaid: number;
      readonly principalPaid: number;
    }
  | {
      /**
       * The bank writes defaulted debt off its book (no cash moves). This lifts
       * the new-loan block; the borrower's default history is kept.
       */
      readonly type: 'DefaultedLoanWrittenOff';
      readonly loanId: LoanId;
      readonly borrowerAgentId: AgentId;
      readonly writtenOffAt: number;
      readonly outstandingPrincipal: number;
      readonly outstandingInterest: number;
    }
  | {
      /**
       * Time-weighted deposit interest for every depositor settling this
       * cadence, zero amounts included (each listed period is closed and a new
       * one opens at `paidAt`). Positive amounts move bank cash → depositor cash.
       */
      readonly type: 'TimeWeightedDepositInterestPaid';
      readonly paidAt: number;
      readonly policyVersion: CreditV2RiskPolicy['version'];
      readonly settlements: readonly {
        readonly agentId: AgentId;
        readonly weightedBalanceMs: number;
        readonly interestBearingBalanceMs: number;
        readonly amount: number;
      }[];
    };

export type CreditV2DomainEvent = CreditDomainEvent | CreditV2OnlyDomainEvent;

export type CreditV2Decision =
  | { readonly status: 'accepted'; readonly events: readonly CreditV2DomainEvent[] }
  | { readonly status: 'rejected'; readonly reason: string };

// ---------------------------------------------------------------------------
// Read helpers (pure; usable by world, governance and welfare adapters)
// ---------------------------------------------------------------------------

export function outstandingLoanDebt(loan: LoanState): number {
  return loan.principal + loan.accruedInterest;
}

/** Defaulted with debt still on the book (not recovered, not written off). */
export function isUnresolvedDefault(loan: LoanState): boolean {
  return loan.status === 'defaulted' && outstandingLoanDebt(loan) > CREDIT_AMOUNT_EPSILON;
}

/** An active loan with a missed payment, or an unresolved default. */
export function isLoanDelinquent(loan: LoanState): boolean {
  return (loan.status === 'active' && loan.missedPayments > 0) || isUnresolvedDefault(loan);
}

function loansOf(bank: BankState, agentId: AgentId): readonly LoanState[] {
  return Object.values(bank.loans)
    .filter((loan) => loan.borrowerAgentId === agentId)
    .sort((left, right) => left.loanId.localeCompare(right.loanId));
}

function sumDebt(bank: BankState, agentId: AgentId, include: (loan: LoanState) => boolean) {
  return loansOf(bank, agentId)
    .filter(include)
    .reduce((total, loan) => total + outstandingLoanDebt(loan), 0);
}

/** Defaulted debt still outstanding; positive means credit-v2 blocks new loans. */
export function unresolvedDefaultedDebt(bank: BankState, agentId: AgentId): number {
  return sumDebt(bank, agentId, isUnresolvedDefault);
}

/** Debt the bank holds the borrower's deposit against (delinquent loans only). */
export function delinquentDebt(bank: BankState, agentId: AgentId): number {
  return sumDebt(bank, agentId, isLoanDelinquent);
}

/** All debt owed to the bank: active loans plus unresolved defaults. */
export function outstandingDebt(bank: BankState, agentId: AgentId): number {
  return sumDebt(bank, agentId, (loan) => loan.status === 'active' || isUnresolvedDefault(loan));
}

export function getAgentDepositBalance(bank: BankState | undefined, agentId: AgentId): number {
  return bank?.deposits[agentId] ?? 0;
}

/** The part of the deposit credit-v2 lets the depositor withdraw. */
export function withdrawableDepositBalance(bank: BankState | undefined, agentId: AgentId): number {
  if (bank === undefined) return 0;
  return Math.max(0, getAgentDepositBalance(bank, agentId) - delinquentDebt(bank, agentId));
}

/** Loans counted against `maxLoansPerAgent` under credit-v2. */
export function countedLoansByBorrower(bank: BankState, agentId: AgentId): readonly LoanState[] {
  return loansOf(bank, agentId).filter(
    (loan) => loan.status === 'active' || isUnresolvedDefault(loan),
  );
}

/** credit-v2 credit limit: 0 while defaulted debt is outstanding, otherwise the v1 schedule. */
export function resolveCreditLimitV2(input: {
  readonly bank: BankState;
  readonly borrowerAgentId: AgentId;
  readonly policy: CreditPolicy;
}): number {
  if (unresolvedDefaultedDebt(input.bank, input.borrowerAgentId) > 0) return 0;
  return resolveCreditLimit({
    history: input.bank.creditHistoryByAgent[input.borrowerAgentId],
    policy: input.policy,
  });
}

export function isTimeWeightedBank(bank: BankState | undefined): boolean {
  return bank?.depositAccrual !== undefined;
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export function decideStartTimeWeightedDepositAccrual(input: {
  readonly bank: BankState | undefined;
  readonly startedAt: number;
  readonly riskPolicy: CreditV2RiskPolicy;
}): CreditV2Decision {
  assertCreditV2RiskPolicy(input.riskPolicy);
  if (input.bank === undefined) return rejected('bank is not initialized');
  if (input.bank.depositAccrual !== undefined) {
    return rejected('time-weighted deposit accrual already started');
  }
  if (!isTime(input.startedAt)) return rejected('startedAt must be non-negative finite');
  return accepted({
    type: 'TimeWeightedDepositAccrualStarted',
    startedAt: input.startedAt,
    policyVersion: input.riskPolicy.version,
  });
}

export function decideDepositV2(input: {
  readonly bank: BankState | undefined;
  readonly agentId: AgentId;
  readonly amount: number;
  readonly madeAt: number;
  readonly riskPolicy: CreditV2RiskPolicy;
}): CreditV2Decision {
  assertCreditV2RiskPolicy(input.riskPolicy);
  if (input.bank !== undefined && input.bank.depositAccrual === undefined) {
    return rejected('credit-v2 deposits require time-weighted deposit accrual');
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return rejected('deposit amount must be positive finite');
  }
  if (!isTime(input.madeAt)) return rejected('deposit madeAt must be non-negative finite');
  return accepted({
    type: 'TimedDepositMade',
    agentId: input.agentId,
    amount: input.amount,
    madeAt: input.madeAt,
  });
}

/** Withdrawal limited to the deposit above delinquent debt (credit-v2 hold). */
export function decideWithdrawV2(input: {
  readonly bank: BankState | undefined;
  readonly agentId: AgentId;
  readonly amount: number;
  readonly withdrawnAt: number;
  readonly riskPolicy: CreditV2RiskPolicy;
}): CreditV2Decision {
  assertCreditV2RiskPolicy(input.riskPolicy);
  const bank = requireTimeWeightedBank(input.bank);
  if (typeof bank === 'string') return rejected(bank);
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return rejected('withdrawal amount must be positive finite');
  }
  if (!isTime(input.withdrawnAt)) return rejected('withdrawnAt must be non-negative finite');
  const deposit = getAgentDepositBalance(bank, input.agentId);
  if (input.amount > deposit) {
    return rejected(
      `withdrawal exceeds deposit balance: requested ${input.amount}, available ${deposit}`,
    );
  }
  const withdrawable = withdrawableDepositBalance(bank, input.agentId);
  if (input.amount > withdrawable) {
    return rejected(
      `withdrawal exceeds the deposit above delinquent debt: requested ${input.amount}, withdrawable ${withdrawable}`,
    );
  }
  if (input.amount > bank.balance) return rejected('bank has insufficient liquidity');
  return accepted({
    type: 'TimedWithdrawalMade',
    agentId: input.agentId,
    amount: input.amount,
    withdrawnAt: input.withdrawnAt,
  });
}

/**
 * v1 issuance rules (limit, concurrency cap, reserve requirement) plus the
 * credit-v2 default block and the defaulted-loan count. Emits the v1
 * `LoanIssued` fact, so issuance replays identically under either applier.
 */
export function decideIssueLoanV2(input: {
  readonly bank: BankState | undefined;
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly amount: number;
  readonly issuedAt: number;
  readonly policy: CreditPolicy;
  readonly riskPolicy: CreditV2RiskPolicy;
}): CreditV2Decision {
  assertCreditV2RiskPolicy(input.riskPolicy);
  validateCreditPolicy(input.policy);
  if (input.bank !== undefined) {
    const bank = normalizeAndValidate(input.bank);
    const defaulted = unresolvedDefaultedDebt(bank, input.borrowerAgentId);
    if (defaulted > 0) {
      return rejected(
        `borrower has defaulted debt outstanding (${defaulted}); new loans need it recovered or written off`,
      );
    }
    const counted = countedLoansByBorrower(bank, input.borrowerAgentId).length;
    if (counted >= input.policy.maxLoansPerAgent) {
      return rejected(`borrower already has ${counted} open loans`);
    }
  }
  return fromV1(decideIssueLoan(input));
}

/** Borrower-initiated cash repayment of defaulted debt (interest first). */
export function decideRecoverDefaultedLoan(input: {
  readonly bank: BankState | undefined;
  readonly loanId: LoanId;
  readonly amount: number;
  readonly recoveredAt: number;
  readonly riskPolicy: CreditV2RiskPolicy;
}): CreditV2Decision {
  assertCreditV2RiskPolicy(input.riskPolicy);
  if (input.bank === undefined) return rejected('bank is not initialized');
  const loan = normalizeAndValidate(input.bank).loans[input.loanId];
  if (loan === undefined) return rejected(`loan ${input.loanId} does not exist`);
  if (!isUnresolvedDefault(loan)) {
    return rejected(`loan ${input.loanId} has no defaulted debt outstanding`);
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return rejected('recovery amount must be positive finite');
  }
  if (!isTime(input.recoveredAt)) return rejected('recoveredAt must be non-negative finite');
  const split = splitLoanPayment(loan, Math.min(input.amount, outstandingLoanDebt(loan)));
  return accepted({
    type: 'DefaultedLoanRecovered',
    loanId: loan.loanId,
    borrowerAgentId: loan.borrowerAgentId,
    recoveredAt: input.recoveredAt,
    paidAmount: split.paidAmount,
    interestPaid: split.interestPaid,
    principalPaid: split.principalPaid,
  });
}

/**
 * Bank write-off of defaulted debt (the governance path for a bank manager or
 * a town decision; who may invoke it is the application layer's concern).
 */
export function decideWriteOffDefaultedLoan(input: {
  readonly bank: BankState | undefined;
  readonly loanId: LoanId;
  readonly writtenOffAt: number;
  readonly riskPolicy: CreditV2RiskPolicy;
}): CreditV2Decision {
  assertCreditV2RiskPolicy(input.riskPolicy);
  if (input.bank === undefined) return rejected('bank is not initialized');
  const loan = normalizeAndValidate(input.bank).loans[input.loanId];
  if (loan === undefined) return rejected(`loan ${input.loanId} does not exist`);
  if (!isUnresolvedDefault(loan)) {
    return rejected(`loan ${input.loanId} has no defaulted debt outstanding`);
  }
  if (!isTime(input.writtenOffAt)) return rejected('writtenOffAt must be non-negative finite');
  return accepted({
    type: 'DefaultedLoanWrittenOff',
    loanId: loan.loanId,
    borrowerAgentId: loan.borrowerAgentId,
    writtenOffAt: input.writtenOffAt,
    outstandingPrincipal: loan.principal,
    outstandingInterest: loan.accruedInterest,
  });
}

/**
 * A depositor who emptied their deposit keeps an open, zero-balance interest period until the next
 * cadence closes it. If they leave the town before then (death, emigration) nothing would ever
 * close it. This is the zero-interest settlement that does: it closes the period at `at` (what
 * the idle period would have earned goes with the departed) and drops the entry. Undefined when
 * the bank is not time-weighted, the agent still has a deposit, or there is no open period.
 */
export function closeIdleDepositAccrualEvent(
  bank: BankState | undefined,
  agentId: AgentId,
  at: number,
): Extract<CreditV2OnlyDomainEvent, { type: 'TimeWeightedDepositInterestPaid' }> | undefined {
  const accrual = bank?.depositAccrual?.[agentId];
  if (bank === undefined || accrual === undefined) return undefined;
  if ((bank.deposits[agentId] ?? 0) > CREDIT_AMOUNT_EPSILON) return undefined;
  const paidAt = Math.max(at, accrual.lastChangedAt);
  return {
    type: 'TimeWeightedDepositInterestPaid',
    paidAt,
    policyVersion: CREDIT_V2_RISK_POLICY.version,
    settlements: [
      {
        agentId,
        weightedBalanceMs: closeAccrualSegment(accrual, 0, paidAt),
        interestBearingBalanceMs: 0,
        amount: 0,
      },
    ],
  };
}

/**
 * credit-v2 liquidation of a customer who leaves the town for good with their estate not settled
 * through the bank (no cash moves): active loans are written off, defaulted debt still on the book
 * is written off, the deposit is forfeited, and an idle zero-balance interest period is closed.
 * v1 facts for what v1 already had, so a replay of those folds as before.
 */
export function decideLiquidateDeceasedCustomerV2(input: {
  readonly bank: BankState | undefined;
  readonly agentId: AgentId;
  readonly settledAt: number;
}): CreditV2Decision {
  const v1 = decideLiquidateDeceasedCustomer(input);
  if (v1.status === 'rejected' || input.bank === undefined) return v1;
  const events: CreditV2DomainEvent[] = [...v1.events];
  for (const loan of loansOf(input.bank, input.agentId).filter(isUnresolvedDefault)) {
    events.push({
      type: 'DefaultedLoanWrittenOff',
      loanId: loan.loanId,
      borrowerAgentId: loan.borrowerAgentId,
      writtenOffAt: input.settledAt,
      outstandingPrincipal: loan.principal,
      outstandingInterest: loan.accruedInterest,
    });
  }
  const idle = closeIdleDepositAccrualEvent(input.bank, input.agentId, input.settledAt);
  if (idle !== undefined) events.push(idle);
  return { status: 'accepted', events };
}

// ---------------------------------------------------------------------------
// Daily cadence
// ---------------------------------------------------------------------------

/**
 * One credit-v2 accrual cadence, in deterministic order:
 * 1. Active loans (loanId order): interest accrues and the installment (the
 *    v1 amortization share plus accrued interest) is collected from the
 *    borrower's cash, then the shortfall from the borrower's deposit. A cash
 *    budget is read once per customer and shared across their loans. Coverage
 *    counts both sources; the missed-payment counter and default threshold
 *    are v1's.
 * 2. Defaulted debt (loanId order): set off against any deposit the borrower
 *    holds (e.g. deposited after the default).
 * 3. Deposit interest (agentId order) on the time-weighted balance less the
 *    delinquent debt held against it, paid from post-collection bank cash
 *    (a bank short of cash pays what it has, as in v1).
 *
 * `borrowerBalance` keeps the v1 contract: `undefined` means the customer does
 * not settle this cadence, and all three steps skip them. Their interest
 * period simply stays open, so a skipped cadence is paid at the next one.
 */
export function evaluateDailyCreditAccrualV2(
  input: DailyCreditAccrualInput & { readonly riskPolicy: CreditV2RiskPolicy },
): { readonly events: readonly CreditV2DomainEvent[] } {
  assertCreditV2RiskPolicy(input.riskPolicy);
  validateCreditPolicy(input.policy);
  if (!isTime(input.now)) throw new Error('credit accrual now must be non-negative finite');
  const initial = requireTimeWeightedBank(input.bank);
  if (typeof initial === 'string') throw new Error(initial);
  let bank: BankState = initial;
  const events: CreditV2DomainEvent[] = [];
  const emit = (event: CreditV2DomainEvent) => {
    events.push(event);
    bank = applyCreditV2DomainEvent(bank, event);
  };
  const remainingCash = new Map<AgentId, number | undefined>();
  const cashOf = (agentId: AgentId): number | undefined => {
    if (!remainingCash.has(agentId)) {
      const cash = input.borrowerBalance(agentId);
      if (cash !== undefined && (!Number.isFinite(cash) || cash < 0)) {
        throw new Error('borrower balance must be non-negative finite');
      }
      remainingCash.set(agentId, cash);
    }
    return remainingCash.get(agentId);
  };

  const activeLoans = Object.values(bank.loans)
    .filter((loan) => loan.status === 'active')
    .sort((left, right) => left.loanId.localeCompare(right.loanId));
  for (const loan of activeLoans) {
    const cash = cashOf(loan.borrowerAgentId);
    if (cash === undefined) continue;
    const interestAccrued = ceilCents(loan.principal * loan.dailyInterestRate);
    const installmentIndex = Math.ceil((input.now - loan.issuedAt) / input.policy.accrualCadenceMs);
    const remainingInstallments = Math.max(1, loan.termDays - installmentIndex + 1);
    const accruedWithToday = loan.accruedInterest + interestAccrued;
    const due = roundCents(loan.principal / remainingInstallments) + accruedWithToday;
    const cashPaid = Math.min(due, cash);
    const depositSetOff = Math.min(
      Math.max(0, due - cashPaid),
      getAgentDepositBalance(bank, loan.borrowerAgentId),
    );
    const split = splitLoanPayment(
      { ...loan, accruedInterest: accruedWithToday },
      cashPaid + depositSetOff,
    );
    remainingCash.set(loan.borrowerAgentId, cash - cashPaid);
    const covered = cashPaid + depositSetOff + CREDIT_AMOUNT_EPSILON >= due;
    const missedPayments = covered ? 0 : loan.missedPayments + 1;
    const status =
      missedPayments > input.policy.graceMissedPayments
        ? 'defaulted'
        : covered && split.nextPrincipal <= CREDIT_AMOUNT_EPSILON
          ? settledStatus(split)
          : split.status;
    emit({
      type: 'LoanInstallmentCollected',
      loanId: loan.loanId,
      borrowerAgentId: loan.borrowerAgentId,
      settledAt: input.now,
      interestAccrued,
      cashPaid,
      depositSetOff,
      interestPaid: split.interestPaid,
      principalPaid: split.principalPaid,
      missedPayments,
      status,
      policyVersion: input.riskPolicy.version,
    });
  }

  const defaultedLoans = Object.values(bank.loans)
    .filter(isUnresolvedDefault)
    .sort((left, right) => left.loanId.localeCompare(right.loanId));
  for (const loan of defaultedLoans) {
    if (cashOf(loan.borrowerAgentId) === undefined) continue;
    const amount = Math.min(
      outstandingLoanDebt(loan),
      getAgentDepositBalance(bank, loan.borrowerAgentId),
    );
    if (amount <= 0) continue;
    const split = splitLoanPayment(loan, amount);
    emit({
      type: 'DefaultedDebtSetOff',
      loanId: loan.loanId,
      borrowerAgentId: loan.borrowerAgentId,
      setOffAt: input.now,
      amount: split.paidAmount,
      interestApplied: split.interestPaid,
      principalApplied: split.principalPaid,
    });
  }

  const settlements: {
    agentId: AgentId;
    weightedBalanceMs: number;
    interestBearingBalanceMs: number;
    amount: number;
  }[] = [];
  let interestFunds = bank.balance;
  for (const [agentId, accrual] of Object.entries(bank.depositAccrual ?? {}).sort(
    ([left], [right]) => left.localeCompare(right),
  )) {
    const depositor = asAgentId(agentId);
    if (cashOf(depositor) === undefined || input.now < accrual.lastChangedAt) continue;
    const weightedBalanceMs = closeAccrualSegment(
      accrual,
      getAgentDepositBalance(bank, depositor),
      input.now,
    );
    const encumberedMs = delinquentDebt(bank, depositor) * (input.now - accrual.periodStartedAt);
    const interestBearingBalanceMs = Math.max(0, weightedBalanceMs - encumberedMs);
    const amount = Math.min(
      floorCents(
        (interestBearingBalanceMs / input.policy.accrualCadenceMs) *
          input.policy.depositDailyInterestRate,
      ),
      interestFunds,
    );
    interestFunds -= amount;
    settlements.push({ agentId: depositor, weightedBalanceMs, interestBearingBalanceMs, amount });
  }
  if (settlements.length > 0) {
    emit({
      type: 'TimeWeightedDepositInterestPaid',
      paidAt: input.now,
      policyVersion: input.riskPolicy.version,
      settlements,
    });
  }
  return { events };
}

// ---------------------------------------------------------------------------
// Applier
// ---------------------------------------------------------------------------

/**
 * Folds a credit-v2 (or v1) event. v1 events delegate to
 * `applyCreditDomainEvent` unchanged. Every money fact is a transfer between
 * the bank cash account and a customer's cash, or a book entry inside the bank
 * (set-off, write-off) that moves no cash, so the money supply never changes.
 */
export function applyCreditV2DomainEvent(
  state: BankState | undefined,
  event: CreditV2DomainEvent,
): BankState {
  switch (event.type) {
    case 'TimeWeightedDepositAccrualStarted': {
      const current = requireState(state, event.type);
      if (current.depositAccrual !== undefined) {
        throw new Error('time-weighted deposit accrual already started');
      }
      assertTime(event.startedAt, 'startedAt');
      return normalizeBankState({
        ...current,
        depositAccrual: Object.fromEntries(
          Object.keys(current.deposits).map((agentId) => [agentId, openPeriod(event.startedAt)]),
        ),
      });
    }
    case 'TimedDepositMade': {
      const current =
        state === undefined
          ? { ...createBankState({ reserves: 0 }), depositAccrual: {} }
          : requireTimeWeighted(state, event.type);
      assertPositive(event.amount, 'deposit amount');
      return normalizeBankState({
        ...withDeposit(current, event.agentId, event.amount, event.madeAt),
        balance: current.balance + event.amount,
      });
    }
    case 'TimedWithdrawalMade': {
      const current = requireTimeWeighted(state, event.type);
      assertPositive(event.amount, 'withdrawal amount');
      if (event.amount > current.balance) throw new Error('withdrawal exceeds bank cash');
      return normalizeBankState({
        ...withDeposit(current, event.agentId, -event.amount, event.withdrawnAt),
        balance: current.balance - event.amount,
      });
    }
    case 'LoanInstallmentCollected': {
      const current = requireTimeWeighted(state, event.type);
      const loan = requireLoan(current, event.loanId, event.borrowerAgentId, 'active');
      for (const [name, value] of [
        ['interestAccrued', event.interestAccrued],
        ['cashPaid', event.cashPaid],
        ['depositSetOff', event.depositSetOff],
        ['interestPaid', event.interestPaid],
        ['principalPaid', event.principalPaid],
      ] as const) {
        assertNonNegative(value, `installment ${name}`);
      }
      if (!Number.isInteger(event.missedPayments) || event.missedPayments < 0) {
        throw new Error('installment missedPayments must be a non-negative integer');
      }
      if (
        Math.abs(event.cashPaid + event.depositSetOff - event.interestPaid - event.principalPaid) >
        1e-6
      ) {
        throw new Error('installment collection must equal interestPaid + principalPaid');
      }
      const principal = loan.principal - event.principalPaid;
      const accruedInterest = loan.accruedInterest + event.interestAccrued - event.interestPaid;
      if (principal < -1e-6 || accruedInterest < -1e-6) {
        throw new Error(`installment overpays loan ${event.loanId}`);
      }
      if (
        event.status === 'repaid' &&
        (principal > CREDIT_AMOUNT_EPSILON || accruedInterest > CREDIT_AMOUNT_EPSILON)
      ) {
        throw new Error(`installment cannot close loan ${event.loanId} with debt outstanding`);
      }
      const withSetOff =
        event.depositSetOff > 0
          ? withDeposit(current, event.borrowerAgentId, -event.depositSetOff, event.settledAt)
          : current;
      return normalizeBankState({
        ...withSetOff,
        balance: current.balance + event.cashPaid,
        loans: {
          ...current.loans,
          [event.loanId]: {
            ...loan,
            principal: Math.max(0, principal),
            accruedInterest: Math.max(0, accruedInterest),
            lastAccrualAt: event.settledAt,
            missedPayments: event.missedPayments,
            status: event.status,
          },
        },
        ...(event.status === 'active'
          ? {}
          : {
              creditHistoryByAgent: incrementHistory(
                current,
                event.borrowerAgentId,
                event.status === 'repaid' ? 'repaidCount' : 'defaultedCount',
              ),
            }),
      });
    }
    case 'DefaultedDebtSetOff': {
      const current = requireTimeWeighted(state, event.type);
      const loan = requireLoan(current, event.loanId, event.borrowerAgentId, 'defaulted');
      assertPositive(event.amount, 'set-off amount');
      const next = reduceDefaultedDebt(loan, event);
      return normalizeBankState({
        ...withDeposit(current, event.borrowerAgentId, -event.amount, event.setOffAt),
        loans: { ...current.loans, [event.loanId]: { ...next, lastAccrualAt: event.setOffAt } },
      });
    }
    case 'DefaultedLoanRecovered': {
      const current = requireState(state, event.type);
      const loan = requireLoan(current, event.loanId, event.borrowerAgentId, 'defaulted');
      assertPositive(event.paidAmount, 'recovery amount');
      const next = reduceDefaultedDebt(loan, {
        amount: event.paidAmount,
        interestApplied: event.interestPaid,
        principalApplied: event.principalPaid,
      });
      return normalizeBankState({
        ...current,
        balance: current.balance + event.paidAmount,
        loans: {
          ...current.loans,
          [event.loanId]: { ...next, lastAccrualAt: event.recoveredAt },
        },
      });
    }
    case 'DefaultedLoanWrittenOff': {
      const current = requireState(state, event.type);
      const loan = requireLoan(current, event.loanId, event.borrowerAgentId, 'defaulted');
      if (
        Math.abs(loan.principal - event.outstandingPrincipal) > 1e-6 ||
        Math.abs(loan.accruedInterest - event.outstandingInterest) > 1e-6
      ) {
        throw new Error(`defaulted write-off payload does not match the loan book ${loan.loanId}`);
      }
      return normalizeBankState({
        ...current,
        loans: {
          ...current.loans,
          [event.loanId]: { ...loan, status: 'written-off', lastAccrualAt: event.writtenOffAt },
        },
      });
    }
    case 'TimeWeightedDepositInterestPaid': {
      const current = requireTimeWeighted(state, event.type);
      const accruals = { ...current.depositAccrual };
      let total = 0;
      const seen = new Set<string>();
      for (const settlement of event.settlements) {
        if (seen.has(settlement.agentId)) {
          throw new Error(`duplicate deposit interest settlement for ${settlement.agentId}`);
        }
        seen.add(settlement.agentId);
        const accrual = accruals[settlement.agentId];
        if (accrual === undefined) {
          throw new Error(`no open deposit interest period for ${settlement.agentId}`);
        }
        const deposit = current.deposits[settlement.agentId] ?? 0;
        const expected = closeAccrualSegment(accrual, deposit, event.paidAt);
        if (Math.abs(expected - settlement.weightedBalanceMs) > 1e-6 * Math.max(1, expected)) {
          throw new Error(
            `deposit interest weighting does not match the ledger for ${settlement.agentId}`,
          );
        }
        assertNonNegative(settlement.amount, 'deposit interest');
        if (
          settlement.interestBearingBalanceMs < 0 ||
          settlement.interestBearingBalanceMs > settlement.weightedBalanceMs + 1e-6
        ) {
          throw new Error('interest-bearing balance must lie within the weighted balance');
        }
        total += settlement.amount;
        if (deposit > 0) {
          accruals[settlement.agentId] = openPeriod(event.paidAt);
        } else {
          delete accruals[settlement.agentId];
        }
      }
      if (total > current.balance + CREDIT_AMOUNT_EPSILON) {
        throw new Error('deposit interest payout exceeds bank cash');
      }
      return normalizeBankState({
        ...current,
        balance: Math.max(0, current.balance - total),
        depositAccrual: accruals,
      });
    }
    default:
      return applyCreditDomainEvent(state, event);
  }
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function settledStatus(split: { readonly nextAccruedInterest: number }): 'active' | 'repaid' {
  return split.nextAccruedInterest <= CREDIT_AMOUNT_EPSILON ? 'repaid' : 'active';
}

function openPeriod(at: number): DepositAccrualState {
  return { periodStartedAt: at, lastChangedAt: at, weightedBalanceMs: 0 };
}

function closeAccrualSegment(accrual: DepositAccrualState, deposit: number, at: number): number {
  if (at < accrual.lastChangedAt) {
    throw new Error('deposit accrual time must not move backwards');
  }
  return accrual.weightedBalanceMs + deposit * (at - accrual.lastChangedAt);
}

/** Applies a deposit balance change at `at`, closing the open Δt segment first. */
function withDeposit(bank: BankState, agentId: AgentId, delta: number, at: number): BankState {
  assertTime(at, 'deposit change time');
  const previous = bank.deposits[agentId] ?? 0;
  const next = previous + delta;
  if (next < -CREDIT_AMOUNT_EPSILON) {
    throw new Error(`deposit change exceeds deposit balance for ${agentId}`);
  }
  const accrual = bank.depositAccrual?.[agentId] ?? openPeriod(at);
  const deposits = { ...bank.deposits, [agentId]: Math.max(0, next) };
  if ((deposits[agentId] ?? 0) <= CREDIT_AMOUNT_EPSILON) delete deposits[agentId];
  return {
    ...bank,
    deposits,
    depositAccrual: {
      ...bank.depositAccrual,
      [agentId]: {
        periodStartedAt: accrual.periodStartedAt,
        lastChangedAt: at,
        weightedBalanceMs: closeAccrualSegment(accrual, previous, at),
      },
    },
  };
}

function reduceDefaultedDebt(
  loan: LoanState,
  payment: {
    readonly amount: number;
    readonly interestApplied: number;
    readonly principalApplied: number;
  },
): LoanState {
  assertNonNegative(payment.interestApplied, 'interest applied');
  assertNonNegative(payment.principalApplied, 'principal applied');
  if (Math.abs(payment.amount - payment.interestApplied - payment.principalApplied) > 1e-6) {
    throw new Error('defaulted debt payment must equal interest + principal applied');
  }
  const principal = loan.principal - payment.principalApplied;
  const accruedInterest = loan.accruedInterest - payment.interestApplied;
  if (principal < -1e-6 || accruedInterest < -1e-6) {
    throw new Error(`payment exceeds defaulted debt on loan ${loan.loanId}`);
  }
  return {
    ...loan,
    principal: Math.max(0, principal),
    accruedInterest: Math.max(0, accruedInterest),
  };
}

function incrementHistory(
  bank: BankState,
  agentId: AgentId,
  field: 'repaidCount' | 'defaultedCount',
): BankState['creditHistoryByAgent'] {
  const history = bank.creditHistoryByAgent[agentId] ?? { repaidCount: 0, defaultedCount: 0 };
  return { ...bank.creditHistoryByAgent, [agentId]: { ...history, [field]: history[field] + 1 } };
}

function requireLoan(
  bank: BankState,
  loanId: LoanId,
  borrowerAgentId: AgentId,
  status: 'active' | 'defaulted',
): LoanState {
  const loan = bank.loans[loanId];
  if (loan === undefined) throw new Error(`cannot settle unknown loan ${loanId}`);
  if (loan.status !== status) throw new Error(`cannot settle ${loan.status} loan ${loanId}`);
  if (loan.borrowerAgentId !== borrowerAgentId) {
    throw new Error(`loan event borrower does not match the loan book ${loanId}`);
  }
  return loan;
}

function requireState(state: BankState | undefined, type: string): BankState {
  if (state === undefined) throw new Error(`cannot apply ${type} to a missing bank`);
  return normalizeAndValidate(state);
}

function requireTimeWeighted(state: BankState | undefined, type: string): BankState {
  const current = requireState(state, type);
  if (current.depositAccrual === undefined) {
    throw new Error(`${type} requires time-weighted deposit accrual`);
  }
  return current;
}

function requireTimeWeightedBank(bank: BankState | undefined): BankState | string {
  if (bank === undefined) return 'bank is not initialized';
  const current = normalizeAndValidate(bank);
  if (current.depositAccrual === undefined) {
    return 'credit-v2 requires time-weighted deposit accrual';
  }
  return current;
}

function normalizeAndValidate(state: BankState): BankState {
  const normalized = normalizeBankState(state);
  assertValidBankState(normalized);
  return normalized;
}

function fromV1(decision: CreditDecision): CreditV2Decision {
  return decision;
}

function isTime(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function assertTime(value: number, name: string): void {
  if (!isTime(value)) throw new Error(`${name} must be non-negative finite`);
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be positive finite`);
}

function assertNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative finite`);
  }
}

function accepted(event: CreditV2DomainEvent): CreditV2Decision {
  return { status: 'accepted', events: [event] };
}

function rejected(reason: string): CreditV2Decision {
  return { status: 'rejected', reason };
}
