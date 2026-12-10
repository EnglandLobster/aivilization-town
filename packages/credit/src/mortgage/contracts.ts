/**
 * `mortgage-v1`: instalment lending secured by a building or a lease (RFC W3 §4 D10).
 *
 * Any lender (the public bank or a private party) may lend to the right holder against a building
 * or a lease. `premises` rejects a transfer of a pledged right through its lien slot; instalments
 * are collected on cadence; on default the lender may renegotiate or ask the court to enforce
 * through judicial auction (surplus to the owner, shortfall to ordinary claims). An optional
 * margin-call clause cites only the latest committed comparable sale; the code never appraises.
 *
 * Wave 0 freezes the instrument, the states and structural validators only.
 */

export const MORTGAGE_VERSION = 'mortgage-v1' as const;
export type MortgageVersion = typeof MORTGAGE_VERSION;

export const MORTGAGE_STATUSES = ['active', 'delinquent', 'enforced', 'settled'] as const;
export type MortgageStatus = (typeof MORTGAGE_STATUSES)[number];

export type MortgageTerms = {
  readonly version: typeof MORTGAGE_VERSION;
  readonly mortgageId: string;
  readonly lenderId: string;
  readonly borrowerId: string;
  /** The opaque property id `credit` never interprets. */
  readonly collateralId: string;
  readonly principal: number;
  /** The share of the collateral value the borrower must own outright, in basis points. */
  readonly minimumEquityBps: number;
  readonly annualRateBps: number;
  readonly termMonths: number;
  readonly installmentCount: number;
  /** The margin-call clause cites the latest committed comparable sale only. */
  readonly marginCallRequiresComparable: true;
  readonly startedAt: number;
};

/** One scheduled instalment; principal plus interest is the amount due. */
export type MortgageInstallment = {
  readonly mortgageId: string;
  readonly index: number;
  readonly dueAt: number;
  readonly principal: number;
  readonly interest: number;
};

/** The committed reading after a fact. */
export type MortgageReading = {
  readonly mortgageId: string;
  readonly status: MortgageStatus;
  readonly outstandingPrincipal: number;
  readonly paidInstallments: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

/** Throws `invalid-mortgage-terms:<detail>`. */
export function assertMortgageTerms(terms: MortgageTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-mortgage-terms:shape');
  if (terms.version !== MORTGAGE_VERSION) throw new Error('invalid-mortgage-terms:version');
  if (!isName(terms.mortgageId) || !isName(terms.lenderId) || !isName(terms.borrowerId))
    throw new Error('invalid-mortgage-terms:identity');
  if (terms.lenderId === terms.borrowerId) throw new Error('invalid-mortgage-terms:self-lend');
  if (!isName(terms.collateralId)) throw new Error('invalid-mortgage-terms:collateral');
  if (!isAmount(terms.principal) || terms.principal <= 0)
    throw new Error('invalid-mortgage-terms:principal');
  if (!isBps(terms.minimumEquityBps)) throw new Error('invalid-mortgage-terms:equity');
  if (!isBps(terms.annualRateBps)) throw new Error('invalid-mortgage-terms:rate');
  if (!Number.isSafeInteger(terms.termMonths) || terms.termMonths <= 0)
    throw new Error('invalid-mortgage-terms:term');
  if (!Number.isSafeInteger(terms.installmentCount) || terms.installmentCount <= 0)
    throw new Error('invalid-mortgage-terms:installments');
  if (terms.marginCallRequiresComparable !== true)
    throw new Error('invalid-mortgage-terms:margin-call');
  if (!isTime(terms.startedAt)) throw new Error('invalid-mortgage-terms:started-at');
}

/** Throws `invalid-mortgage-installment:<detail>`. */
export function assertMortgageInstallment(installment: MortgageInstallment): void {
  if (!isRecord(installment)) throw new Error('invalid-mortgage-installment:shape');
  if (!isName(installment.mortgageId)) throw new Error('invalid-mortgage-installment:id');
  if (!Number.isSafeInteger(installment.index) || installment.index < 0)
    throw new Error('invalid-mortgage-installment:index');
  if (!isTime(installment.dueAt)) throw new Error('invalid-mortgage-installment:due-at');
  if (!isAmount(installment.principal) || !isAmount(installment.interest))
    throw new Error('invalid-mortgage-installment:amount');
  if (installment.principal + installment.interest <= 0)
    throw new Error('invalid-mortgage-installment:zero');
}
