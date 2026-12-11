/**
 * `local-commercial-bank-v1`: the charter decision and the founding health checks BK1–BK4
 * (W4 block Ⅰ, RFC W4 §1 D3 and §4).
 *
 * A charter is registered by code on objective conditions only: paid-in capital at the definition
 * minimum, no open insolvency against the founder or the enterprise, and premises of a type the
 * definition lists. Nobody's discretion enters. The health checks read definition data: an error
 * on a metro town, a report on an older one (the caller decides which).
 */
import type {
  BankRegulatorTerms,
  CommercialBankCharterTerms,
  CommercialBankLedger,
} from './contracts';
import type { DepositInsuranceTerms } from '../depositInsurance/contracts';
import type { LiquidityWindowTerms } from '../liquidity/contracts';
import { bankBalanceSheetGap, bankBalanceSheetOf, decideBankRiskAddition } from './ledger';
import { isCents, isName } from './shape';

export type BankCharterDecision =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: string };

/** The objective charter conditions (D3). */
export function decideBankCharter(input: {
  readonly terms: CommercialBankCharterTerms;
  readonly bankId: string;
  readonly alreadyChartered: boolean;
  readonly capitalCents: number;
  readonly founderCashCents: number;
  readonly founderInOpenInsolvency: boolean;
  readonly premisesType: string | undefined;
  readonly founderControlsPremises: boolean;
}): BankCharterDecision {
  if (!isName(input.bankId)) return { accepted: false, reason: 'bank:charter-payload' };
  if (input.alreadyChartered) return { accepted: false, reason: 'bank:already-chartered' };
  if (!isCents(input.capitalCents) || input.capitalCents < input.terms.minimumPaidInCapitalCents)
    return { accepted: false, reason: 'bank:capital-below-minimum' };
  if (input.founderCashCents < input.capitalCents)
    return { accepted: false, reason: 'bank:capital-not-paid' };
  if (input.founderInOpenInsolvency) return { accepted: false, reason: 'bank:founder-insolvent' };
  if (
    input.premisesType === undefined ||
    !input.terms.eligiblePremisesTypes.includes(input.premisesType)
  )
    return { accepted: false, reason: 'bank:premises-not-eligible' };
  if (!input.founderControlsPremises)
    return { accepted: false, reason: 'bank:premises-not-controlled' };
  return { accepted: true };
}

/** BK2's floor: the annual premium never below the expected payout (default × loss), rounded up. */
export function depositInsurancePremiumFloorBps(
  terms: Pick<DepositInsuranceTerms, 'expectedDefaultBps' | 'lossGivenDefaultBps'>,
): number {
  return Math.ceil((terms.expectedDefaultBps * terms.lossGivenDefaultBps) / 10_000);
}

/** The window's penalty rate: the one-year LPR plus the definition spread (D5). */
export function liquidityPenaltyRateBps(
  regulator: Pick<BankRegulatorTerms, 'loanPrimeRateOneYearBps'>,
  window: Pick<LiquidityWindowTerms, 'penaltySpreadBps'>,
): number {
  return regulator.loanPrimeRateOneYearBps + window.penaltySpreadBps;
}

/**
 * BK1–BK4 over the banking clauses of a definition, as failure details (empty: healthy).
 * BK1 each opening bank meets BC2 and BC3 on its opening ledger (reserves = paid-in capital);
 * BK2 the premium covers the expected payout; BK3 the window is never cheaper than the reference
 * loan rate plus its spread; BK4 a haircut collateral never counts above its reference price.
 */
export function bankingHealthFailures(input: {
  readonly regulator?: BankRegulatorTerms;
  readonly bank?: CommercialBankCharterTerms;
  readonly depositInsurance?: DepositInsuranceTerms;
  readonly liquidity?: LiquidityWindowTerms;
  /** The reference loan rate BK3 compares against; defaults to the one-year LPR. */
  readonly referenceLoanRateBps?: number;
}): string[] {
  const failures: string[] = [];
  const regulator = input.regulator;
  if (regulator !== undefined)
    for (const opening of input.bank?.openingBanks ?? []) {
      const ledger: CommercialBankLedger = {
        version: 'local-commercial-bank-v1',
        bankId: opening.bankId,
        deposits: {},
        termDeposits: {},
        loans: {},
        bonds: {},
        interbank: {},
        lenderOfLastResortCents: 0,
        otherAssetsCents: 0,
      };
      const sheet = bankBalanceSheetOf(ledger, opening.paidInCapitalCents);
      if (bankBalanceSheetGap(sheet) !== 0) failures.push(`BK1:bc2:${opening.bankId}`);
      const risk = decideBankRiskAddition({
        ledgerAfter: ledger,
        reservesAfterCents: opening.paidInCapitalCents,
        regulator,
      });
      if (!risk.accepted) failures.push(`BK1:${risk.reason}:${opening.bankId}`);
    }
  const insurance = input.depositInsurance;
  if (
    insurance !== undefined &&
    insurance.annualPremiumBps < depositInsurancePremiumFloorBps(insurance)
  )
    failures.push('BK2:premium-below-expected-payout');
  const window = input.liquidity;
  if (window !== undefined && regulator !== undefined) {
    const reference = input.referenceLoanRateBps ?? regulator.loanPrimeRateOneYearBps;
    if (liquidityPenaltyRateBps(regulator, window) < reference + window.penaltySpreadBps)
      failures.push('BK3:window-cheaper-than-market');
    for (const [kind, haircut] of Object.entries(window.haircutsBps))
      if (haircut < 0 || haircut >= 10_000) failures.push(`BK4:haircut:${kind}`);
  }
  return failures;
}
