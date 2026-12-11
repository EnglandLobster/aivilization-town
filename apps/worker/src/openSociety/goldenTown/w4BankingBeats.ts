/**
 * W4 block Ⅰ's golden-town v5 beats (RFC W4 §9).
 *
 * 开户 → 贷款记存款 → 跨行转账 → 挤兑拒付 → 窗口 → 处置与 P&A → 受保赔付与代位；全程每个提交检查 BC1–BC5.
 *
 * Owned by block Ⅰ: every key the block owns has at least one success beat and one named refusal.
 * `banking/w4BankingReplay.test.ts` runs the script these beats describe (the operation and cadence trace
 * each beat names) and checks that every refusal below is reproduced by name with no commit; the
 * pledge-enforcement and insolvency-v2 beats that need W1 pledges or W3 property are reproduced by
 * the block tests named in their trace.
 */
import type { W4ScenarioBeat } from './w4BeatTypes';

export const W4_BANKING_BEATS: readonly W4ScenarioBeat[] = [
  {
    beat: 'charter-and-deposit',
    feature: 'local-commercial-bank-v1',
    kind: 'success',
    summary: 'A resident charters bank A on objective conditions; cash deposits join the vault.',
    trace: { operation: 'bank.charter', then: 'bank.deposit', m0Change: 0 },
  },
  {
    beat: 'charter-capital-shortfall',
    feature: 'local-commercial-bank-v1',
    kind: 'refusal',
    summary: 'Paid-in capital below the definition minimum is refused by name.',
    refusal: 'bank:capital-below-minimum',
    trace: { operation: 'bank.charter' },
  },
  {
    beat: 'loan-creates-deposit',
    feature: 'local-commercial-bank-v1',
    kind: 'success',
    summary:
      'A loan and a mortgage credit the borrowers’ deposits: M0 is flat, M2 rises by the principal.',
    trace: { operation: 'bank.loan.accept', m0Change: 0, m2ChangeCents: 16_000_000 },
  },
  {
    beat: 'capital-floor',
    feature: 'local-commercial-bank-v1',
    kind: 'refusal',
    summary: 'A loan that would take equity below CAR_min × RWA is refused (BC3).',
    refusal: 'bank:capital-floor',
    trace: { operation: 'bank.loan.accept' },
  },
  {
    beat: 'reserve-floor',
    feature: 'local-commercial-bank-v1',
    kind: 'refusal',
    summary: 'After the run leaves the vault below R_min, a new loan is refused (BC3).',
    refusal: 'bank:reserve-floor',
    trace: { operation: 'bank.loan.accept', after: 'BankReserveShortfallRecorded' },
  },
  {
    beat: 'run-refused-payment',
    feature: 'local-commercial-bank-v1',
    kind: 'success',
    summary:
      'A withdrawal the vault cannot pay commits BankPaymentRefused (a default fact), no mint.',
    trace: { operation: 'bank.withdraw', fact: 'BankPaymentRefused' },
  },
  {
    beat: 'window-draw-and-repay',
    feature: 'bank-liquidity-v1',
    kind: 'success',
    summary:
      'The outside window lends against a performing mortgage at LPR + spread and is repaid.',
    trace: { operation: 'bank.window.draw', then: 'bank.window.repay', penaltyRateBps: 400 },
  },
  {
    beat: 'window-above-collateral',
    feature: 'bank-liquidity-v1',
    kind: 'refusal',
    summary: 'A draw above the haircut collateral value is refused.',
    refusal: 'liquidity:above-collateral-value',
    trace: { operation: 'bank.window.draw' },
  },
  {
    beat: 'window-default-seizure',
    feature: 'bank-liquidity-v1',
    kind: 'success',
    summary:
      'An unpaid draw at maturity: the window seizes the collateral and the supervisor files.',
    trace: {
      cadence: 'liquidity-window-maturity',
      facts: 'LiquidityCollateralSeized+BankResolutionFiled',
    },
  },
  {
    beat: 'premium-and-payout',
    feature: 'deposit-insurance-v1',
    kind: 'success',
    summary:
      'Monthly premiums flow out; a payout liquidation pays insured deposits up to the cap and the fund is subrogated.',
    trace: { cadence: 'deposit-insurance-premium-month-end', fact: 'DepositInsurancePaid' },
  },
  {
    beat: 'insurance-not-defined',
    feature: 'deposit-insurance-v1',
    kind: 'refusal',
    summary: 'Without the insurance clause the status read is refused by name.',
    refusal: 'feature-not-defined',
    trace: { operation: 'bank.insurance.status', test: 'banking/operations.test.ts' },
  },
  {
    beat: 'purchase-and-assumption',
    feature: 'bank-resolution-v1',
    kind: 'success',
    summary:
      'A judge accepts the supervisor’s filing; bank B assumes the book, the fund covering the gap at least cost.',
    trace: { operation: 'bank.resolution.bid', fact: 'BankDepositsAssumed' },
  },
  {
    beat: 'bid-above-gap',
    feature: 'bank-resolution-v1',
    kind: 'refusal',
    summary: 'A bid above the failed bank’s gap is refused.',
    refusal: 'bank-resolution:bid-above-gap',
    trace: { operation: 'bank.resolution.bid' },
  },
  {
    beat: 'pledge-enforced',
    feature: 'pledge-enforcement-v1',
    kind: 'success',
    summary: 'The day-end records the default; the secured party enforces by automatic transfer.',
    trace: { operation: 'pledge.enforce', test: 'banking/pledgeEnforcement.test.ts' },
  },
  {
    beat: 'pledge-no-default',
    feature: 'pledge-enforcement-v1',
    kind: 'refusal',
    summary: 'Enforcement without a committed default fact is refused by name.',
    refusal: 'pledge:no-default-fact',
    trace: { operation: 'pledge.enforce' },
  },
  {
    beat: 'liened-property-in-estate',
    feature: 'insolvency-procedure-v2',
    kind: 'success',
    summary:
      'Under v2 a mortgaged property is listed in the estate, sold, its mortgage settled in the same commit.',
    trace: { operation: 'insolvency.liquidate', test: 'banking/insolvencyV2.test.ts' },
  },
  {
    beat: 'liened-property-v1',
    feature: 'insolvency-procedure-v2',
    kind: 'refusal',
    summary: 'Without v2 the same liened property is refused from the estate (v1 unchanged).',
    refusal: 'insolvency:property-lien-outstanding',
    trace: { operation: 'insolvency.liquidate', test: 'banking/insolvencyV2.test.ts' },
  },
];
