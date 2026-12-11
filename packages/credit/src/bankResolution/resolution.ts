/**
 * `bank-resolution-v1`: the resolution decisions (W4 block Ⅰ, RFC W4 §1 D7).
 *
 * - The supervisor's objective triggers read the month-end ledger: negative equity, or a capital
 *   ratio below `CAR_res` (a defaulted window draw is the third trigger, decided by the window).
 * - Purchase and assumption: the acquiring bank takes every deposit and every asset of the failed
 *   bank and absorbs `bidCents` of the shortfall; the fund covers the rest of the gap. The
 *   least-cost test admits the bid only when that cover is not above the fund's estimated loss in
 *   a payout liquidation (its insured payout minus its pro-rata recovery in the depositor tier).
 * - Payout liquidation: the fund pays every insured depositor up to the limit, stands in their rank
 *   for what it paid, and the failed bank's reserves are divided by the v2 waterfall.
 *
 * No branch mints: Σ receipts = reserves distributed + fund payout, with no remainder (BC5).
 */
import type { BankRegulatorTerms, CommercialBankLedger } from '../commercialBank/contracts';
import {
  bankBalanceSheetOf,
  bankCapitalRatioBps,
  depositsByHolder,
} from '../commercialBank/ledger';
import { insuredDepositsCents } from '../depositInsurance/fund';
import {
  allocatePriorityWaterfallV2,
  type WaterfallClaimV2,
  type WaterfallResultV2,
} from '../insolvency/distribution';
import type { BankResolutionTrigger } from './contracts';

/** The supervisor's month-end trigger, or undefined when the bank is above the resolution line. */
export function bankResolutionTriggerOf(input: {
  readonly ledger: CommercialBankLedger;
  readonly reservesCents: number;
  readonly regulator: BankRegulatorTerms;
}): BankResolutionTrigger | undefined {
  const sheet = bankBalanceSheetOf(input.ledger, input.reservesCents);
  if (sheet.equityCents < 0) return 'negative-equity';
  const ratio = bankCapitalRatioBps(input.ledger, input.reservesCents, input.regulator);
  if (ratio !== undefined && ratio < input.regulator.resolutionCapitalRatioBps)
    return 'capital-below-resolution-line';
  return undefined;
}

export type PurchaseAndAssumptionQuote = {
  /** Deposits minus the reserves and loans handed over (the hole the acquirer steps into). */
  readonly gapCents: number;
  /** What the fund pays the acquirer: the gap less the acquirer's bid. */
  readonly subsidyCents: number;
  /** The fund's estimated loss in a payout liquidation (the least-cost bound). */
  readonly payoutCostCents: number;
};

export type PurchaseAndAssumptionDecision =
  | { readonly accepted: true; readonly quote: PurchaseAndAssumptionQuote }
  | { readonly accepted: false; readonly reason: string };

/** Quote and decide a P&A bid against the failed bank's committed ledger. */
export function decidePurchaseAndAssumption(input: {
  readonly failedLedger: CommercialBankLedger;
  readonly failedReservesCents: number;
  readonly bidCents: number;
  /** Absent: no fund (deposit insurance off); the acquirer must then absorb the whole gap. */
  readonly coverageLimitCents?: number;
}): PurchaseAndAssumptionDecision {
  if (!Number.isSafeInteger(input.bidCents) || input.bidCents < 0)
    return { accepted: false, reason: 'bank-resolution:bid' };
  const sheet = bankBalanceSheetOf(input.failedLedger, input.failedReservesCents);
  if (sheet.lenderOfLastResortCents > 0)
    return { accepted: false, reason: 'bank-resolution:window-draw-open' };
  const depositsCents = sheet.demandDepositsCents + sheet.termDepositsCents;
  const handedOver =
    Math.max(0, sheet.reservesCents) +
    sheet.loansCents +
    sheet.bondsCents +
    sheet.interbankAssetsCents;
  const gapCents = depositsCents - handedOver;
  if (gapCents < 0) return { accepted: false, reason: 'bank-resolution:no-shortfall' };
  if (input.bidCents > gapCents)
    return { accepted: false, reason: 'bank-resolution:bid-above-gap' };
  const subsidyCents = gapCents - input.bidCents;
  const insured =
    input.coverageLimitCents === undefined
      ? 0
      : insuredDepositsCents(input.failedLedger, input.coverageLimitCents);
  const recovery =
    depositsCents === 0
      ? 0
      : Number(
          (BigInt(Math.max(0, sheet.reservesCents)) * BigInt(insured)) / BigInt(depositsCents),
        );
  const payoutCostCents = Math.max(0, insured - recovery);
  if (subsidyCents > payoutCostCents)
    return { accepted: false, reason: 'bank-resolution:not-least-cost' };
  return { accepted: true, quote: { gapCents, subsidyCents, payoutCostCents } };
}

export type BankPayoutWaterfallInput = {
  /** Reserves available for distribution now. */
  readonly reservesCents: number;
  /** Remaining deposit claims by holder (after any insured payout). */
  readonly depositorClaims: Readonly<Record<string, number>>;
  /** The fund's subrogated claims by depositor (it ranks with the depositors). */
  readonly fundClaims: Readonly<Record<string, number>>;
  /** Ordinary claims (interbank lenders), by creditor. */
  readonly ordinaryClaims: Readonly<Record<string, number>>;
  /** Equity holders' shares in parts per million (the residual's split). */
  readonly equityHolders: Readonly<Record<string, number>>;
  /** The fund's party id in the lines. */
  readonly fundId: string;
};

/**
 * Divide a failed bank's reserves by the v2 order: depositors (with the fund beside them), then
 * ordinary creditors; what is left goes to the equity holders by share. Lines name the party that
 * receives; Σ lines = reserves exactly.
 */
export function bankPayoutWaterfall(input: BankPayoutWaterfallInput): {
  readonly waterfall: WaterfallResultV2;
  readonly equityLines: readonly { readonly partyId: string; readonly amountCents: number }[];
} {
  const claims: WaterfallClaimV2[] = [];
  for (const holderId of Object.keys(input.depositorClaims).sort()) {
    const amountCents = input.depositorClaims[holderId]!;
    if (amountCents > 0)
      claims.push({
        claimId: `deposit:${holderId}`,
        creditorId: holderId,
        tier: 'depositors',
        amountCents,
      });
  }
  for (const holderId of Object.keys(input.fundClaims).sort()) {
    const amountCents = input.fundClaims[holderId]!;
    if (amountCents > 0)
      claims.push({
        claimId: `subrogated:${holderId}`,
        creditorId: input.fundId,
        tier: 'depositors',
        amountCents,
      });
  }
  for (const creditorId of Object.keys(input.ordinaryClaims).sort()) {
    const amountCents = input.ordinaryClaims[creditorId]!;
    if (amountCents > 0)
      claims.push({ claimId: `ordinary:${creditorId}`, creditorId, tier: 'ordinary', amountCents });
  }
  const waterfall = allocatePriorityWaterfallV2({
    budgetCents: Math.max(0, input.reservesCents),
    claims,
  });
  const owners = Object.keys(input.equityHolders)
    .filter((id) => (input.equityHolders[id] ?? 0) > 0)
    .sort();
  const equityLines: { partyId: string; amountCents: number }[] = [];
  if (waterfall.residualCents > 0 && owners.length > 0) {
    const weights = owners.map((id) => input.equityHolders[id]!);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let given = 0;
    owners.forEach((partyId, index) => {
      const share =
        index === owners.length - 1
          ? waterfall.residualCents - given
          : Number((BigInt(waterfall.residualCents) * BigInt(weights[index]!)) / BigInt(total));
      given += share;
      if (share > 0) equityLines.push({ partyId, amountCents: share });
    });
  }
  return { waterfall, equityLines };
}

/** Each holder's remaining deposit claim at a bank (demand plus term). */
export function bankDepositorClaims(
  ledger: CommercialBankLedger,
): Readonly<Record<string, number>> {
  return depositsByHolder(ledger);
}
