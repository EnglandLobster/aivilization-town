/**
 * World-side state and proofs for `public-borrowing-v1` (town as borrower from its bank or the
 * level above). Domain decisions live in `@aivilization/credit` (`publicBorrowing.ts`); this file
 * moves the balanced `AccountingTransaction` legs, keeps the ring-fenced project budget account,
 * and re-proves every commit on the pre-state so replay is exact.
 */
import { registerWorldEventApplier } from './applierRegistry';
import {
  RESIDENT_LENDER,
  SUPERIOR_LENDER_ACCOUNT_OWNER_ID,
  TOWN_BANK_LENDER,
  TOWN_BANK_ACCOUNT_OWNER_ID,
  decideTownBorrowStart,
  totalDeposits,
  type PublicBorrowingTerms,
  type TownBorrowing,
  type TownBorrowingSettlementPlan,
  type TownBorrowingsState,
} from '@aivilization/credit';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import { publicEqual, type PublicProposal } from '@aivilization/governance';
import type { RefusalReason } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { PUBLIC_INFRA_TARGET_IDS } from './publicInfra';
import { movePublicServiceBalance, publicServiceBalance } from './publicServices';

export const PUBLIC_BORROWING_POLICY_VERSION = 'public-borrowing-v1' as const;

export type TownBorrowStartCommit = {
  readonly policyVersion: typeof PUBLIC_BORROWING_POLICY_VERSION;
  readonly borrowing: TownBorrowing;
  readonly terms: PublicBorrowingTerms;
  readonly transaction?: AccountingTransaction;
};

export type TownBorrowingSettledPayload = {
  readonly policyVersion: typeof PUBLIC_BORROWING_POLICY_VERSION;
  readonly settlement: TownBorrowingSettlementPlan;
  readonly transaction?: AccountingTransaction;
};

export type TownProjectFundDrawnPayload = {
  readonly loanId: string;
  readonly service: string;
  readonly amountCents: number;
  readonly transaction: AccountingTransaction;
};

export const townBorrowingsOf = (w: WorldProjection): TownBorrowingsState =>
  w.townBorrowings ?? { loans: {} };

export const townBorrowingList = (w: WorldProjection): readonly TownBorrowing[] =>
  Object.values(townBorrowingsOf(w).loans).sort((a, b) => a.loanId.localeCompare(b.loanId, 'en'));

export const townLoanIdForProposal = (proposalId: string): string => `town-loan:${proposalId}`;

export const isPublicWorkProject = (project: string): boolean =>
  (PUBLIC_INFRA_TARGET_IDS as readonly string[]).includes(project);

export const townLenderAccount = (lenderKind: string): EconomicAccount =>
  lenderKind === TOWN_BANK_LENDER
    ? economicAccount('bank', TOWN_BANK_ACCOUNT_OWNER_ID)
    : economicAccount('external', SUPERIOR_LENDER_ACCOUNT_OWNER_ID);

export const treasuryAccount = (): EconomicAccount =>
  economicAccount('treasury', 'public-treasury');

const withTownBorrowings = (w: WorldProjection, next: TownBorrowingsState): WorldProjection => ({
  ...w,
  townBorrowings: next,
});

export function decideTownBorrowStartCommit(input: {
  readonly projection: WorldProjection;
  readonly loanId: string;
  readonly lenderKind: string;
  readonly project: string;
  readonly principalCents: number;
  readonly monthlyPaymentCents: number;
  readonly repaymentSource: string;
  readonly purpose: string;
  readonly proposalId?: string;
  readonly transactionId: string;
  readonly reserveRatio: number;
  readonly policyDailyInterestRate: number;
  readonly terms: PublicBorrowingTerms;
}):
  | { readonly accepted: true; readonly commit: TownBorrowStartCommit }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const w = input.projection;
  if (townBorrowingsOf(w).loans[input.loanId] !== undefined)
    return { accepted: false, reason: 'town loan already exists' };
  const decided = decideTownBorrowStart({
    loanId: input.loanId,
    lenderKind: input.lenderKind,
    project: input.project,
    principalCents: input.principalCents,
    monthlyPaymentCents: input.monthlyPaymentCents,
    repaymentSource: input.repaymentSource,
    purpose: input.purpose,
    ...(input.proposalId === undefined ? {} : { proposalId: input.proposalId }),
    at: w.clock.now,
    bankBalanceCents: w.bank?.balance ?? 0,
    totalDepositsCents: w.bank === undefined ? 0 : totalDeposits(w.bank),
    reserveRatio: input.reserveRatio,
    policyDailyInterestRate: input.policyDailyInterestRate,
    terms: input.terms,
    validProject: isPublicWorkProject,
  });
  if (decided.status === 'rejected') return { accepted: false, reason: decided.reason };
  const b = decided.borrowing;
  if (b.lenderKind === RESIDENT_LENDER)
    return {
      accepted: true,
      commit: { policyVersion: PUBLIC_BORROWING_POLICY_VERSION, borrowing: b, terms: input.terms },
    };
  const transaction = createMoneyTransfer({
    transactionId: input.transactionId,
    reason:
      b.lenderKind === TOWN_BANK_LENDER
        ? 'public-debt-bank-lend'
        : 'public-debt-outside-subscription',
    from: townLenderAccount(b.lenderKind),
    to: economicAccount('public-service', b.projectFundService),
    amount: b.principalCents,
  });
  return {
    accepted: true,
    commit: {
      policyVersion: PUBLIC_BORROWING_POLICY_VERSION,
      borrowing: b,
      terms: input.terms,
      transaction,
    },
  };
}

export function decideTownBorrowAction(input: {
  readonly projection: WorldProjection;
  readonly proposal: PublicProposal;
  readonly eventId: string;
  readonly reserveRatio: number;
  readonly terms: PublicBorrowingTerms;
}):
  | { readonly accepted: true; readonly commit: TownBorrowStartCommit }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const action = input.proposal.action;
  if (action.kind !== 'town-borrow')
    return { accepted: false, reason: 'public-action-kind-mismatch' };
  return decideTownBorrowStartCommit({
    projection: input.projection,
    loanId: townLoanIdForProposal(input.proposal.id),
    lenderKind: action.lenderKind,
    project: action.project,
    principalCents: action.amountCents,
    monthlyPaymentCents: action.monthlyPaymentCents,
    repaymentSource: action.repaymentSource,
    purpose: input.proposal.text,
    proposalId: input.proposal.id,
    transactionId: input.eventId,
    reserveRatio: input.reserveRatio,
    policyDailyInterestRate: action.dailyInterestRate,
    terms: input.terms,
  });
}

export function townBorrowingSettlementTransaction(input: {
  readonly eventId: string;
  readonly lenderKind: string;
  readonly paidCents: number;
}): AccountingTransaction | undefined {
  if (input.paidCents <= 0) return undefined;
  return createMoneyTransfer({
    transactionId: input.eventId,
    reason:
      input.lenderKind === TOWN_BANK_LENDER ? 'public-debt-town-bank-repay' : 'public-debt-payment',
    from: treasuryAccount(),
    to: townLenderAccount(input.lenderKind),
    amount: input.paidCents,
  });
}

export function townProjectFundDrawnTransaction(input: {
  readonly eventId: string;
  readonly service: string;
  readonly amountCents: number;
}): AccountingTransaction {
  return createMoneyTransfer({
    transactionId: input.eventId,
    reason: 'public-debt-project-spend',
    from: economicAccount('public-service', input.service),
    to: treasuryAccount(),
    amount: input.amountCents,
  });
}

/** Applies a proved start commit on the pre-state (used by the governance projection). */
export function applyTownBorrowStart(
  w: WorldProjection,
  commit: TownBorrowStartCommit,
  expected: TownBorrowStartCommit,
): WorldProjection {
  if (commit.policyVersion !== PUBLIC_BORROWING_POLICY_VERSION || !publicEqual(commit, expected))
    throw new Error('town-borrow-start-proof-mismatch');
  const b = commit.borrowing;
  if (townBorrowingsOf(w).loans[b.loanId] !== undefined)
    throw new Error('town-borrow-start-duplicate');
  if (!commit.transaction)
    return withTownBorrowings(w, { loans: { ...townBorrowingsOf(w).loans, [b.loanId]: b } });
  const external = b.lenderKind !== TOWN_BANK_LENDER;
  assertMoneySupplyDelta({
    transaction: commit.transaction,
    moneySupplyDelta: external ? b.principalCents : 0,
  });
  let next: WorldProjection = { ...w };
  if (!external) {
    if (w.bank === undefined || w.bank.balance < b.principalCents)
      throw new Error('town-borrow-bank-cash-short');
    next = { ...next, bank: { ...w.bank, balance: w.bank.balance - b.principalCents } };
  }
  next = movePublicServiceBalance(next, b.projectFundService, b.principalCents);
  next = { ...next, moneySupply: next.moneySupply + (external ? b.principalCents : 0) };
  const before = townBorrowingsOf(w);
  return withTownBorrowings(next, { loans: { ...before.loans, [b.loanId]: b } });
}

function applyTownBorrowingSettled(
  w: WorldProjection,
  payload: TownBorrowingSettledPayload,
  eventId: string,
): WorldProjection {
  const s = payload.settlement;
  const current = townBorrowingsOf(w).loans[s.nextLoan.loanId];
  if (payload.policyVersion !== PUBLIC_BORROWING_POLICY_VERSION || current === undefined)
    throw new Error('town-borrowing-settled-unknown');
  if (!publicEqual(current, s.previousLoan))
    throw new Error('town-borrowing-settled-previous-mismatch');
  if (s.paidCents < 0 || s.paidCents > (w.treasury ?? 0) + 1e-9)
    throw new Error('town-borrowing-settled-treasury-short');
  const expectedTx = townBorrowingSettlementTransaction({
    eventId,
    lenderKind: current.lenderKind,
    paidCents: s.paidCents,
  });
  if (!publicEqual(s.paidCents > 0 ? expectedTx : undefined, payload.transaction))
    throw new Error('town-borrowing-settled-transaction-mismatch');
  const external = current.lenderKind !== TOWN_BANK_LENDER;
  let next = { ...w, treasury: (w.treasury ?? 0) - s.paidCents };
  if (payload.transaction !== undefined)
    assertMoneySupplyDelta({
      transaction: payload.transaction,
      moneySupplyDelta: external ? -s.paidCents : 0,
    });
  if (!external && s.paidCents > 0) {
    if (next.bank === undefined) throw new Error('town-borrowing-bank-missing');
    next = { ...next, bank: { ...next.bank, balance: next.bank.balance + s.paidCents } };
  }
  if (external) next = { ...next, moneySupply: next.moneySupply - s.paidCents };
  const before = townBorrowingsOf(w);
  return withTownBorrowings(next, {
    loans: { ...before.loans, [s.nextLoan.loanId]: s.nextLoan },
  });
}

function applyTownProjectFundDrawn(
  w: WorldProjection,
  payload: TownProjectFundDrawnPayload,
  eventId: string,
): WorldProjection {
  const b = townBorrowingsOf(w).loans[payload.loanId];
  if (b === undefined || b.projectFundService !== payload.service)
    throw new Error('town-project-fund-drawn-loan-mismatch');
  if (publicServiceBalance(w, payload.service) < payload.amountCents)
    throw new Error('town-project-fund-drawn-short');
  const expectedTx = townProjectFundDrawnTransaction({
    eventId,
    service: payload.service,
    amountCents: payload.amountCents,
  });
  if (!publicEqual(expectedTx, payload.transaction))
    throw new Error('town-project-fund-drawn-transaction-mismatch');
  assertMoneySupplyDelta({ transaction: payload.transaction, moneySupplyDelta: 0 });
  const next = movePublicServiceBalance(w, payload.service, -payload.amountCents);
  return { ...next, treasury: (next.treasury ?? 0) + payload.amountCents };
}

export function applyPublicBorrowingProjection(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'TownBorrowingSettled')
    return applyTownBorrowingSettled(projection, event.payload, event.id);
  if (event.type === 'TownProjectFundDrawn')
    return applyTownProjectFundDrawn(projection, event.payload, event.id);
  return undefined;
}

registerWorldEventApplier(applyPublicBorrowingProjection);
