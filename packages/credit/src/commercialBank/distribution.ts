/**
 * `bank-capital-distribution-v1`: a dividend comes out of retained earnings only (W5 block Ⅰ,
 * RFC W5 §7.2, D13).
 *
 * Root cause (Item 27): the W4 dividend went through BC3 alone. A new bank has no loans or bonds and
 * its reserves weigh nothing, so RWA is 0 and the capital floor reads `0 ≥ 0`; with no deposits the
 * reserve floor is 0 too, and the officer paid the whole 2,000,000-yuan paid-in capital to
 * themself. The guard checks, in order:
 *
 * (a) the dividend is at most retained earnings = equity − paid-in capital, else
 *     `bank:distribution-exceeds-retained-earnings`;
 * (b) the ledger after the dividend still meets both BC3 floors;
 * (c) a bank in resolution, or one with a recorded reserve shortfall it has not cleared, pays none.
 *
 * Reducing capital is only possible by voluntary liquidation. No payout ratio and no new regulator
 * parameter: the definition bytes do not change. Pure, integer cents.
 */
import type { BankRegulatorTerms, CommercialBankLedger } from './contracts';
import { bankBalanceSheetOf, decideBankRiskAddition, meetsReserveFloor } from './ledger';

export type BankDistributionRefusal =
  | 'bank:distribution-exceeds-retained-earnings'
  | 'bank:reserve-floor'
  | 'bank:capital-floor'
  | 'bank:in-resolution';

export type BankDistributionDecision =
  | { readonly accepted: true; readonly retainedEarningsCents: number }
  | {
      readonly accepted: false;
      readonly reason: BankDistributionRefusal;
      readonly retainedEarningsCents: number;
    };

/** Equity above paid-in capital (negative after losses): the only distributable amount. */
export function bankRetainedEarningsCents(
  ledger: CommercialBankLedger,
  reservesCents: number,
  paidInCapitalCents: number,
): number {
  return bankBalanceSheetOf(ledger, reservesCents).equityCents - paidInCapitalCents;
}

/** What a dividend may pay right now: retained earnings, never below zero. */
export function bankDistributableCents(
  ledger: CommercialBankLedger,
  reservesCents: number,
  paidInCapitalCents: number,
): number {
  return Math.max(0, bankRetainedEarningsCents(ledger, reservesCents, paidInCapitalCents));
}

export function decideBankDistribution(input: {
  readonly ledger: CommercialBankLedger;
  readonly reservesCents: number;
  readonly paidInCapitalCents: number;
  readonly amountCents: number;
  readonly regulator: BankRegulatorTerms;
  readonly inResolution: boolean;
  readonly shortfallRecorded: boolean;
}): BankDistributionDecision {
  const retainedEarningsCents = bankRetainedEarningsCents(
    input.ledger,
    input.reservesCents,
    input.paidInCapitalCents,
  );
  const refuse = (reason: BankDistributionRefusal): BankDistributionDecision => ({
    accepted: false,
    reason,
    retainedEarningsCents,
  });
  if (input.amountCents > retainedEarningsCents)
    return refuse('bank:distribution-exceeds-retained-earnings');
  const risk = decideBankRiskAddition({
    ledgerAfter: input.ledger,
    reservesAfterCents: input.reservesCents - input.amountCents,
    regulator: input.regulator,
  });
  if (!risk.accepted) return refuse(risk.reason);
  if (input.inResolution) return refuse('bank:in-resolution');
  if (
    input.shortfallRecorded &&
    !meetsReserveFloor(input.ledger, input.reservesCents, input.regulator)
  )
    return refuse('bank:reserve-floor');
  return { accepted: true, retainedEarningsCents };
}
