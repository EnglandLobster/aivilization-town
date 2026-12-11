import { describe, expect, test } from 'vitest';
import {
  accrueDailyInterest,
  assertBankBalanceSheet,
  bankBalanceSheetGap,
  bankBalanceSheetOf,
  bankCapitalRatioBps,
  bankDepositAccountIdOf,
  bankingHealthFailures,
  BANK_INTEREST_DAY_DENOMINATOR,
  decideBankCharter,
  decideBankRiskAddition,
  depositInsurancePremiumFloorBps,
  depositsByHolder,
  emptyCommercialBankLedger,
  insuredDepositsByHolder,
  meetsReserveFloor,
  requiredReservesCents,
  riskWeightedAssetsCents,
  simpleInterestCents,
  withDepositAccountOpened,
  withDepositDelta,
  withInterbankPosition,
  withLenderOfLastResortDelta,
  withLoanDelta,
  withLoanIssued,
  withLoanRemoved,
  withTermDepositClosed,
  withTermDepositOpened,
  withoutInterbankPosition,
  type BankRegulatorTerms,
  type CommercialBankLedger,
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

function withAccount(ledger: CommercialBankLedger, holderId: string, cents: number) {
  const accountId = bankDepositAccountIdOf(ledger.bankId, holderId);
  const opened = withDepositAccountOpened(ledger, {
    accountId,
    bankId: ledger.bankId,
    holderId,
    openedAt: 0,
  });
  return cents === 0 ? opened : withDepositDelta(opened, accountId, cents);
}

const loan = (loanId: string, kind: 'loan' | 'mortgage', cents: number) => ({
  loanId,
  bankId: 'b',
  borrowerId: 'r',
  kind,
  principalCents: cents,
  outstandingCents: cents,
  rateBps: 500,
  issuedAt: 0,
  maturesAt: 10,
  insider: false,
});

describe('commercial bank ledger (BC2, BC3)', () => {
  test('equity is derived and the sheet balances to the cent through every mutation', () => {
    let ledger = withAccount(emptyCommercialBankLedger('b'), 'a', 800);
    ledger = withLoanIssued(ledger, loan('l1', 'loan', 1_200));
    ledger = withDepositDelta(ledger, bankDepositAccountIdOf('b', 'a'), 1_200);
    ledger = withTermDepositOpened(ledger, {
      termId: 't1',
      bankId: 'b',
      holderId: 'a',
      principalCents: 300,
      rateBps: 100,
      openedAt: 0,
      maturesAt: 5,
    });
    ledger = withInterbankPosition(ledger, {
      positionId: 'ib',
      lenderBankId: 'other',
      borrowerBankId: 'b',
      principalCents: 50,
      rateBps: 0,
      openedAt: 0,
      maturesAt: 1,
    });
    ledger = withLenderOfLastResortDelta(ledger, 70);
    const sheet = bankBalanceSheetOf(ledger, 1_000);
    expect(sheet).toMatchObject({
      reservesCents: 1_000,
      loansCents: 1_200,
      demandDepositsCents: 2_000,
      termDepositsCents: 300,
      interbankLiabilitiesCents: 50,
      lenderOfLastResortCents: 70,
      equityCents: 1_000 + 1_200 - 2_000 - 300 - 50 - 70,
    });
    expect(bankBalanceSheetGap(sheet)).toBe(0);
    expect(() =>
      assertBankBalanceSheet({ ...sheet, equityCents: sheet.equityCents }),
    ).not.toThrow();
    // A write-off: loans and equity fall together; nothing else moves (BC5).
    const off = bankBalanceSheetOf(withLoanRemoved(ledger, 'l1'), 1_000);
    expect(off.equityCents).toBe(sheet.equityCents - 1_200);
    expect(off.demandDepositsCents).toBe(sheet.demandDepositsCents);
    expect(bankBalanceSheetGap(off)).toBe(0);
    const closed = withTermDepositClosed(withoutInterbankPosition(ledger, 'ib'), 't1');
    expect(bankBalanceSheetOf(closed, 1_000).termDepositsCents).toBe(0);
    expect(depositsByHolder(ledger)).toEqual({ a: 2_300 });
    expect(insuredDepositsByHolder(ledger, 1_000)).toEqual({ a: 1_000 });
  });

  test('impossible folds are refused by name', () => {
    const ledger = withAccount(emptyCommercialBankLedger('b'), 'a', 10);
    expect(() => withDepositDelta(ledger, bankDepositAccountIdOf('b', 'a'), -11)).toThrow(
      'withdrawal-above-deposit',
    );
    expect(() =>
      withDepositAccountOpened(ledger, { accountId: 'x', bankId: 'b', holderId: 'b', openedAt: 0 }),
    ).toThrow('self-account');
    const lent = withLoanIssued(ledger, loan('l', 'loan', 5));
    expect(() => withLoanDelta(lent, 'l', -6)).toThrow('loan-overpaid');
    expect(withLoanDelta(lent, 'l', -5).loans['l']).toBeUndefined();
    expect(() => withLoanIssued(lent, { ...loan('l2', 'loan', 5), borrowerId: 'b' })).toThrow(
      'self-loan',
    );
    expect(() => withLenderOfLastResortDelta(ledger, -1)).toThrow('llr');
  });

  test('BC3 is exact: the reserve floor and the capital floor refuse at the boundary cent', () => {
    // Deposits 10 000 → R_min asks for 620 exactly.
    const ledger = withAccount(emptyCommercialBankLedger('b'), 'a', 10_000);
    expect(requiredReservesCents(ledger, REGULATOR)).toBe(620);
    expect(meetsReserveFloor(ledger, 620, REGULATOR)).toBe(true);
    expect(meetsReserveFloor(ledger, 619, REGULATOR)).toBe(false);
    expect(
      decideBankRiskAddition({
        ledgerAfter: ledger,
        reservesAfterCents: 619,
        regulator: REGULATOR,
      }),
    ).toEqual({
      accepted: false,
      reason: 'bank:reserve-floor',
    });
    // Equity 1 050 against RWA 10 000 is exactly CAR_min; one more cent of loan breaks it.
    // The loan credited the borrower's deposit, so equity equals the reserves.
    const capital = withLoanIssued(
      withAccount(emptyCommercialBankLedger('b'), 'r', 10_000),
      loan('l', 'loan', 10_000),
    );
    expect(riskWeightedAssetsCents(capital, 1_050, REGULATOR.riskWeightsBps)).toBe(10_000);
    const at = (reserves: number) =>
      decideBankRiskAddition({
        ledgerAfter: capital,
        reservesAfterCents: reserves,
        regulator: REGULATOR,
      });
    expect(at(1_050)).toEqual({ accepted: true });
    expect(at(1_049)).toEqual({ accepted: false, reason: 'bank:capital-floor' });
    expect(bankCapitalRatioBps(capital, 1_050, REGULATOR)).toBe(1_050);
    // A mortgage weighs half.
    const mortgage = withLoanIssued(emptyCommercialBankLedger('b'), loan('m', 'mortgage', 10_000));
    expect(riskWeightedAssetsCents(mortgage, 0, REGULATOR.riskWeightsBps)).toBe(5_000);
    expect(bankCapitalRatioBps(emptyCommercialBankLedger('b'), 100, REGULATOR)).toBeUndefined();
  });

  test('daily interest carries its remainder: Σ cents over n days = ⌊n × p × r / D⌋', () => {
    let remainder = 0;
    let total = 0;
    for (let day = 0; day < 400; day += 1) {
      const step = accrueDailyInterest({ principalCents: 123_457, rateBps: 333, remainder });
      total += step.cents;
      remainder = step.remainder;
    }
    expect(total).toBe(Math.floor((400 * 123_457 * 333) / BANK_INTEREST_DAY_DENOMINATOR));
    expect(() => accrueDailyInterest({ principalCents: 1, rateBps: 1, remainder: -1 })).toThrow();
    expect(simpleInterestCents(100_000, 400, 3)).toBe(
      Math.ceil((100_000 * 400 * 3) / BANK_INTEREST_DAY_DENOMINATOR),
    );
  });
});

describe('charter and founding health (D3, BK1–BK4)', () => {
  const charter = {
    version: 'local-commercial-bank-v1',
    minimumPaidInCapitalCents: 1_000,
    eligiblePremisesTypes: ['market'],
    sheetLagMonths: 1,
  } as const;
  const base = {
    terms: charter,
    bankId: 'b',
    alreadyChartered: false,
    capitalCents: 1_000,
    founderCashCents: 1_000,
    founderInOpenInsolvency: false,
    premisesType: 'market',
    founderControlsPremises: true,
  };

  test('objective conditions only, each refused by name', () => {
    expect(decideBankCharter(base)).toEqual({ accepted: true });
    expect(decideBankCharter({ ...base, capitalCents: 999 })).toMatchObject({
      reason: 'bank:capital-below-minimum',
    });
    expect(decideBankCharter({ ...base, founderCashCents: 999 })).toMatchObject({
      reason: 'bank:capital-not-paid',
    });
    expect(decideBankCharter({ ...base, founderInOpenInsolvency: true })).toMatchObject({
      reason: 'bank:founder-insolvent',
    });
    expect(decideBankCharter({ ...base, premisesType: 'residence' })).toMatchObject({
      reason: 'bank:premises-not-eligible',
    });
    expect(decideBankCharter({ ...base, founderControlsPremises: false })).toMatchObject({
      reason: 'bank:premises-not-controlled',
    });
    expect(decideBankCharter({ ...base, alreadyChartered: true })).toMatchObject({
      reason: 'bank:already-chartered',
    });
    expect(decideBankCharter({ ...base, bankId: ' ' })).toMatchObject({
      reason: 'bank:charter-payload',
    });
  });

  test('BK1–BK4 pass on healthy terms and fail by name', () => {
    const insurance = {
      version: 'deposit-insurance-v1',
      coverageLimitCents: 1_000,
      annualPremiumBps: 20,
      expectedDefaultBps: 50,
      lossGivenDefaultBps: 4_000,
    } as const;
    expect(depositInsurancePremiumFloorBps(insurance)).toBe(20);
    const window = {
      version: 'bank-liquidity-v1',
      penaltySpreadBps: 100,
      maximumTermMs: 86_400_000,
      haircutsBps: { 'public-bond': 500, 'performing-mortgage': 3_000 },
    } as const;
    const healthy = {
      regulator: REGULATOR,
      bank: {
        ...charter,
        openingBanks: [
          {
            bankId: 'b',
            name: 'b',
            headOfficePlaceId: 'p',
            paidInCapitalCents: 5_000,
            officerIds: ['o'],
          },
        ],
      },
      depositInsurance: insurance,
      liquidity: window,
    };
    expect(bankingHealthFailures(healthy)).toEqual([]);
    expect(
      bankingHealthFailures({
        ...healthy,
        depositInsurance: { ...insurance, annualPremiumBps: 19 },
      }),
    ).toEqual(['BK2:premium-below-expected-payout']);
    expect(bankingHealthFailures({ ...healthy, referenceLoanRateBps: 500 })).toEqual([
      'BK3:window-cheaper-than-market',
    ]);
  });
});
