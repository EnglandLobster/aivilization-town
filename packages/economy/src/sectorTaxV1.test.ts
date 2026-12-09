import { describe, expect, test } from 'vitest';
import {
  assessSectorTax,
  sectorTaxLineForTag,
  sectorTaxSaleBase,
  type SectorTaxSchedule,
} from './index';

const schedule: SectorTaxSchedule = {
  version: 'sector-tax-v1',
  currency: 'CNY',
  items: [
    { industryTag: 'milling', rateBps: 300, threshold: 0 },
    { industryTag: 'food', rateBps: 500, threshold: 1_000 },
  ],
};

describe('sector tax assessment', () => {
  test('maps a process tag to its rate and threshold', () => {
    expect(sectorTaxLineForTag(schedule, 'milling')).toMatchObject({ rateBps: 300 });
    expect(sectorTaxLineForTag(schedule, 'unknown')).toBeUndefined();
    const decision = assessSectorTax({
      schedule,
      subject: { kind: 'process', id: 'batch-1', industryTag: 'milling', base: 1_100 },
    });
    expect(decision).toEqual({
      status: 'accepted',
      assessment: {
        version: 'sector-tax-v1',
        subjectKind: 'process',
        subjectId: 'batch-1',
        industryTag: 'milling',
        base: 1_100,
        threshold: 0,
        rateBps: 300,
        amount: 33,
      },
    });
  });

  test('an amount at or below the threshold is untaxed', () => {
    const atThreshold = assessSectorTax({
      schedule,
      subject: { kind: 'good', id: 'sale-1', industryTag: 'food', base: 1_000 },
    });
    expect(atThreshold).toMatchObject({
      status: 'accepted',
      assessment: { amount: 0, threshold: 1_000 },
    });
    const above = assessSectorTax({
      schedule,
      subject: { kind: 'good', id: 'sale-1', industryTag: 'food', base: 1_200 },
    });
    expect(above).toMatchObject({
      status: 'accepted',
      assessment: { amount: 10, rateBps: 500, threshold: 1_000 },
    });
  });

  test('an unlisted tag pays nothing instead of guessing a rate', () => {
    const decision = assessSectorTax({
      schedule,
      subject: { kind: 'good', id: 'sale-1', industryTag: 'unknown', base: 500 },
    });
    expect(decision).toMatchObject({
      status: 'accepted',
      assessment: { amount: 0, rateBps: 0, threshold: 0 },
    });
  });

  test('refuses a negative base, a missing tag and a negative rate in the schedule', () => {
    expect(
      assessSectorTax({
        schedule,
        subject: { kind: 'good', id: 'sale-1', industryTag: 'milling', base: -1 },
      }),
    ).toEqual({ status: 'rejected', reason: 'sector-tax:negative-base' });
    expect(
      assessSectorTax({
        schedule,
        subject: { kind: 'good', id: 'sale-1', industryTag: '', base: 1 },
      }),
    ).toEqual({ status: 'rejected', reason: 'sector-tax:missing-tag' });
    expect(
      assessSectorTax({
        schedule: {
          ...schedule,
          items: [{ industryTag: 'milling', rateBps: -1, threshold: 0 }],
        },
        subject: { kind: 'good', id: 'sale-1', industryTag: 'milling', base: 1 },
      }),
    ).toEqual({ status: 'rejected', reason: 'sector-tax:negative-rate' });
  });

  test('derives the sale base from unit price and quantity', () => {
    expect(sectorTaxSaleBase({ unitPrice: 2.5, quantity: 4 })).toBe(10);
    expect(() => sectorTaxSaleBase({ unitPrice: -1, quantity: 4 })).toThrow(
      'sector-tax:invalid-unit-price',
    );
    expect(() => sectorTaxSaleBase({ unitPrice: 1, quantity: -4 })).toThrow(
      'sector-tax:invalid-quantity',
    );
  });
});
