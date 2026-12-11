import { describe, expect, test } from 'vitest';
import {
  allocatePriorityWaterfallV2,
  bankDepositAccountIdOf,
  bankPayoutWaterfall,
  bankResolutionTriggerOf,
  decideLiquidityDraw,
  decidePledgeEnforcement,
  decidePurchaseAndAssumption,
  depositInsurancePayoutPlan,
  emptyCommercialBankLedger,
  encumberedInstruments,
  haircutValueCents,
  insuredDepositsCents,
  liquidityInterestCents,
  monthlyDepositInsurancePremiumCents,
  waterfallV2RespectsPriority,
  withDepositAccountOpened,
  withDepositDelta,
  withLoanIssued,
  type BankRegulatorTerms,
  type CommercialBankLedger,
  type WaterfallClaimV2,
} from '../index';

const REGULATOR: BankRegulatorTerms = {
  version: 'bank-regulator-v1',
  reserveRequirementBps: 620,
  minimumCapitalRatioBps: 1_050,
  resolutionCapitalRatioBps: 400,
  loanPrimeRateOneYearBps: 300,
  loanPrimeRateFiveYearBps: 350,
  riskWeightsBps: {
    loan: 10_000,
    mortgage: 5_000,
    'public-bond': 0,
    interbank: 2_000,
    reserves: 0,
  },
};

function deposit(ledger: CommercialBankLedger, holderId: string, cents: number) {
  const accountId = bankDepositAccountIdOf(ledger.bankId, holderId);
  const opened =
    ledger.deposits[accountId] === undefined
      ? withDepositAccountOpened(ledger, {
          accountId,
          bankId: ledger.bankId,
          holderId,
          openedAt: 0,
        })
      : ledger;
  return withDepositDelta(opened, accountId, cents);
}

const mortgage = (loanId: string, cents: number, maturesAt = 1_000) => ({
  loanId,
  bankId: 'b',
  borrowerId: 'r',
  kind: 'mortgage' as const,
  principalCents: cents,
  outstandingCents: cents,
  rateBps: 400,
  issuedAt: 0,
  maturesAt,
  insider: false,
});

describe('bank resolution (D7, BC5)', () => {
  test('the supervisor triggers: negative equity, then the resolution line', () => {
    const ledger = withLoanIssued(deposit(emptyCommercialBankLedger('b'), 'a', 10_000), {
      ...mortgage('l', 10_000),
      kind: 'loan',
    });
    expect(bankResolutionTriggerOf({ ledger, reservesCents: 1_000, regulator: REGULATOR })).toBe(
      undefined,
    );
    expect(bankResolutionTriggerOf({ ledger, reservesCents: 300, regulator: REGULATOR })).toBe(
      'capital-below-resolution-line',
    );
    const broke = withLoanIssued(deposit(emptyCommercialBankLedger('b'), 'a', 10_000), {
      ...mortgage('l', 5_000),
      kind: 'loan',
    });
    expect(
      bankResolutionTriggerOf({ ledger: broke, reservesCents: 1_000, regulator: REGULATOR }),
    ).toBe('negative-equity');
  });

  test('purchase and assumption: subsidy = gap − bid, at least cost, never with a draw open', () => {
    const failed = withLoanIssued(
      deposit(deposit(emptyCommercialBankLedger('b'), 'a', 6_000), 'c', 4_000),
      {
        ...mortgage('l', 3_000),
        kind: 'loan',
      },
    );
    const quote = decidePurchaseAndAssumption({
      failedLedger: failed,
      failedReservesCents: 2_000,
      bidCents: 1_000,
      coverageLimitCents: 10_000,
    });
    expect(quote).toEqual({
      accepted: true,
      quote: { gapCents: 5_000, subsidyCents: 4_000, payoutCostCents: 8_000 },
    });
    expect(
      decidePurchaseAndAssumption({
        failedLedger: failed,
        failedReservesCents: 2_000,
        bidCents: 5_001,
        coverageLimitCents: 10_000,
      }),
    ).toMatchObject({ reason: 'bank-resolution:bid-above-gap' });
    // A low cap makes the payout cheaper for the fund than covering the whole gap.
    expect(
      decidePurchaseAndAssumption({
        failedLedger: failed,
        failedReservesCents: 2_000,
        bidCents: 0,
        coverageLimitCents: 1_000,
      }),
    ).toMatchObject({ reason: 'bank-resolution:not-least-cost' });
    expect(
      decidePurchaseAndAssumption({
        failedLedger: failed,
        failedReservesCents: 9_000,
        bidCents: 0,
      }),
    ).toMatchObject({ reason: 'bank-resolution:no-shortfall' });
    expect(
      decidePurchaseAndAssumption({
        failedLedger: { ...failed, lenderOfLastResortCents: 1 },
        failedReservesCents: 2_000,
        bidCents: 0,
        coverageLimitCents: 10_000,
      }),
    ).toMatchObject({ reason: 'bank-resolution:window-draw-open' });
    expect(
      decidePurchaseAndAssumption({
        failedLedger: failed,
        failedReservesCents: 2_000,
        bidCents: -1,
      }),
    ).toMatchObject({ reason: 'bank-resolution:bid' });
  });

  test('payout liquidation: insured up to the cap, the fund beside the depositors, Σ = vault exactly', () => {
    const ledger = deposit(deposit(emptyCommercialBankLedger('b'), 'a', 15_000), 'c', 3_000);
    expect(insuredDepositsCents(ledger, 10_000)).toBe(13_000);
    const plan = depositInsurancePayoutPlan(ledger, 10_000);
    expect(plan).toEqual([
      { holderId: 'a', amountCents: 10_000 },
      { holderId: 'c', amountCents: 3_000 },
    ]);
    const divided = bankPayoutWaterfall({
      reservesCents: 7_001,
      depositorClaims: { a: 5_000 },
      fundClaims: { a: 10_000, c: 3_000 },
      ordinaryClaims: { lender: 500 },
      equityHolders: { owner: 1 },
      fundId: 'fund',
    });
    const paid = divided.waterfall.lines.reduce((sum, line) => sum + line.amountCents, 0);
    expect(paid + divided.waterfall.residualCents).toBe(7_001);
    expect(divided.waterfall.lines.every((line) => line.tier === 'depositors')).toBe(true);
    expect(divided.equityLines).toEqual([]);
    const rich = bankPayoutWaterfall({
      reservesCents: 20_000,
      depositorClaims: { a: 5_000 },
      fundClaims: {},
      ordinaryClaims: { lender: 500 },
      equityHolders: { owner: 2, partner: 1 },
      fundId: 'fund',
    });
    expect(rich.equityLines).toEqual([
      { partyId: 'owner', amountCents: 9_666 },
      { partyId: 'partner', amountCents: 4_834 },
    ]);
    expect(monthlyDepositInsurancePremiumCents(13_000, 25)).toBe(
      Math.ceil((13_000 * 25) / 120_000),
    );
  });

  test('the v2 waterfall: depositors after tax and before ordinary; secured only to its realisation', () => {
    const claims: WaterfallClaimV2[] = [
      { claimId: 'w', creditorId: 'cook', tier: 'wages', amountCents: 300 },
      { claimId: 't', creditorId: 'treasury', tier: 'tax', amountCents: 200 },
      { claimId: 'd', creditorId: 'saver', tier: 'depositors', amountCents: 500 },
      { claimId: 'o', creditorId: 'supplier', tier: 'ordinary', amountCents: 400 },
      {
        claimId: 's',
        creditorId: 'lender',
        tier: 'secured',
        amountCents: 1_000,
        collateralRecoveryCents: 600,
      },
    ];
    const result = allocatePriorityWaterfallV2({ budgetCents: 1_500, claims });
    expect(result.priorityVersion).toBe('v2');
    expect(result.paidCents + result.residualCents).toBe(1_500);
    const byTier = (tier: string) =>
      result.lines
        .filter((line) => line.tier === tier)
        .reduce((sum, line) => sum + line.amountCents, 0);
    expect([
      byTier('secured'),
      byTier('wages'),
      byTier('tax'),
      byTier('depositors'),
      byTier('ordinary'),
    ]).toEqual([600, 300, 200, 400, 0]);
    expect(waterfallV2RespectsPriority(claims, result)).toBe(true);
    expect(
      waterfallV2RespectsPriority(claims, {
        ...result,
        lines: [
          ...result.lines,
          { claimId: 'o', creditorId: 'supplier', tier: 'ordinary', amountCents: 1 },
        ],
      }),
    ).toBe(false);
    expect(() => allocatePriorityWaterfallV2({ budgetCents: -1, claims })).toThrow();
  });
});

describe('the liquidity window (D5)', () => {
  const WINDOW = {
    version: 'bank-liquidity-v1',
    penaltySpreadBps: 100,
    maximumTermMs: 7 * 86_400_000,
    haircutsBps: { 'public-bond': 500, 'performing-mortgage': 3_000 },
  } as const;
  const ledger = withLoanIssued(emptyCommercialBankLedger('b'), mortgage('m', 4_000));
  const draw = (
    amountCents: number,
    extra: Partial<Parameters<typeof decideLiquidityDraw>[0]> = {},
  ) =>
    decideLiquidityDraw({
      terms: WINDOW,
      regulator: REGULATOR,
      ledger,
      facilities: {},
      facilityId: 'f',
      amountCents,
      collateral: [{ kind: 'performing-mortgage', instrumentId: 'm' }],
      termDays: 3,
      at: 0,
      ...extra,
    });

  test('up to the haircut value, at LPR + spread, for at most the term', () => {
    expect(
      haircutValueCents({ kind: 'performing-mortgage', referenceValueCents: 4_000 }, WINDOW),
    ).toBe(2_800);
    const ok = draw(2_800);
    expect(ok).toMatchObject({ accepted: true, lendableCents: 2_800 });
    if (!ok.accepted) throw new Error('draw');
    expect(ok.facility.penaltyRateBps).toBe(400);
    expect(liquidityInterestCents(ok.facility, 1)).toBe(Math.ceil((2_800 * 400) / 3_650_000));
    expect(draw(2_801)).toMatchObject({ reason: 'liquidity:above-collateral-value' });
    expect(draw(1, { termDays: 8 })).toMatchObject({ reason: 'liquidity:term-above-maximum' });
    expect(draw(1, { collateral: [] })).toMatchObject({ reason: 'liquidity:no-collateral' });
    expect(draw(1, { collateral: [{ kind: 'shares', instrumentId: 'm' }] })).toMatchObject({
      reason: 'liquidity:collateral-kind',
    });
    expect(draw(1, { collateral: [{ kind: 'public-bond', instrumentId: 'none' }] })).toMatchObject({
      reason: 'liquidity:collateral-not-eligible:none',
    });
    expect(draw(1, { facilities: { f: ok.facility } })).toMatchObject({
      reason: 'liquidity:duplicate-facility',
    });
    expect(draw(1, { facilities: { g: ok.facility } })).toMatchObject({
      reason: 'liquidity:collateral-encumbered:m',
    });
    expect(encumberedInstruments({ g: { ...ok.facility, status: 'repaid' } }).size).toBe(0);
    expect(draw(0)).toMatchObject({ reason: 'liquidity:amount' });
    // A matured mortgage is no longer performing collateral.
    expect(draw(1, { at: 2_000 })).toMatchObject({ reason: 'liquidity:collateral-not-eligible:m' });
  });
});

describe('pledge enforcement (D9)', () => {
  const TERMS = {
    version: 'pledge-enforcement-v1',
    methods: ['automatic-transfer'],
    graceDays: 1,
  } as const;
  const base = {
    terms: TERMS,
    pledgeActive: true,
    securedPartyId: 'lender',
    actorId: 'lender',
    method: 'automatic-transfer',
    defaultedAt: 0,
    pledgorUnderStay: false,
    at: 86_400_000,
  };
  test('the secured party after the grace days, never under the stay', () => {
    expect(decidePledgeEnforcement(base)).toEqual({ accepted: true });
    expect(decidePledgeEnforcement({ ...base, pledgorUnderStay: true })).toMatchObject({
      reason: 'pledge:insolvency-stay',
    });
    expect(decidePledgeEnforcement({ ...base, actorId: 'other' })).toMatchObject({
      reason: 'pledge:not-secured-party',
    });
    expect(decidePledgeEnforcement({ ...base, defaultedAt: undefined })).toMatchObject({
      reason: 'pledge:no-default-fact',
    });
    expect(decidePledgeEnforcement({ ...base, pledgeActive: false })).toMatchObject({
      reason: 'pledge:no-default-fact',
    });
    expect(decidePledgeEnforcement({ ...base, method: 'judicial-auction' })).toMatchObject({
      reason: 'pledge:method-not-in-contract',
    });
    expect(decidePledgeEnforcement({ ...base, at: 1 })).toMatchObject({
      reason: 'pledge:grace-period',
    });
  });
});
