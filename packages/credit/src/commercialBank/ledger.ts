/**
 * `local-commercial-bank-v1`: the commercial bank ledger, its BC2 reading and the BC3 decision
 * (W4 block Ⅰ, RFC W4 §4).
 *
 * A bank's reserves are the balance of the circulating account `bank:<bankId>`; the caller reads
 * that balance from the world and passes it in, so this module never keeps a mirror. Deposits are
 * liabilities of this ledger and never money accounts. Equity is derived (assets minus
 * liabilities), never stored. Every amount is an integer number of cents and every capital ratio is
 * compared exactly with BigInt arithmetic, so no rounding decides a refusal.
 *
 * Pure functions: no clock, no randomness, no I/O. Each mutation returns a new ledger and throws a
 * named error when it would break an invariant (a deposit below zero, a loan repaid beyond its
 * balance), so the applier refuses a malformed fact instead of folding it.
 */
import type {
  BankBalanceSheet,
  BankDepositAccount,
  BankLoan,
  BankRegulatorTerms,
  BankRiskAssetKind,
  BankTermDeposit,
  CommercialBankLedger,
  InterbankPosition,
} from './contracts';
import { isCents, isName, isRateBps, isSignedCents } from './shape';

const LEDGER_VERSION = 'local-commercial-bank-v1' as const;

/** One day of simple interest on `principal × rateBps`: the denominator in cents-bps-days. */
export const BANK_INTEREST_DAY_DENOMINATOR = 10_000 * 365;

/** The demand-deposit account a holder has at a bank (one per holder per bank). */
export const bankDepositAccountIdOf = (bankId: string, holderId: string): string =>
  `acct:${bankId}:${holderId}`;

/** A new, empty ledger for a freshly chartered bank. */
export function emptyCommercialBankLedger(bankId: string): CommercialBankLedger {
  if (!isName(bankId)) throw new Error('bank-ledger:bank-id');
  return {
    version: LEDGER_VERSION,
    bankId,
    deposits: {},
    termDeposits: {},
    loans: {},
    bonds: {},
    interbank: {},
    lenderOfLastResortCents: 0,
    otherAssetsCents: 0,
  };
}

const sumOf = (values: Iterable<number>): number => {
  let total = 0;
  for (const value of values) total += value;
  return total;
};

/** Demand and term deposit totals (the two liability lines of BC2). */
export function bankDepositTotals(ledger: CommercialBankLedger): {
  readonly demandCents: number;
  readonly termCents: number;
} {
  return {
    demandCents: sumOf(Object.values(ledger.deposits).map((account) => account.balanceCents)),
    termCents: sumOf(Object.values(ledger.termDeposits).map((term) => term.principalCents)),
  };
}

/** Interbank positions split by this bank's side. */
export function bankInterbankTotals(ledger: CommercialBankLedger): {
  readonly assetsCents: number;
  readonly liabilitiesCents: number;
} {
  let assetsCents = 0;
  let liabilitiesCents = 0;
  for (const position of Object.values(ledger.interbank)) {
    if (position.lenderBankId === ledger.bankId) assetsCents += position.principalCents;
    if (position.borrowerBankId === ledger.bankId) liabilitiesCents += position.principalCents;
  }
  return { assetsCents, liabilitiesCents };
}

/** The BC2 reading: equity is what is left after every liability, never a stored variable. */
export function bankBalanceSheetOf(
  ledger: CommercialBankLedger,
  reservesCents: number,
): BankBalanceSheet {
  if (!isSignedCents(reservesCents)) throw new Error('bank-ledger:reserves');
  const deposits = bankDepositTotals(ledger);
  const interbank = bankInterbankTotals(ledger);
  const loansCents = sumOf(Object.values(ledger.loans).map((loan) => loan.outstandingCents));
  const bondsCents = sumOf(Object.values(ledger.bonds).map((bond) => bond.faceCents));
  const assets =
    reservesCents + loansCents + bondsCents + interbank.assetsCents + ledger.otherAssetsCents;
  const liabilities =
    deposits.demandCents +
    deposits.termCents +
    ledger.lenderOfLastResortCents +
    interbank.liabilitiesCents;
  return {
    bankId: ledger.bankId,
    reservesCents,
    loansCents,
    bondsCents,
    interbankAssetsCents: interbank.assetsCents,
    otherAssetsCents: ledger.otherAssetsCents,
    demandDepositsCents: deposits.demandCents,
    termDepositsCents: deposits.termCents,
    lenderOfLastResortCents: ledger.lenderOfLastResortCents,
    interbankLiabilitiesCents: interbank.liabilitiesCents,
    equityCents: assets - liabilities,
  };
}

/** Σ assets − Σ liabilities − equity: zero for every sheet `bankBalanceSheetOf` returns (BC2). */
export function bankBalanceSheetGap(sheet: BankBalanceSheet): number {
  const assets =
    sheet.reservesCents +
    sheet.loansCents +
    sheet.bondsCents +
    sheet.interbankAssetsCents +
    sheet.otherAssetsCents;
  const liabilities =
    sheet.demandDepositsCents +
    sheet.termDepositsCents +
    sheet.lenderOfLastResortCents +
    sheet.interbankLiabilitiesCents;
  return assets - liabilities - sheet.equityCents;
}

/** Book value of each risk asset kind (BC3 inputs); reserves are their own kind. */
export function bankRiskExposures(
  ledger: CommercialBankLedger,
  reservesCents: number,
): Readonly<Record<BankRiskAssetKind, number>> {
  let loan = 0;
  let mortgage = 0;
  for (const entry of Object.values(ledger.loans))
    if (entry.kind === 'mortgage') mortgage += entry.outstandingCents;
    else loan += entry.outstandingCents;
  return {
    loan,
    mortgage,
    'public-bond': sumOf(Object.values(ledger.bonds).map((bond) => bond.faceCents)),
    interbank: bankInterbankTotals(ledger).assetsCents,
    reserves: Math.max(0, reservesCents),
  };
}

/**
 * Risk-weighted assets times 10 000 (basis-point weights kept exact). Comparisons with equity use
 * this scaled value, so no division ever rounds a capital decision.
 */
export function riskWeightedAssetsScaled(
  ledger: CommercialBankLedger,
  reservesCents: number,
  weightsBps: BankRegulatorTerms['riskWeightsBps'],
): bigint {
  const exposures = bankRiskExposures(ledger, reservesCents);
  let total = 0n;
  for (const kind of Object.keys(exposures) as BankRiskAssetKind[])
    total += BigInt(exposures[kind]) * BigInt(weightsBps[kind] ?? 0);
  return total;
}

/** Risk-weighted assets in whole cents (rounded down), for readings and reports only. */
export function riskWeightedAssetsCents(
  ledger: CommercialBankLedger,
  reservesCents: number,
  weightsBps: BankRegulatorTerms['riskWeightsBps'],
): number {
  return Number(riskWeightedAssetsScaled(ledger, reservesCents, weightsBps) / 10_000n);
}

/** The capital ratio in basis points (rounded down); absent when there is no risk-weighted asset. */
export function bankCapitalRatioBps(
  ledger: CommercialBankLedger,
  reservesCents: number,
  regulator: BankRegulatorTerms,
): number | undefined {
  const rwaScaled = riskWeightedAssetsScaled(ledger, reservesCents, regulator.riskWeightsBps);
  if (rwaScaled === 0n) return undefined;
  const equity = BigInt(bankBalanceSheetOf(ledger, reservesCents).equityCents);
  // equity / (rwaScaled / 10 000) in bps = equity × 10 000 × 10 000 / rwaScaled.
  const scaled = (equity * 100_000_000n) / rwaScaled;
  return Number(scaled);
}

/** Reserves `R_min` asks for on the current deposits (rounded up to the cent). */
export function requiredReservesCents(
  ledger: CommercialBankLedger,
  regulator: Pick<BankRegulatorTerms, 'reserveRequirementBps'>,
): number {
  const { demandCents, termCents } = bankDepositTotals(ledger);
  const numerator = BigInt(demandCents + termCents) * BigInt(regulator.reserveRequirementBps);
  return Number((numerator + 9_999n) / 10_000n);
}

/** True when `Reserves ≥ R_min × (D^D + D^T)` exactly. */
export function meetsReserveFloor(
  ledger: CommercialBankLedger,
  reservesCents: number,
  regulator: Pick<BankRegulatorTerms, 'reserveRequirementBps'>,
): boolean {
  const { demandCents, termCents } = bankDepositTotals(ledger);
  return (
    BigInt(reservesCents) * 10_000n >=
    BigInt(demandCents + termCents) * BigInt(regulator.reserveRequirementBps)
  );
}

/** True when `Equity ≥ CAR_min × RWA` exactly. */
export function meetsCapitalFloor(
  ledger: CommercialBankLedger,
  reservesCents: number,
  regulator: BankRegulatorTerms,
): boolean {
  const equity = BigInt(bankBalanceSheetOf(ledger, reservesCents).equityCents);
  const rwaScaled = riskWeightedAssetsScaled(ledger, reservesCents, regulator.riskWeightsBps);
  // equity ≥ (CAR_min / 10 000) × (rwaScaled / 10 000)
  return equity * 100_000_000n >= BigInt(regulator.minimumCapitalRatioBps) * rwaScaled;
}

export type BankRiskDecision =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: 'bank:reserve-floor' | 'bank:capital-floor' };

/**
 * BC3: a new risk asset (a loan, a bond, an interbank loan out) or a dividend is allowed only when
 * the ledger *after* it still meets both the reserve floor and the capital floor.
 */
export function decideBankRiskAddition(input: {
  readonly ledgerAfter: CommercialBankLedger;
  readonly reservesAfterCents: number;
  readonly regulator: BankRegulatorTerms;
}): BankRiskDecision {
  if (!meetsReserveFloor(input.ledgerAfter, input.reservesAfterCents, input.regulator))
    return { accepted: false, reason: 'bank:reserve-floor' };
  if (!meetsCapitalFloor(input.ledgerAfter, input.reservesAfterCents, input.regulator))
    return { accepted: false, reason: 'bank:capital-floor' };
  return { accepted: true };
}

/**
 * One day of simple interest with the sub-cent remainder carried (`cumulativeAllocation` in
 * spirit): over any run of days the cents credited equal ⌊Σ principal × rate / denominator⌋.
 */
export function accrueDailyInterest(input: {
  readonly principalCents: number;
  readonly rateBps: number;
  readonly remainder: number;
}): { readonly cents: number; readonly remainder: number } {
  if (!isCents(input.principalCents)) throw new Error('bank-interest:principal');
  if (!isRateBps(input.rateBps)) throw new Error('bank-interest:rate');
  if (!isCents(input.remainder) || input.remainder >= BANK_INTEREST_DAY_DENOMINATOR)
    throw new Error('bank-interest:remainder');
  const numerator = BigInt(input.principalCents) * BigInt(input.rateBps) + BigInt(input.remainder);
  const denominator = BigInt(BANK_INTEREST_DAY_DENOMINATOR);
  return {
    cents: Number(numerator / denominator),
    remainder: Number(numerator % denominator),
  };
}

/** Simple interest for whole days, rounded up to the cent (a borrower's charge never rounds down). */
export function simpleInterestCents(principalCents: number, rateBps: number, days: number): number {
  if (!isCents(principalCents) || !isRateBps(rateBps) || !isCents(days))
    throw new Error('bank-interest:simple');
  const numerator = BigInt(principalCents) * BigInt(rateBps) * BigInt(days);
  const denominator = BigInt(BANK_INTEREST_DAY_DENOMINATOR);
  return Number((numerator + denominator - 1n) / denominator);
}

/** Each holder's insured deposits at one bank: demand plus term, capped at the coverage limit. */
export function insuredDepositsByHolder(
  ledger: CommercialBankLedger,
  coverageLimitCents: number,
): Readonly<Record<string, number>> {
  const totals = depositsByHolder(ledger);
  const insured: Record<string, number> = {};
  for (const holderId of Object.keys(totals).sort())
    insured[holderId] = Math.min(totals[holderId]!, coverageLimitCents);
  return insured;
}

/** Each holder's demand plus term deposits at one bank. */
export function depositsByHolder(ledger: CommercialBankLedger): Readonly<Record<string, number>> {
  const totals: Record<string, number> = {};
  for (const account of Object.values(ledger.deposits))
    totals[account.holderId] = (totals[account.holderId] ?? 0) + account.balanceCents;
  for (const term of Object.values(ledger.termDeposits))
    totals[term.holderId] = (totals[term.holderId] ?? 0) + term.principalCents;
  return totals;
}

// --- mutations (the applier folds committed facts through these) -----------------------------

/** Open a demand account; BA2: a bank never holds an account in itself. */
export function withDepositAccountOpened(
  ledger: CommercialBankLedger,
  account: Omit<BankDepositAccount, 'balanceCents'>,
): CommercialBankLedger {
  if (account.bankId !== ledger.bankId) throw new Error('bank-ledger:account-bank');
  if (account.holderId === ledger.bankId) throw new Error('bank-ledger:self-account');
  if (ledger.deposits[account.accountId] !== undefined)
    throw new Error(`bank-ledger:duplicate-account:${account.accountId}`);
  return {
    ...ledger,
    deposits: { ...ledger.deposits, [account.accountId]: { ...account, balanceCents: 0 } },
  };
}

/** Add (or with a negative delta, take) cents on a demand account; never below zero. */
export function withDepositDelta(
  ledger: CommercialBankLedger,
  accountId: string,
  deltaCents: number,
): CommercialBankLedger {
  if (!isSignedCents(deltaCents)) throw new Error('bank-ledger:delta');
  const account = ledger.deposits[accountId];
  if (account === undefined) throw new Error(`bank-ledger:unknown-account:${accountId}`);
  const balanceCents = account.balanceCents + deltaCents;
  if (balanceCents < 0) throw new Error(`bank-ledger:withdrawal-above-deposit:${accountId}`);
  return { ...ledger, deposits: { ...ledger.deposits, [accountId]: { ...account, balanceCents } } };
}

export function withTermDepositOpened(
  ledger: CommercialBankLedger,
  term: BankTermDeposit,
): CommercialBankLedger {
  if (term.bankId !== ledger.bankId) throw new Error('bank-ledger:term-bank');
  if (ledger.termDeposits[term.termId] !== undefined)
    throw new Error(`bank-ledger:duplicate-term:${term.termId}`);
  if (!isCents(term.principalCents) || term.principalCents <= 0)
    throw new Error('bank-ledger:term-principal');
  return { ...ledger, termDeposits: { ...ledger.termDeposits, [term.termId]: term } };
}

export function withTermDepositClosed(
  ledger: CommercialBankLedger,
  termId: string,
): CommercialBankLedger {
  if (ledger.termDeposits[termId] === undefined)
    throw new Error(`bank-ledger:unknown-term:${termId}`);
  const termDeposits = { ...ledger.termDeposits };
  delete termDeposits[termId];
  return { ...ledger, termDeposits };
}

export function withLoanIssued(ledger: CommercialBankLedger, loan: BankLoan): CommercialBankLedger {
  if (loan.bankId !== ledger.bankId) throw new Error('bank-ledger:loan-bank');
  if (loan.borrowerId === ledger.bankId) throw new Error('bank-ledger:self-loan');
  if (ledger.loans[loan.loanId] !== undefined)
    throw new Error(`bank-ledger:duplicate-loan:${loan.loanId}`);
  return { ...ledger, loans: { ...ledger.loans, [loan.loanId]: loan } };
}

/** Change a loan's outstanding balance (repayment negative, capitalised interest positive). */
export function withLoanDelta(
  ledger: CommercialBankLedger,
  loanId: string,
  deltaCents: number,
): CommercialBankLedger {
  if (!isSignedCents(deltaCents)) throw new Error('bank-ledger:delta');
  const loan = ledger.loans[loanId];
  if (loan === undefined) throw new Error(`bank-ledger:unknown-loan:${loanId}`);
  const outstandingCents = loan.outstandingCents + deltaCents;
  if (outstandingCents < 0) throw new Error(`bank-ledger:loan-overpaid:${loanId}`);
  if (outstandingCents === 0) {
    const loans = { ...ledger.loans };
    delete loans[loanId];
    return { ...ledger, loans };
  }
  return { ...ledger, loans: { ...ledger.loans, [loanId]: { ...loan, outstandingCents } } };
}

/** Remove a loan whole (written off or handed over); the caller records why. */
export function withLoanRemoved(
  ledger: CommercialBankLedger,
  loanId: string,
): CommercialBankLedger {
  if (ledger.loans[loanId] === undefined) throw new Error(`bank-ledger:unknown-loan:${loanId}`);
  const loans = { ...ledger.loans };
  delete loans[loanId];
  return { ...ledger, loans };
}

export function withInterbankPosition(
  ledger: CommercialBankLedger,
  position: InterbankPosition,
): CommercialBankLedger {
  if (position.lenderBankId !== ledger.bankId && position.borrowerBankId !== ledger.bankId)
    throw new Error('bank-ledger:interbank-party');
  if (position.lenderBankId === position.borrowerBankId)
    throw new Error('bank-ledger:interbank-self');
  if (ledger.interbank[position.positionId] !== undefined)
    throw new Error(`bank-ledger:duplicate-interbank:${position.positionId}`);
  return { ...ledger, interbank: { ...ledger.interbank, [position.positionId]: position } };
}

export function withoutInterbankPosition(
  ledger: CommercialBankLedger,
  positionId: string,
): CommercialBankLedger {
  if (ledger.interbank[positionId] === undefined)
    throw new Error(`bank-ledger:unknown-interbank:${positionId}`);
  const interbank = { ...ledger.interbank };
  delete interbank[positionId];
  return { ...ledger, interbank };
}

export function withLenderOfLastResortDelta(
  ledger: CommercialBankLedger,
  deltaCents: number,
): CommercialBankLedger {
  const next = ledger.lenderOfLastResortCents + deltaCents;
  if (!isCents(next)) throw new Error('bank-ledger:llr');
  return { ...ledger, lenderOfLastResortCents: next };
}

// W5 block Ⅰ (bank-capital-distribution-v1): the dividend guard lives beside the ledger.
export * from './distribution';
