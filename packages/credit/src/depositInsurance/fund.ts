/**
 * `deposit-insurance-v1`: the outside fund's arithmetic (W4 block Ⅰ, RFC W4 §1 D6).
 *
 * The premium is the annual rate over insured deposits, charged monthly (thirty-day months) and
 * rounded up so the fund is never short by a remainder. A payout is at most the coverage limit per
 * depositor per bank; the fund then stands in each paid depositor's rank for exactly what it paid.
 */
import type { CommercialBankLedger } from '../commercialBank/contracts';
import { insuredDepositsByHolder } from '../commercialBank/ledger';

/** The insured deposits of one bank (Σ per-holder capped balances). */
export function insuredDepositsCents(
  ledger: CommercialBankLedger,
  coverageLimitCents: number,
): number {
  return Object.values(insuredDepositsByHolder(ledger, coverageLimitCents)).reduce(
    (sum, value) => sum + value,
    0,
  );
}

/** One month's premium (a twelfth of the annual rate), rounded up to the cent. */
export function monthlyDepositInsurancePremiumCents(
  insuredCents: number,
  annualPremiumBps: number,
): number {
  const numerator = BigInt(insuredCents) * BigInt(annualPremiumBps);
  const denominator = 120_000n;
  return Number((numerator + denominator - 1n) / denominator);
}

/** The payout plan of a liquidation: each holder's insured amount, in holder order. */
export function depositInsurancePayoutPlan(
  ledger: CommercialBankLedger,
  coverageLimitCents: number,
): readonly { readonly holderId: string; readonly amountCents: number }[] {
  const insured = insuredDepositsByHolder(ledger, coverageLimitCents);
  return Object.keys(insured)
    .sort()
    .filter((holderId) => insured[holderId]! > 0)
    .map((holderId) => ({ holderId, amountCents: insured[holderId]! }));
}
