import { describe, expect, test } from 'vitest';
import {
  assertTaxCollectionTerms,
  type PropertyHoldingRegistration,
  type TaxCollectionTerms,
} from './contracts';
import {
  annualRateBps,
  committedHoldingValue,
  decidePropertyHoldingAssessment,
  decideTaxPayment,
  decideWithholding,
  dueAssessments,
  EMPTY_FISCAL_LEDGER,
  fiscalCalendar,
  fiscalOpeningWithinTolerance,
  fiscalPeriodIndex,
  fiscalPeriodLabel,
  foldArrears,
  foldAssessment,
  foldPerTransactionTax,
  foldRevenueRoll,
  foldTaxRevenue,
  monthStartsBetween,
  openingPropertyHoldingYield,
  outstandingArrears,
  outstandingCents,
  rollFiscalRevenue,
} from './ledger';

const DAY = 86_400_000;
const shop: PropertyHoldingRegistration = {
  holdingId: 'h-shop',
  holderId: 'e-1',
  placeId: 'p-1',
  residential: false,
  value: 1_000_000,
  valueFactId: 'opening-registration:h-shop',
};
const flat: PropertyHoldingRegistration = { ...shop, holdingId: 'h-flat', residential: true };
const terms: TaxCollectionTerms = {
  version: 'tax-collection-v1',
  assessedBases: ['property-holding'],
  collectedBases: ['wages'],
  dueDays: 10,
  openingAnnualRevenue: 8_400,
  propertyHolding: { assessedShareBps: 7_000, annualRateBps: 120, residentialExempt: true },
  openingRegister: [shop, flat],
};

function assess(ledger = EMPTY_FISCAL_LEDGER, period = '2024-02', holding = shop) {
  const decided = decidePropertyHoldingAssessment({
    terms,
    ledger,
    holding,
    value: committedHoldingValue(holding, undefined),
    rateBps: 120,
    period,
    assessedAt: 30 * DAY,
  });
  if (!decided.accepted) throw new Error(decided.reason);
  return decided.value;
}

describe('tax-collection-v1 ledger', () => {
  test('terms: a base with a collector is never assessed; the register is checked', () => {
    expect(() => assertTaxCollectionTerms(terms)).not.toThrow();
    expect(() =>
      assertTaxCollectionTerms({ ...terms, collectedBases: ['property-holding'] }),
    ).toThrow('double-taxation');
    expect(() => assertTaxCollectionTerms({ ...terms, openingRegister: [shop, shop] })).toThrow(
      'holding',
    );
    expect(() => assertTaxCollectionTerms({ ...terms, periodDays: 0 })).toThrow('period-days');
    expect(() => assertTaxCollectionTerms({ ...terms, basePeriod: '2024' })).toThrow('base-period');
  });

  test('periods: labels, indexes and month starts', () => {
    const { periodMs, basePeriod } = fiscalCalendar(terms);
    expect(periodMs).toBe(30 * DAY);
    expect(fiscalPeriodLabel(0, basePeriod)).toBe('2024-01');
    expect(fiscalPeriodLabel(12, basePeriod)).toBe('2025-01');
    expect(fiscalPeriodIndex(59 * DAY, periodMs)).toBe(1);
    expect(monthStartsBetween(0, 60 * DAY, periodMs)).toEqual([30 * DAY, 60 * DAY]);
    expect(monthStartsBetween(30 * DAY, 59 * DAY, periodMs)).toEqual([]);
  });

  test('rates: the constitution table wins (progressive), else the calibration', () => {
    const table = [
      { from: 0, rateBps: 100 },
      { from: 2_000_000, rateBps: 150 },
    ];
    expect(annualRateBps({ rateTable: table, value: 1_000_000 })).toBe(100);
    expect(annualRateBps({ rateTable: table, value: 3_000_000 })).toBe(150);
    expect(annualRateBps({ fallbackBps: 120, value: 1 })).toBe(120);
    expect(annualRateBps({ value: 1 })).toBeUndefined();
  });

  test('assessment: 70% × 1.2% ÷ 12 of the committed value; a later sale supersedes', () => {
    const assessment = assess();
    expect(assessment.amount).toBe(700);
    expect(assessment.dueAt).toBe(40 * DAY);
    expect(assessment.valueFactId).toBe('opening-registration:h-shop');
    const sold = committedHoldingValue(shop, { price: 2_000_000, factId: 'sale-1' });
    expect(sold).toEqual({ value: 2_000_000, factId: 'sale-1' });
    const again = decidePropertyHoldingAssessment({
      terms,
      ledger: foldAssessment(EMPTY_FISCAL_LEDGER, assessment),
      holding: shop,
      value: sold,
      rateBps: 120,
      period: '2024-02',
      assessedAt: 30 * DAY,
    });
    expect(again).toEqual({ accepted: false, reason: 'tax:nothing-due' });
  });

  test('assessment refusals: exempt, no rate, no value, base with a collector', () => {
    const base = {
      terms,
      ledger: EMPTY_FISCAL_LEDGER,
      value: { value: 1_000_000, factId: 'f' },
      rateBps: 120,
      period: '2024-02',
      assessedAt: 0,
    };
    expect(decidePropertyHoldingAssessment({ ...base, holding: flat })).toMatchObject({
      reason: 'tax:nothing-due',
    });
    expect(
      decidePropertyHoldingAssessment({ ...base, holding: shop, rateBps: undefined }),
    ).toMatchObject({
      reason: 'tax:no-rate',
    });
    expect(
      decidePropertyHoldingAssessment({ ...base, holding: shop, value: { value: 0, factId: 'f' } }),
    ).toMatchObject({ reason: 'tax:no-committed-value' });
    expect(
      decidePropertyHoldingAssessment({
        ...base,
        holding: shop,
        terms: {
          ...terms,
          assessedBases: [],
          propertyHolding: undefined,
        } as unknown as TaxCollectionTerms,
      }),
    ).toMatchObject({ reason: 'tax:base-has-collector' });
    expect(
      decidePropertyHoldingAssessment({
        ...base,
        holding: shop,
        terms: { ...terms, propertyHolding: undefined } as unknown as TaxCollectionTerms,
      }),
    ).toMatchObject({ reason: 'tax:no-rate' });
    expect(
      decidePropertyHoldingAssessment({ ...base, holding: shop, value: { value: 1, factId: 'f' } }),
    ).toMatchObject({ reason: 'tax:nothing-due' });
  });

  test('payment: only the taxpayer, never more than owed, never more than the cash', () => {
    const assessment = assess();
    const ledger = foldAssessment(EMPTY_FISCAL_LEDGER, assessment);
    const id = assessment.assessmentId;
    expect(
      decideTaxPayment({ ledger, assessmentId: 'x', payerId: 'e-1', cash: 1e6 }),
    ).toMatchObject({
      reason: 'tax:unknown-assessment',
    });
    expect(decideTaxPayment({ ledger, assessmentId: id, payerId: 'e-2', cash: 1e6 })).toMatchObject(
      {
        reason: 'tax:not-the-taxpayer',
      },
    );
    expect(decideTaxPayment({ ledger, assessmentId: id, payerId: 'e-1', cash: 10 })).toMatchObject({
      reason: 'tax:insufficient-cash',
    });
    const part = decideTaxPayment({
      ledger,
      assessmentId: id,
      payerId: 'e-1',
      amount: 200,
      cash: 1e6,
    });
    expect(part).toMatchObject({ accepted: true, value: { amount: 200 } });
    const paid = foldTaxRevenue(ledger, {
      period: '2024-02',
      base: 'property-holding',
      amount: 200,
      assessmentId: id,
    });
    expect(outstandingCents(paid, id)).toBe(50_000);
    const all = decideTaxPayment({
      ledger: paid,
      assessmentId: id,
      payerId: 'e-1',
      amount: 9e9,
      cash: 1e6,
    });
    expect(all).toMatchObject({ accepted: true, value: { amount: 500 } });
    const settled = foldTaxRevenue(paid, {
      period: '2024-02',
      base: 'property-holding',
      amount: 500,
      assessmentId: id,
    });
    expect(
      decideTaxPayment({ ledger: settled, assessmentId: id, payerId: 'e-1', cash: 1e6 }),
    ).toMatchObject({
      reason: 'tax:nothing-due',
    });
    expect(decideWithholding({ ledger: settled, assessmentId: id, cash: 1e6 })).toBeUndefined();
    expect(dueAssessments(settled, 50 * DAY)).toEqual([]);
  });

  test('withholding: cash covers what it can; the rest is arrears, a tax-tier claim in cents', () => {
    const assessment = assess();
    const ledger = foldAssessment(EMPTY_FISCAL_LEDGER, assessment);
    expect(dueAssessments(ledger, 39 * DAY)).toEqual([]);
    expect(dueAssessments(ledger, 40 * DAY)).toEqual([assessment]);
    const decided = decideWithholding({
      ledger,
      assessmentId: assessment.assessmentId,
      cash: 300.004,
    })!;
    expect(decided).toMatchObject({ withheld: 300, arrears: 400 });
    expect(decideWithholding({ ledger, assessmentId: 'none', cash: 1 })).toBeUndefined();
    const after = foldArrears(
      foldTaxRevenue(ledger, {
        period: '2024-02',
        base: 'property-holding',
        amount: decided.withheld,
        assessmentId: assessment.assessmentId,
      }),
      { assessmentId: assessment.assessmentId, outstanding: decided.arrears },
    );
    expect(
      decideWithholding({ ledger: after, assessmentId: assessment.assessmentId, cash: 1e6 }),
    ).toBeUndefined();
    expect(outstandingArrears(after, 'e-1')).toEqual([
      { assessmentId: assessment.assessmentId, cents: 40_000 },
    ]);
    expect(outstandingArrears(after, 'e-2')).toEqual([]);
  });

  test('roll: committed months plus the uncovered share of the opening calibration', () => {
    let ledger = foldTaxRevenue(EMPTY_FISCAL_LEDGER, {
      period: '2024-01',
      base: 'property-holding',
      amount: 700,
    });
    ledger = foldPerTransactionTax(ledger, {
      eventType: 'IncomeTaxCharged',
      amount: 50.5,
      period: '2024-01',
    });
    ledger = foldPerTransactionTax(ledger, {
      eventType: 'IncomeTaxCharged',
      amount: 0,
      period: '2024-01',
    });
    const roll = rollFiscalRevenue({
      ledger,
      closedIndex: 0,
      basePeriod: '2024-01',
      openingAnnualRevenue: 8_400,
      firstIndex: 0,
    });
    expect(roll).toEqual({
      period: '2024-01',
      revenueByBase: { IncomeTaxCharged: 50.5, 'property-holding': 700 },
      trailingRevenue: 750.5 + 7_700,
      coveredMonths: 1,
    });
    const folded = foldRevenueRoll(ledger, roll);
    expect(folded).toMatchObject({
      trailingRevenue: 8_450.5,
      coveredMonths: 1,
      lastRolledPeriod: '2024-01',
    });
    // Thirteen months on, only twelve committed months count and the calibration is gone.
    const late = rollFiscalRevenue({
      ledger,
      closedIndex: 13,
      basePeriod: '2024-01',
      openingAnnualRevenue: 8_400,
      firstIndex: 0,
    });
    expect(late.coveredMonths).toBe(12);
    expect(late.trailingRevenue).toBe(0);
  });

  const { propertyHolding: _holding, ...withoutHolding } = terms;
  void _holding;

  test('FS1: the opening calibration against the opening tax base (±10%)', () => {
    expect(openingPropertyHoldingYield(terms)).toBe(8_400);
    expect(fiscalOpeningWithinTolerance(terms)).toBe(true);
    expect(fiscalOpeningWithinTolerance({ ...terms, openingAnnualRevenue: 9_300 })).toBe(false);
    expect(openingPropertyHoldingYield(withoutHolding)).toBe(0);
    expect(
      fiscalOpeningWithinTolerance({ ...terms, openingRegister: [], openingAnnualRevenue: 0 }),
    ).toBe(true);
  });
});
