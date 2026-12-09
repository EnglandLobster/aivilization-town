import { describe, expect, test } from 'vitest';
import type { AttributeSpaceTerms, HedonicPricing } from '../attributeSpace';
import {
  hedonicConcavityHolds,
  hedonicValue,
  isLegacyAttributeFree,
  legacyAttributeFreeGoods,
  normalizeNamedPoint,
} from './attributePoints';
import { quoteAttributeExport, quoteAttributeImport } from './outsidePortAttributePricing';

const terms: AttributeSpaceTerms = {
  version: 'attribute-space-v1',
  dimensions: [
    { id: 'mass', kind: 'extensive', min: 0, max: 10 },
    { id: 'taste', kind: 'intensive', min: 0, max: 1 },
  ],
  points: [
    { commodity: 'raw', coordinates: { mass: 8, taste: 0.4 } },
    { commodity: 'dish', coordinates: { mass: 5, taste: 0.9 } },
  ],
};

const pricing: HedonicPricing = {
  version: 'hedonic-pricing-v1',
  base: 2,
  terms: [
    { dimensionId: 'mass', weight: 1 },
    { dimensionId: 'taste', weight: 6 },
  ],
  saturation: 8,
};

describe('attribute points and normalization', () => {
  test('a definition without an attribute space leaves a legacy good attribute-free', () => {
    expect(normalizeNamedPoint(undefined, 'raw')).toBeUndefined();
    expect(isLegacyAttributeFree(undefined, 'raw')).toBe(true);
    expect(legacyAttributeFreeGoods(undefined, ['raw', 'dish'])).toEqual(['raw', 'dish']);
  });

  test('normalizes a declared point and clamps it to its dimension bounds', () => {
    const normalized = normalizeNamedPoint(terms, 'dish');
    expect(normalized).toEqual({ commodity: 'dish', coordinates: { mass: 5, taste: 0.9 } });
    const clamped = normalizeNamedPoint(
      {
        ...terms,
        points: [{ commodity: 'wild', coordinates: { mass: 99, taste: 2 } }],
      },
      'wild',
    );
    expect(clamped?.coordinates).toEqual({ mass: 10, taste: 1 });
  });
});

describe('concave hedonic pricing', () => {
  test('values a point and stays concave on a dimension', () => {
    expect(hedonicValue(pricing, { mass: 5, taste: 0.9 })).toBeCloseTo(12.4, 10);
    expect(hedonicConcavityHolds(pricing, terms.dimensions[0]!)).toBe(true);
  });

  test('saturation caps a single dimension beyond the free improvement', () => {
    const capped = hedonicValue(pricing, { mass: 100, taste: 0 });
    expect(capped).toBe(pricing.base + pricing.saturation);
  });
});

describe('outside-port attribute pricing', () => {
  test('exports at the real attributes and imports at the nominal point', () => {
    const exported = quoteAttributeExport({
      commodity: 'dish',
      quantity: 2,
      pricing,
      terms,
      attributes: { mass: 9, taste: 1 },
    });
    const nominal = quoteAttributeExport({
      commodity: 'dish',
      quantity: 2,
      pricing,
      terms,
      attributes: { mass: 5, taste: 0.9 },
    });
    expect(exported.realUnitValue).toBeGreaterThan(nominal.nominalUnitValue);
    expect(exported.attributePremium).toBeGreaterThan(0);
    expect(exported.unitPrice).toBeCloseTo(exported.realUnitValue, 10);

    const imported = quoteAttributeImport({
      commodity: 'dish',
      quantity: 2,
      pricing,
      point: terms.points[1]!,
    });
    expect(imported.attributePremium).toBe(0);
    expect(imported.realUnitValue).toBe(nominal.nominalUnitValue);
  });
});
