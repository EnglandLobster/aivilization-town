/**
 * The composite-product hedonic reading and the T11/T12 audits (RFC W3 §4 D9, §6).
 *
 * A composite good is priced by the definition's ordinary hedonic map over the coordinates the
 * combination law produced; its name never enters the value. T11 compares that value with the
 * external input cost (no combination may print money); T12 checks the depth cap and that every
 * coordinate stays inside its declared dimension. The same readings serve two callers: the
 * founding audit over every reachable combination, and the runtime re-check before a registration,
 * where a failure refuses the registration and moves no fee.
 */
import { hedonicValue } from './attributes/attributePoints';
import type { AttributeDimension, HedonicPricing } from './attributeSpace';
import {
  passesT11,
  passesT12,
  type CompositeAuditRule,
  type CompositeCostValue,
  type CompositePricingTerms,
} from './compositePricing';

export type CompositeAuditFinding = {
  readonly ruleId: CompositeAuditRule;
  readonly specificationId: string;
  readonly detail: string;
};

export type CompositeAuditReport = {
  readonly readings: number;
  readonly findings: readonly CompositeAuditFinding[];
};

const stable = (value: number): number => Math.round(value * 1e9) / 1e9;

/** The hedonic value of `quantity` units at the given per-unit coordinates. */
export function compositeHedonicValue(
  pricing: HedonicPricing,
  coordinates: Readonly<Record<string, number>>,
  quantity: number,
): number {
  if (!Number.isFinite(quantity) || quantity < 0) throw new Error('invalid-composite-quantity');
  return stable(quantity * hedonicValue(pricing, coordinates));
}

/** True when every declared dimension's coordinate is present and inside its bound (T12). */
export function compositeCoordinatesBounded(
  coordinates: Readonly<Record<string, number>>,
  dimensions: readonly AttributeDimension[],
): boolean {
  return dimensions.every((dimension) => {
    const value = coordinates[dimension.id];
    return (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= dimension.min - 1e-9 &&
      value <= dimension.max + 1e-9
    );
  });
}

/** One reading the audit compares, with the coordinates T12 bounds. */
export type CompositeAuditReading = CompositeCostValue & {
  readonly coordinates: Readonly<Record<string, number>>;
};

/**
 * Audits readings in the order the registry refuses them: T12 (depth and bounds) before T11
 * (value above cost). The report lists every failure; an empty list is the pass.
 */
export function auditCompositeReadings(
  readings: readonly CompositeAuditReading[],
  terms: CompositePricingTerms,
  dimensions: readonly AttributeDimension[],
): CompositeAuditReport {
  const findings: CompositeAuditFinding[] = [];
  for (const reading of readings) {
    if (!passesT12([reading], terms))
      findings.push({
        ruleId: 'T12',
        specificationId: reading.specificationId,
        detail: `depth=${reading.depth}>cap=${terms.maximumRecursiveDepth}`,
      });
    else if (!compositeCoordinatesBounded(reading.coordinates, dimensions))
      findings.push({
        ruleId: 'T12',
        specificationId: reading.specificationId,
        detail: 'coordinate-out-of-bounds',
      });
    if (!passesT11([reading]))
      findings.push({
        ruleId: 'T11',
        specificationId: reading.specificationId,
        detail: `value=${reading.hedonicValue}>cost=${reading.externalInputCost}`,
      });
  }
  return { readings: readings.length, findings };
}

/** The first failing rule for one reading (T12 first), or undefined when it passes both. */
export function firstCompositeAuditFailure(
  reading: CompositeAuditReading,
  terms: CompositePricingTerms,
  dimensions: readonly AttributeDimension[],
): CompositeAuditFinding | undefined {
  return auditCompositeReadings([reading], terms, dimensions).findings[0];
}
