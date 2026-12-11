/**
 * `deposit-insurance-v1` at the world boundary (W4 block Ⅰ, RFC W4 §1 D6).
 *
 * The monthly premium on insured deposits leaves the town for the outside fund (a financial-
 * account outflow, BoP v4); the payout and the fund's subrogation are part of a payout
 * liquidation (`bankResolution.ts`). A vault that cannot pay the premium pays nothing that month:
 * the shortfall is a fact the next sheet shows, never a debt the code invents.
 */
import {
  insuredDepositsCents,
  monthlyDepositInsurancePremiumCents,
  type DepositInsuranceTerms,
} from '@aivilization/credit';
import type { WorldProjection } from '../projection';
import {
  bankPeriodOf,
  centsTransaction,
  DEPOSIT_INSURANCE_FUND_PARTY_ID,
  outsideAccount,
  reserveAccount,
  w4BankingStateOf,
} from './banking';
import type { eventBuilder } from './custody';

/** The premium facts at one month boundary, one per active bank with insured deposits. */
export function depositInsurancePremiumFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly boundary: number;
    readonly terms: DepositInsuranceTerms;
    readonly commandId: string;
  },
): number {
  let count = 0;
  const banks = w4BankingStateOf(projection).banks;
  for (const bankId of Object.keys(banks).sort()) {
    const bank = banks[bankId]!;
    if (bank.status !== 'active') continue;
    const insured = insuredDepositsCents(bank.ledger, input.terms.coverageLimitCents);
    const premiumCents = monthlyDepositInsurancePremiumCents(insured, input.terms.annualPremiumBps);
    if (premiumCents <= 0 || bank.reservesCents < premiumCents) continue;
    const transaction = centsTransaction(
      `${input.commandId}:premium:${bankId}:${input.boundary}`,
      'deposit-insurance-premium',
      [
        { account: reserveAccount(bankId), cents: -premiumCents },
        { account: outsideAccount(DEPOSIT_INSURANCE_FUND_PARTY_ID), cents: premiumCents },
      ],
    )!;
    builder.push(
      'DepositInsurancePremiumPaid',
      {
        bankId,
        period: bankPeriodOf(input.boundary - 1),
        insuredDepositsCents: insured,
        premiumCents,
        transaction,
        at: input.boundary,
      },
      input.boundary,
    );
    count += 1;
  }
  return count;
}
