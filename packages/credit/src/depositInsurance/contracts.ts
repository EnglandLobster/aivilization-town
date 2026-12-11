/**
 * `deposit-insurance-v1`: the outside deposit-insurance fund (W4 Wave 0, RFC W4 §1 D6).
 *
 * The fund is external: a monthly premium on insured deposits leaves the town, a payout in a
 * resolution enters it, capped per depositor per bank, and the fund then stands in the depositors'
 * rank for later recoveries. BK2 keeps the premium at or above the expected payout at the
 * definition's default and loss rates, so the fund is never a tap.
 *
 * Types, version constants and structural validators only.
 */
import type { Cents } from '../commercialBank/contracts';
import { isBps, isCents, isName, isRecord } from '../commercialBank/shape';

export const DEPOSIT_INSURANCE_VERSION = 'deposit-insurance-v1' as const;
export type DepositInsuranceVersion = typeof DEPOSIT_INSURANCE_VERSION;

/** The external fund's boundary account id (financial account, never a town account). */
export const DEPOSIT_INSURANCE_FUND_ID = 'external:deposit-insurance-fund' as const;

/** `w4.depositInsurance`: the fund's external parameters. */
export type DepositInsuranceTerms = {
  readonly version: typeof DEPOSIT_INSURANCE_VERSION;
  /** Per depositor per bank (metro v4: 500 000 yuan). */
  readonly coverageLimitCents: Cents;
  /** Monthly premium over insured deposits, in basis points per year. */
  readonly annualPremiumBps: number;
  /** BK2 inputs: the definition's expected default and loss-given-default rates. */
  readonly expectedDefaultBps: number;
  readonly lossGivenDefaultBps: number;
};

/** One bank's account with the fund: the aggregate root (RFC W4 §4). */
export type DepositInsuranceAccount = {
  readonly version: typeof DEPOSIT_INSURANCE_VERSION;
  readonly bankId: string;
  readonly insuredDepositsCents: Cents;
  readonly premiumsPaidCents: Cents;
  readonly payoutsCents: Cents;
  /** The fund's subrogated claims, by depositor, after a payout. */
  readonly subrogatedClaims: Readonly<Record<string, Cents>>;
};

/** Throws `invalid-deposit-insurance-terms:<detail>`. */
export function assertDepositInsuranceTerms(terms: DepositInsuranceTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-deposit-insurance-terms:shape');
  if (terms.version !== DEPOSIT_INSURANCE_VERSION)
    throw new Error('invalid-deposit-insurance-terms:version');
  if (!isCents(terms.coverageLimitCents) || terms.coverageLimitCents <= 0)
    throw new Error('invalid-deposit-insurance-terms:coverage');
  for (const [field, value] of [
    ['premium', terms.annualPremiumBps],
    ['default', terms.expectedDefaultBps],
    ['loss', terms.lossGivenDefaultBps],
  ] as const)
    if (!isBps(value)) throw new Error(`invalid-deposit-insurance-terms:${field}`);
}

/** Throws `invalid-deposit-insurance-account:<detail>`. */
export function assertDepositInsuranceAccount(account: DepositInsuranceAccount): void {
  if (!isRecord(account)) throw new Error('invalid-deposit-insurance-account:shape');
  if (account.version !== DEPOSIT_INSURANCE_VERSION)
    throw new Error('invalid-deposit-insurance-account:version');
  if (!isName(account.bankId)) throw new Error('invalid-deposit-insurance-account:bank');
  for (const value of [
    account.insuredDepositsCents,
    account.premiumsPaidCents,
    account.payoutsCents,
  ])
    if (!isCents(value)) throw new Error('invalid-deposit-insurance-account:cents');
  if (!isRecord(account.subrogatedClaims))
    throw new Error('invalid-deposit-insurance-account:claims');
  for (const [holderId, cents] of Object.entries(account.subrogatedClaims))
    if (!isName(holderId) || !isCents(cents))
      throw new Error('invalid-deposit-insurance-account:claim');
}
