import { describe, expect, test } from 'vitest';
import type { AttributeDimension, HedonicPricing } from './attributeSpace';
import {
  auditCompositeReadings,
  compositeCoordinatesBounded,
  compositeHedonicValue,
  firstCompositeAuditFailure,
} from './compositePricingAudit';
import type { CompositePricingTerms } from './compositePricing';

const TERMS: CompositePricingTerms = {
  version: 'composite-invention-v1',
  maximumRecursiveDepth: 3,
  depthReturnFactor: 0.8,
  auditRules: ['T11', 'T12'],
};
const DIMENSIONS: readonly AttributeDimension[] = [
  { id: 'mass', kind: 'extensive', min: 0, max: 12 },
  { id: 'quality', kind: 'intensive', min: 0, max: 1 },
];
const PRICING: HedonicPricing = {
  version: 'hedonic-pricing-v1',
  base: 0.1,
  terms: [
    { dimensionId: 'mass', weight: 0.05 },
    { dimensionId: 'quality', weight: 1 },
  ],
  saturation: 2,
};

describe('composite T11/T12 audit', () => {
  test('the hedonic value reads coordinates only and scales with quantity', () => {
    expect(compositeHedonicValue(PRICING, { mass: 1, quality: 0.5 }, 2)).toBeCloseTo(1.3, 9);
    expect(() => compositeHedonicValue(PRICING, {}, -1)).toThrow();
  });

  test('positive case: value at or below cost, within depth and bounds, passes both rules', () => {
    const report = auditCompositeReadings(
      [
        {
          specificationId: 'ok',
          depth: 2,
          externalInputCost: 5,
          hedonicValue: 4.9,
          coordinates: { mass: 1, quality: 0.5 },
        },
      ],
      TERMS,
      DIMENSIONS,
    );
    expect(report.findings).toEqual([]);
  });

  test('negative cases: T11 value above cost, T12 depth above cap and out-of-bounds coordinate', () => {
    const report = auditCompositeReadings(
      [
        {
          specificationId: 'pump',
          depth: 1,
          externalInputCost: 1,
          hedonicValue: 2,
          coordinates: { mass: 1, quality: 0.5 },
        },
        {
          specificationId: 'deep',
          depth: 4,
          externalInputCost: 9,
          hedonicValue: 1,
          coordinates: { mass: 1, quality: 0.5 },
        },
        {
          specificationId: 'unbounded',
          depth: 1,
          externalInputCost: 9,
          hedonicValue: 1,
          coordinates: { mass: 1, quality: 1.5 },
        },
      ],
      TERMS,
      DIMENSIONS,
    );
    expect(report.findings.map((finding) => [finding.specificationId, finding.ruleId])).toEqual([
      ['pump', 'T11'],
      ['deep', 'T12'],
      ['unbounded', 'T12'],
    ]);
    expect(
      firstCompositeAuditFailure(
        { specificationId: 'x', depth: 9, externalInputCost: 0, hedonicValue: 1, coordinates: {} },
        TERMS,
        DIMENSIONS,
      )?.ruleId,
    ).toBe('T12');
    expect(compositeCoordinatesBounded({ mass: 1 }, DIMENSIONS)).toBe(false);
  });
});
