/**
 * `attribute-space-v1` economy side (W2a Track K): named points, normalization and hedonic value.
 *
 * The contract lives in `../attributeSpace.ts` (Wave 0). This directory adds the two pure pieces
 * Track K needs on the economy side: turning a commodity into its named point (with an explicit
 * legacy identity when the definition declares no attribute space) and evaluating the closed,
 * concave hedonic value map. Neither reads a clock or randomness (AGENTS.md §4).
 */
import type {
  AttributeDimension,
  AttributeSpaceTerms,
  HedonicPricing,
  NamedPoint,
} from '../attributeSpace';

/** The named point of a commodity, if this definition declares one. */
export function namedPointFor(
  terms: AttributeSpaceTerms | undefined,
  commodity: string,
): NamedPoint | undefined {
  if (terms === undefined) return undefined;
  return terms.points.find((point) => point.commodity === commodity);
}

/**
 * Normalize an old good into the attribute space. A definition without an attribute space (v0 and
 * the county v1) yields `undefined`: the good stays a plain named point with no attribute
 * consequences, which is the byte-for-byte legacy behaviour (RFC §4 D1).
 */
export function normalizeNamedPoint(
  terms: AttributeSpaceTerms | undefined,
  commodity: string,
): NamedPoint | undefined {
  const point = namedPointFor(terms, commodity);
  if (point === undefined) return undefined;
  const coordinates: Record<string, number> = {};
  for (const dimension of terms!.dimensions) {
    const value = point.coordinates[dimension.id];
    if (value === undefined) continue;
    coordinates[dimension.id] = clamp(value, dimension.min, dimension.max);
  }
  return {
    commodity,
    coordinates,
    ...(point.qualityTier === undefined ? {} : { qualityTier: point.qualityTier }),
  };
}

/** True when the definition declares no attribute coordinates for this commodity. */
export function isLegacyAttributeFree(
  terms: AttributeSpaceTerms | undefined,
  commodity: string,
): boolean {
  const point = namedPointFor(terms, commodity);
  return point === undefined || Object.keys(point.coordinates).length === 0;
}

/** Every commodity the definition leaves as a plain point (no attribute space or not listed). */
export function legacyAttributeFreeGoods(
  terms: AttributeSpaceTerms | undefined,
  commodities: readonly string[],
): readonly string[] {
  return commodities.filter((commodity) => isLegacyAttributeFree(terms, commodity));
}

/** The dimension record a caller may need without reaching into the terms array. */
export function attributeDimensionsById(
  dimensions: readonly AttributeDimension[],
): Readonly<Record<string, AttributeDimension>> {
  return Object.fromEntries(dimensions.map((dimension) => [dimension.id, dimension]));
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * The concave hedonic value map. Each term is a concave piece of the closed family: a positive
 * weight values the dimension up to `saturation` and no further; a negative weight subtracts the
 * positive part. A sum of concave pieces is concave, and no dimension can be improved for free
 * beyond the saturation (RFC §4 D2).
 */
export function hedonicValue(
  pricing: HedonicPricing,
  coordinates: Readonly<Record<string, number>>,
): number {
  let value = pricing.base;
  for (const term of pricing.terms) {
    const raw = coordinates[term.dimensionId] ?? 0;
    if (!Number.isFinite(raw)) continue;
    if (term.weight >= 0) value += term.weight * Math.min(pricing.saturation, Math.max(0, raw));
    else value += term.weight * Math.max(0, raw);
  }
  return value;
}

/** The value of one named point under the definition's hedonic map. */
export function hedonicPointValue(pricing: HedonicPricing, point: NamedPoint): number {
  return hedonicValue(pricing, point.coordinates);
}

/**
 * Concavity witness on a dimension's interval: `V(mid) >= (V(a) + V(b)) / 2`. The audit and tests
 * use it to pin the closed family; it is a property check, not a price.
 */
export function hedonicConcavityHolds(
  pricing: HedonicPricing,
  dimension: AttributeDimension,
  samples = 8,
): boolean {
  const step = (dimension.max - dimension.min) / samples;
  for (let index = 0; index <= samples; index += 1) {
    const a = dimension.min + step * index;
    for (let other = index; other <= samples; other += 1) {
      const b = dimension.min + step * other;
      const middle = (a + b) / 2;
      const va = hedonicValue(pricing, { [dimension.id]: a });
      const vb = hedonicValue(pricing, { [dimension.id]: b });
      const vm = hedonicValue(pricing, { [dimension.id]: middle });
      if (vm + 1e-9 < (va + vb) / 2) return false;
    }
  }
  return true;
}
