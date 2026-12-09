import { describe, expect, test } from 'vitest';
import {
  assertAttributeSpaceTerms,
  assertHedonicPricing,
  attributeSpaceNamedGoods,
  isAttributeRevealTiming,
  type AttributeSpaceTerms,
  type HedonicPricing,
} from './attributeSpace';
import {
  assertBopV2Line,
  assertBopV2UnclassifiedZero,
  isBopV2NewClass,
  type BopV2Line,
} from './balanceOfPaymentsV2';
import {
  assertSectorTaxScheduleV2,
  scheduleHasSubsidy,
  type SectorTaxScheduleV2,
} from './sectorTaxV2';

const space = (): AttributeSpaceTerms => ({
  version: 'attribute-space-v1',
  dimensions: [
    { id: 'mass', kind: 'extensive', min: 0, max: 10 },
    { id: 'taste', kind: 'intensive', min: 0, max: 1, unit: 'point' },
  ],
  points: [{ commodity: 'noodles', coordinates: { mass: 3, taste: 0.6 }, qualityTier: 2 }],
});

const pricing = (): HedonicPricing => ({
  version: 'hedonic-pricing-v1',
  base: 5,
  terms: [
    { dimensionId: 'mass', weight: 1 },
    { dimensionId: 'taste', weight: 2 },
  ],
  saturation: 4,
});

describe('attribute space contract', () => {
  test('accepts bounded points and the closed reveal timings', () => {
    expect(() => assertAttributeSpaceTerms(space())).not.toThrow();
    expect(() => assertHedonicPricing(pricing())).not.toThrow();
    expect(attributeSpaceNamedGoods(space())).toEqual(['noodles']);
    expect(isAttributeRevealTiming('on-use')).toBe(true);
    expect(isAttributeRevealTiming('on-label')).toBe(false);
  });

  test('rejects out-of-bounds, unknown dimensions and bad version', () => {
    expect(() =>
      assertAttributeSpaceTerms({
        ...space(),
        points: [{ commodity: 'noodles', coordinates: { mass: 99 } }],
      }),
    ).toThrow('out-of-bounds');
    expect(() =>
      assertAttributeSpaceTerms({
        ...space(),
        points: [{ commodity: 'noodles', coordinates: { unknown: 1 } }],
      }),
    ).toThrow('unknown-dimension');
    expect(() =>
      assertAttributeSpaceTerms({
        ...space(),
        points: [{ commodity: 'noodles', coordinates: {} }],
      }),
    ).toThrow('empty');
    expect(() =>
      assertAttributeSpaceTerms({
        ...space(),
        dimensions: [{ id: 'mass', kind: 'extensive', min: 1, max: 0 }],
      }),
    ).toThrow('bounds');
    expect(() =>
      assertAttributeSpaceTerms({
        ...space(),
        dimensions: [{ id: 'mass', kind: 'made-up' as never, min: 0, max: 1 }],
      }),
    ).toThrow('kind');
    expect(() => assertAttributeSpaceTerms({ ...space(), version: 'x' as never })).toThrow(
      'version',
    );
    expect(() => assertHedonicPricing({ ...pricing(), saturation: 0 })).toThrow('saturation');
    expect(() =>
      assertHedonicPricing({ ...pricing(), terms: [{ dimensionId: 'mass', weight: 9 }] }),
    ).toThrow('weight-above-saturation');
    expect(() => assertHedonicPricing({ ...pricing(), terms: [] })).toThrow('terms');
  });
});

const tax = (): SectorTaxScheduleV2 => ({
  version: 'sector-tax-v2',
  items: [
    { industryTag: 'food', rate: 0.05, threshold: 100 },
    { industryTag: 'retail', rate: -0.1, threshold: 0, budgetAccountId: 'budget-affairs' },
  ],
});

describe('sector tax v2 contract', () => {
  test('accepts a bounded negative rate only with a budget account', () => {
    expect(() => assertSectorTaxScheduleV2(tax())).not.toThrow();
    expect(scheduleHasSubsidy(tax())).toBe(true);
    expect(scheduleHasSubsidy({ ...tax(), items: [tax().items[0]!] })).toBe(false);
    expect(() =>
      assertSectorTaxScheduleV2({
        ...tax(),
        items: [{ industryTag: 'retail', rate: -0.1, threshold: 0 }],
      }),
    ).toThrow('subsidy-without-budget');
    expect(() =>
      assertSectorTaxScheduleV2({
        ...tax(),
        items: [{ industryTag: 'food', rate: 2, threshold: 0 }],
      }),
    ).toThrow('rate');
    expect(() =>
      assertSectorTaxScheduleV2({
        ...tax(),
        items: [tax().items[0]!, tax().items[0]!],
      }),
    ).toThrow('duplicate');
    expect(() => assertSectorTaxScheduleV2({ ...tax(), version: 'x' as never })).toThrow('version');
  });
});

const line = (): BopV2Line => ({
  class: 'visitor-spending',
  direction: 'in',
  amount: 12,
  period: '2026-12',
  counterpartyId: 'v-1',
});

describe('balance-of-payments v2 contract', () => {
  test('accepts both new boundary classes and keeps unclassified at zero', () => {
    expect(isBopV2NewClass('visitor-spending')).toBe(true);
    expect(isBopV2NewClass('other')).toBe(false);
    expect(() => assertBopV2Line(line())).not.toThrow();
    expect(() =>
      assertBopV2UnclassifiedZero({
        version: 'balance-of-payments-v2',
        visitorSpending: 1,
        transferSchedule: 2,
        unclassified: 0,
      }),
    ).not.toThrow();
    expect(() =>
      assertBopV2UnclassifiedZero({
        version: 'balance-of-payments-v2',
        visitorSpending: 1,
        transferSchedule: 2,
        unclassified: 1,
      }),
    ).toThrow('unclassified');
    expect(() => assertBopV2Line({ ...line(), class: 'other' as never })).toThrow('class');
    expect(() => assertBopV2Line({ ...line(), amount: -1 })).toThrow('amount');
    expect(() => assertBopV2Line({ ...line(), period: '' })).toThrow('period');
  });
});
