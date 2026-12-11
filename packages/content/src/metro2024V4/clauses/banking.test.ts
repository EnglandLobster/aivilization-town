import { describe, expect, test } from 'vitest';
import { assertW4BankingTerms } from '@aivilization/world';
import { bankingHealthFailures, depositInsurancePremiumFloorBps } from '@aivilization/credit';
import { METRO_V4_BANKING, METRO_V4_BANKING_CALIBRATION } from './banking';
import { METRO_V4_INSOLVENCY, METRO_V4_INSOLVENCY_CALIBRATION } from './insolvency';

describe('metro v4 banking calibration (block Ⅰ, evidence: empirical magnitude)', () => {
  test('the calibrated clauses validate and pass BK1–BK4', () => {
    const terms = { ...METRO_V4_BANKING_CALIBRATION, ...METRO_V4_INSOLVENCY_CALIBRATION };
    expect(() => assertW4BankingTerms(terms)).not.toThrow();
    expect(bankingHealthFailures(METRO_V4_BANKING_CALIBRATION)).toEqual([]);
    expect(METRO_V4_BANKING_CALIBRATION.depositInsurance.annualPremiumBps).toBeGreaterThanOrEqual(
      depositInsurancePremiumFloorBps(METRO_V4_BANKING_CALIBRATION.depositInsurance),
    );
    // Research A §5.3: LPR 3.0% / 3.5%, R_min 6.2%, CAR_min 10.5%, CAR_res 4%, window = LPR + 100bp.
    expect(METRO_V4_BANKING_CALIBRATION.regulator).toMatchObject({
      reserveRequirementBps: 620,
      minimumCapitalRatioBps: 1_050,
      resolutionCapitalRatioBps: 400,
      loanPrimeRateOneYearBps: 300,
      loanPrimeRateFiveYearBps: 350,
    });
  });

  test('the skeleton stays unmounted until W4.F (the Wave 0 seam pins metro with every key off)', () => {
    expect(METRO_V4_BANKING).toBeUndefined();
    expect(METRO_V4_INSOLVENCY).toBeUndefined();
  });
});
