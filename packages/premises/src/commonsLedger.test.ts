import { describe, expect, test } from 'vitest';
import type { RegeneratingStockLaw } from '@aivilization/economy';
import {
  committedNaturalStock,
  openNaturalStockLedger,
  settleNaturalStock,
  surveyNaturalStock,
} from './naturalStock/ledger';
import type { NaturalStockTerms } from './naturalStock';
import {
  EMPTY_METERED_ACCESS_LEDGER,
  licenseMeteredAccess,
  measureMeteredAccess,
} from './meteredAccess/ledger';
import type { MeteredAccessLicense, MeteredAccessTerms } from './meteredAccess';

const law: RegeneratingStockLaw = {
  version: 'regenerating-stock-v1',
  lawId: 'pond-standard',
  carryingCapacity: 100,
  criticalStock: 20,
  segments: [
    { fromStock: 20, dailyRecovery: 8 },
    { fromStock: 60, dailyRecovery: 4 },
  ],
  maxDailyEffortYield: 3,
};

const stockTerms: NaturalStockTerms = {
  version: 'regenerating-stock-v1',
  bindings: [
    {
      version: 'regenerating-stock-v1',
      parcelId: 'parcel-pond-1',
      commodity: 'commodity-a',
      lawId: 'pond-standard',
      openingStock: 90,
    },
  ],
};

const accessTerms: MeteredAccessTerms = {
  version: 'metered-access-v1',
  defaultQuota: 30,
  defaultDeposit: 50,
  measurementPeriodDays: 30,
};

const license: MeteredAccessLicense = {
  version: 'metered-access-v1',
  licenseId: 'license-1',
  parcelId: 'parcel-pond-1',
  holderId: 'r-a',
  quota: 30,
  fee: 5,
  deposit: 50,
  adjudicationTermsId: 'terms-deposit-1',
  from: 0,
  to: 1_000,
};

describe('natural stock ledger', () => {
  test('a survey reads the stock and changes nothing', () => {
    const ledger = openNaturalStockLedger(stockTerms);
    const survey = surveyNaturalStock({
      ledger,
      surveyId: 'survey-1',
      parcelId: 'parcel-pond-1',
      commodity: 'commodity-a',
      surveyedBy: 'r-a',
      at: 5,
      visibility: 'private',
    });
    expect(survey.stock).toBe(90);
    expect(committedNaturalStock(ledger, 'parcel-pond-1', 'commodity-a')).toBe(90);
  });

  test('settlement applies the law day by day and a wrong law is refused', () => {
    const ledger = openNaturalStockLedger(stockTerms);
    const settled = settleNaturalStock({
      ledger,
      law,
      parcelId: 'parcel-pond-1',
      commodity: 'commodity-a',
      days: 3,
    });
    expect(settled.stock).toBe(100);
    expect(() =>
      settleNaturalStock({
        ledger,
        law: { ...law, lawId: 'other' },
        parcelId: 'parcel-pond-1',
        commodity: 'commodity-a',
        days: 1,
      }),
    ).toThrow('natural-stock-law-mismatch');
  });
});

describe('metered access ledger', () => {
  test('over-quota harvest is measured and the ledger stores no sanction or violation count', () => {
    const licensed = licenseMeteredAccess({
      ledger: EMPTY_METERED_ACCESS_LEDGER,
      license,
      terms: accessTerms,
    });
    const measured = measureMeteredAccess({
      ledger: licensed,
      measurement: {
        version: 'metered-access-v1',
        licenseId: 'license-1',
        measuredQuantity: 40,
        at: 10,
      },
    });
    expect(measured.overQuota).toBe(true);
    expect(Object.keys(measured.ledger)).toEqual(['licenses', 'measurements']);
    expect(Object.keys(measured.ledger.measurements['license-1']?.[0] ?? {})).toEqual([
      'version',
      'licenseId',
      'measuredQuantity',
      'at',
    ]);
    const within = measureMeteredAccess({
      ledger: licensed,
      measurement: {
        version: 'metered-access-v1',
        licenseId: 'license-1',
        measuredQuantity: 30,
        at: 11,
      },
    });
    expect(within.overQuota).toBe(false);
  });

  test('a measurement outside the licence period is refused', () => {
    const licensed = licenseMeteredAccess({
      ledger: EMPTY_METERED_ACCESS_LEDGER,
      license,
      terms: accessTerms,
    });
    expect(() =>
      measureMeteredAccess({
        ledger: licensed,
        measurement: {
          version: 'metered-access-v1',
          licenseId: 'license-1',
          measuredQuantity: 1,
          at: 2_000,
        },
      }),
    ).toThrow('measurement-outside-license-period');
  });
});
