/**
 * `local-commercial-bank-v1`: the commercial bank's ledger contract (W4 Wave 0, RFC W4 §4 D1–D4).
 *
 * The central bank is always outside: every regulator parameter (`R_min`, `CAR_min`, `CAR_res`,
 * the LPR and the risk weights) is definition data under `w4.banking.regulator`, and no
 * constitution component can reach it. A deposit is a liability in this ledger and never a money
 * account; the only reserve is the circulating account `bank:<bankId>` (one truth, no mirror here).
 * Every W4 amount is an integer number of cents.
 *
 * Types, version constants and structural validators only. No decision, no fold and no rate lives
 * here: block Ⅰ fills the ledger and its decisions beside this file.
 */
import {
  isBps,
  isCents,
  isList,
  isName,
  isNameList,
  isRateBps,
  isRecord,
  isSignedCents,
  isTime,
} from './shape';

export const LOCAL_COMMERCIAL_BANK_VERSION = 'local-commercial-bank-v1' as const;
export type LocalCommercialBankVersion = typeof LOCAL_COMMERCIAL_BANK_VERSION;

/** The regulator clause's own version: external parameters, never a town seat (D1). */
export const BANK_REGULATOR_VERSION = 'bank-regulator-v1' as const;

/** A W4 money amount in integer cents (D2); divided by 100 only at an `AccountingTransaction`. */
export type Cents = number;

/** The charter-kernel enterprise kind a commercial bank is registered as (D3). */
export const BANK_ENTERPRISE_KIND = 'bank' as const;

/** The reserve account of a bank: a circulating M0 account in the `bank` sector (D2). */
export const bankReserveAccountId = (bankId: string): string => `bank:${bankId}`;

/** The command scopes a charter grants a bank officer (D3). */
export const BANK_STAFF_GRANT_SCOPES = ['bank.lend', 'bank.rates', 'bank.liquidity'] as const;
export type BankStaffGrantScope = (typeof BANK_STAFF_GRANT_SCOPES)[number];

/** Asset kinds the risk-weight table prices (BC3); weights are definition data. */
export const BANK_RISK_ASSET_KINDS = [
  'loan',
  'mortgage',
  'public-bond',
  'interbank',
  'reserves',
] as const;
export type BankRiskAssetKind = (typeof BANK_RISK_ASSET_KINDS)[number];

/** The ledger accounts a balanced bank entry posts to (BC2). */
export const BANK_LEDGER_ACCOUNTS = [
  'reserves',
  'loans',
  'bonds',
  'interbank-assets',
  'other-assets',
  'demand-deposits',
  'term-deposits',
  'lender-of-last-resort',
  'interbank-liabilities',
  'equity',
] as const;
export type BankLedgerAccount = (typeof BANK_LEDGER_ACCOUNTS)[number];

/** The named refusals of the credit-creation constraints (BC3) and the anti-cheat rules (BA1–BA4). */
export const BANK_REFUSAL_REASONS = [
  'bank:reserve-floor',
  'bank:capital-floor',
  'bank:not-chartered',
  'bank:self-account',
  'bank:self-equity',
  'bank:withdrawal-above-deposit',
  'bank:grant-suspended',
  'bank:in-resolution',
  // W5 Wave 0 (bank-capital-distribution-v1): a dividend above retained earnings.
  'bank:distribution-exceeds-retained-earnings',
] as const;
export type BankRefusalReason = (typeof BANK_REFUSAL_REASONS)[number];

/** `w4.banking.regulator`: the outside central bank's parameters (D1, research A §5.3). */
export type BankRegulatorTerms = {
  readonly version: typeof BANK_REGULATOR_VERSION;
  /** `R_min`: reserves over demand plus term deposits. */
  readonly reserveRequirementBps: number;
  /** `CAR_min`: equity over risk-weighted assets below which no risk asset is added. */
  readonly minimumCapitalRatioBps: number;
  /** `CAR_res`: the month-end reading below which the upper supervisor files for resolution. */
  readonly resolutionCapitalRatioBps: number;
  readonly loanPrimeRateOneYearBps: number;
  readonly loanPrimeRateFiveYearBps: number;
  /** Risk weight per asset kind, in basis points of the asset's book value. */
  readonly riskWeightsBps: Readonly<Record<BankRiskAssetKind, number>>;
};

/** One bank chartered at the opening (metro v4: banks A and B). */
export type OpeningCommercialBank = {
  readonly bankId: string;
  readonly name: string;
  readonly headOfficePlaceId: string;
  readonly paidInCapitalCents: Cents;
  readonly officerIds: readonly string[];
};

/** `w4.bank`: objective charter conditions; registration involves no one's discretion (D3). */
export type CommercialBankCharterTerms = {
  readonly version: typeof LOCAL_COMMERCIAL_BANK_VERSION;
  readonly minimumPaidInCapitalCents: Cents;
  /** Premises types a bank may operate from (definition data, not a business whitelist). */
  readonly eligiblePremisesTypes: readonly string[];
  /** Publication lag of the monthly balance-sheet summary, in months (D4: one). */
  readonly sheetLagMonths: number;
  readonly openingBanks?: readonly OpeningCommercialBank[];
};

export type BankDepositAccount = {
  readonly accountId: string;
  readonly bankId: string;
  readonly holderId: string;
  readonly balanceCents: Cents;
  readonly openedAt: number;
};

export type BankTermDeposit = {
  readonly termId: string;
  readonly bankId: string;
  readonly holderId: string;
  readonly principalCents: Cents;
  readonly rateBps: number;
  readonly openedAt: number;
  readonly maturesAt: number;
};

export type BankLoan = {
  readonly loanId: string;
  readonly bankId: string;
  readonly borrowerId: string;
  readonly kind: 'loan' | 'mortgage';
  readonly principalCents: Cents;
  readonly outstandingCents: Cents;
  readonly rateBps: number;
  readonly issuedAt: number;
  readonly maturesAt: number;
  /** BA3: an insider loan is a public fact and ranks subordinated in insolvency. */
  readonly insider: boolean;
  readonly collateralRef?: string;
};

export type BankBondPosition = {
  readonly bondId: string;
  readonly bankId: string;
  readonly faceCents: Cents;
};

export type InterbankPosition = {
  readonly positionId: string;
  readonly lenderBankId: string;
  readonly borrowerBankId: string;
  readonly principalCents: Cents;
  readonly rateBps: number;
  readonly openedAt: number;
  readonly maturesAt: number;
};

/** One bank's ledger aggregate root. Equity is derived from it, never stored as a business variable. */
export type CommercialBankLedger = {
  readonly version: typeof LOCAL_COMMERCIAL_BANK_VERSION;
  readonly bankId: string;
  readonly deposits: Readonly<Record<string, BankDepositAccount>>;
  readonly termDeposits: Readonly<Record<string, BankTermDeposit>>;
  readonly loans: Readonly<Record<string, BankLoan>>;
  readonly bonds: Readonly<Record<string, BankBondPosition>>;
  readonly interbank: Readonly<Record<string, InterbankPosition>>;
  readonly lenderOfLastResortCents: Cents;
  readonly otherAssetsCents: Cents;
  /** Sub-cent interest remainders carried by `cumulativeAllocation` (D2). */
  readonly accrualRemainders?: Readonly<Record<string, number>>;
};

/**
 * The BC2 reading of one bank: assets on the left equal liabilities plus equity on the right.
 * `reservesCents` is the balance of `bank:<bankId>` read from the world, never a copy here.
 */
export type BankBalanceSheet = {
  readonly bankId: string;
  readonly reservesCents: Cents;
  readonly loansCents: Cents;
  readonly bondsCents: Cents;
  readonly interbankAssetsCents: Cents;
  readonly otherAssetsCents: Cents;
  readonly demandDepositsCents: Cents;
  readonly termDepositsCents: Cents;
  readonly lenderOfLastResortCents: Cents;
  readonly interbankLiabilitiesCents: Cents;
  readonly equityCents: number;
};

/** One line of a balanced bank entry: debit positive, credit negative; a fact's lines sum to zero. */
export type BankLedgerLine = {
  readonly account: BankLedgerAccount;
  readonly amountCents: number;
};

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** Throws `invalid-bank-regulator-terms:<detail>`. */
export function assertBankRegulatorTerms(terms: BankRegulatorTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-bank-regulator-terms:shape');
  if (terms.version !== BANK_REGULATOR_VERSION)
    throw new Error('invalid-bank-regulator-terms:version');
  for (const [field, value] of [
    ['reserve', terms.reserveRequirementBps],
    ['capital', terms.minimumCapitalRatioBps],
    ['resolution', terms.resolutionCapitalRatioBps],
  ] as const)
    if (!isBps(value)) throw new Error(`invalid-bank-regulator-terms:${field}`);
  if (terms.resolutionCapitalRatioBps >= terms.minimumCapitalRatioBps)
    throw new Error('invalid-bank-regulator-terms:resolution-below-capital');
  if (!isRateBps(terms.loanPrimeRateOneYearBps) || !isRateBps(terms.loanPrimeRateFiveYearBps))
    throw new Error('invalid-bank-regulator-terms:lpr');
  if (!isRecord(terms.riskWeightsBps)) throw new Error('invalid-bank-regulator-terms:weights');
  for (const key of Object.keys(terms.riskWeightsBps))
    if (!(BANK_RISK_ASSET_KINDS as readonly string[]).includes(key))
      throw new Error(`invalid-bank-regulator-terms:weight-kind:${key}`);
  for (const kind of BANK_RISK_ASSET_KINDS)
    if (!isRateBps(terms.riskWeightsBps[kind]))
      throw new Error(`invalid-bank-regulator-terms:weight:${kind}`);
}

/** Throws `invalid-bank-charter-terms:<detail>`. */
export function assertCommercialBankCharterTerms(terms: CommercialBankCharterTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-bank-charter-terms:shape');
  if (terms.version !== LOCAL_COMMERCIAL_BANK_VERSION)
    throw new Error('invalid-bank-charter-terms:version');
  if (!isCents(terms.minimumPaidInCapitalCents) || terms.minimumPaidInCapitalCents <= 0)
    throw new Error('invalid-bank-charter-terms:capital');
  if (!isNameList(terms.eligiblePremisesTypes) || terms.eligiblePremisesTypes.length === 0)
    throw new Error('invalid-bank-charter-terms:premises');
  if (!Number.isSafeInteger(terms.sheetLagMonths) || terms.sheetLagMonths < 1)
    throw new Error('invalid-bank-charter-terms:sheet-lag');
  if (terms.openingBanks !== undefined) {
    if (!isList(terms.openingBanks)) throw new Error('invalid-bank-charter-terms:opening');
    const ids = new Set<string>();
    for (const bank of terms.openingBanks) {
      if (!isRecord(bank) || !isName(bank.bankId) || ids.has(bank.bankId))
        throw new Error('invalid-bank-charter-terms:opening-bank');
      ids.add(bank.bankId);
      if (!isName(bank.name) || !isName(bank.headOfficePlaceId))
        throw new Error(`invalid-bank-charter-terms:opening-bank:${bank.bankId}`);
      if (
        !isCents(bank.paidInCapitalCents) ||
        bank.paidInCapitalCents < terms.minimumPaidInCapitalCents
      )
        throw new Error(`invalid-bank-charter-terms:opening-capital:${bank.bankId}`);
      if (!isNameList(bank.officerIds))
        throw new Error(`invalid-bank-charter-terms:opening-officers:${bank.bankId}`);
    }
  }
}

/** Throws `invalid-bank-ledger-entry:<detail>` unless the lines are integer cents summing to zero (BC2). */
export function assertBalancedBankEntry(lines: readonly BankLedgerLine[]): void {
  if (!isList(lines) || lines.length === 0) throw new Error('invalid-bank-ledger-entry:lines');
  for (const line of lines) {
    if (!isRecord(line) || !(BANK_LEDGER_ACCOUNTS as readonly string[]).includes(line.account))
      throw new Error('invalid-bank-ledger-entry:account');
    if (!isSignedCents(line.amountCents)) throw new Error('invalid-bank-ledger-entry:cents');
  }
  if (sum(lines.map((line) => line.amountCents)) !== 0)
    throw new Error('invalid-bank-ledger-entry:unbalanced');
}

/** Throws `invalid-bank-balance-sheet:<detail>` unless the BC2 identity holds to the cent. */
export function assertBankBalanceSheet(sheet: BankBalanceSheet): void {
  if (!isRecord(sheet) || !isName(sheet.bankId))
    throw new Error('invalid-bank-balance-sheet:shape');
  const assets = [
    sheet.reservesCents,
    sheet.loansCents,
    sheet.bondsCents,
    sheet.interbankAssetsCents,
    sheet.otherAssetsCents,
  ];
  const liabilities = [
    sheet.demandDepositsCents,
    sheet.termDepositsCents,
    sheet.lenderOfLastResortCents,
    sheet.interbankLiabilitiesCents,
  ];
  if (![...assets, ...liabilities].every(isCents))
    throw new Error('invalid-bank-balance-sheet:cents');
  if (!isSignedCents(sheet.equityCents)) throw new Error('invalid-bank-balance-sheet:equity');
  if (sum(assets) !== sum(liabilities) + sheet.equityCents)
    throw new Error('invalid-bank-balance-sheet:bc2');
}

/** Throws `invalid-bank-deposit-account:<detail>`. */
export function assertBankDepositAccount(account: BankDepositAccount): void {
  if (!isRecord(account)) throw new Error('invalid-bank-deposit-account:shape');
  if (!isName(account.accountId) || !isName(account.bankId) || !isName(account.holderId))
    throw new Error('invalid-bank-deposit-account:identity');
  // BA2: a bank never holds an account in itself.
  if (account.holderId === account.bankId) throw new Error('invalid-bank-deposit-account:self');
  if (!isCents(account.balanceCents)) throw new Error('invalid-bank-deposit-account:balance');
  if (!isTime(account.openedAt)) throw new Error('invalid-bank-deposit-account:opened-at');
}

/** Throws `invalid-bank-loan:<detail>`. */
export function assertBankLoan(loan: BankLoan): void {
  if (!isRecord(loan)) throw new Error('invalid-bank-loan:shape');
  if (!isName(loan.loanId) || !isName(loan.bankId) || !isName(loan.borrowerId))
    throw new Error('invalid-bank-loan:identity');
  if (loan.borrowerId === loan.bankId) throw new Error('invalid-bank-loan:self');
  if (loan.kind !== 'loan' && loan.kind !== 'mortgage') throw new Error('invalid-bank-loan:kind');
  if (!isCents(loan.principalCents) || loan.principalCents <= 0)
    throw new Error('invalid-bank-loan:principal');
  if (!isCents(loan.outstandingCents)) throw new Error('invalid-bank-loan:outstanding');
  if (!isRateBps(loan.rateBps)) throw new Error('invalid-bank-loan:rate');
  if (!isTime(loan.issuedAt) || !isTime(loan.maturesAt) || loan.maturesAt <= loan.issuedAt)
    throw new Error('invalid-bank-loan:term');
  if (typeof loan.insider !== 'boolean') throw new Error('invalid-bank-loan:insider');
}
