/**
 * `attribute-space-v1` contract (W2a.1): goods are named points in a bounded attribute space.
 *
 * This is the definition-side half (RFC §3, §4 D1–D3): the dimensions, their extensive/intensive
 * kind, the named points old goods normalize to, the closed law family's knob positions and the
 * two future slots. The law evaluation and quantified batch keys belong to `materials`; the
 * combination law's effect on the body belongs to `society`. Nothing here executes a process or
 * changes an inventory.
 *
 * A dimension is `extensive` (mass, energy, volume: conserved when combined) or `intensive`
 * (purity, temperature, flavour: composed only by a bounded mixing law).
 */

export const ATTRIBUTE_SPACE_VERSION = 'attribute-space-v1' as const;
export type AttributeSpaceVersion = typeof ATTRIBUTE_SPACE_VERSION;

/** Whether an attribute adds up or mixes under a law. */
export const ATTRIBUTE_KINDS = ['extensive', 'intensive'] as const;
export type AttributeKind = (typeof ATTRIBUTE_KINDS)[number];

/** A bounded dimension the definition declares once and every point names. */
export type AttributeDimension = {
  readonly id: string;
  readonly kind: AttributeKind;
  readonly min: number;
  readonly max: number;
  /** A short unit a resident may read beside the value; definition data, never a good name. */
  readonly unit?: string;
};

/** One good as a point: commodity -> coordinates on the declared dimensions. */
export type NamedPoint = {
  readonly commodity: string;
  readonly coordinates: Readonly<Record<string, number>>;
  /** A bounded hidden quality tier; the tier is an attribute, never a label on the good. */
  readonly qualityTier?: number;
};

/** The definition-side attribute space: dimensions plus every named good point. */
export type AttributeSpaceTerms = {
  readonly version: AttributeSpaceVersion;
  readonly dimensions: readonly AttributeDimension[];
  readonly points: readonly NamedPoint[];
};

/** `hedonic-pricing-v1`: the closed, concave value map from coordinates to money. */
export const HEDONIC_PRICING_VERSION = 'hedonic-pricing-v1' as const;
export type HedonicPricingVersion = typeof HEDONIC_PRICING_VERSION;

/** One affine term of the value map; weights are bounded by the definition. */
export type HedonicPricingTerm = {
  readonly dimensionId: string;
  readonly weight: number;
};

/**
 * The value map: a base plus bounded affine terms, concave by construction. `saturation` caps the
 * marginal value of any dimension so a point cannot be improved for free.
 */
export type HedonicPricing = {
  readonly version: HedonicPricingVersion;
  readonly base: number;
  readonly terms: readonly HedonicPricingTerm[];
  readonly saturation: number;
};

/** When a hidden attribute (a quality tier) becomes known to a person. */
export const ATTRIBUTE_REVEAL_TIMINGS = ['on-use', 'on-inspection'] as const;
export type AttributeRevealTiming = (typeof ATTRIBUTE_REVEAL_TIMINGS)[number];

/**
 * The two slots a combination law freezes now so W2b never has to version every county law:
 * a local hidden parameter and a continuous mastery degree. W2a uses definitions' defaults.
 */
export const LOCAL_HIDDEN_PARAMETER_SLOTS = ['definition-seed-v1'] as const;
export type LocalHiddenParameterSlot = (typeof LOCAL_HIDDEN_PARAMETER_SLOTS)[number];
export const MASTERY_SLOTS = ['tier-nominal-v1'] as const;
export type MasterySlot = (typeof MASTERY_SLOTS)[number];

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** True when `value` names one of the frozen reveal timings. */
export function isAttributeRevealTiming(value: unknown): value is AttributeRevealTiming {
  return (ATTRIBUTE_REVEAL_TIMINGS as readonly unknown[]).includes(value);
}

/** Throws `invalid-attribute-space:<detail>`. */
export function assertAttributeSpaceTerms(terms: AttributeSpaceTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-attribute-space:shape');
  if (terms.version !== ATTRIBUTE_SPACE_VERSION)
    throw new Error(`invalid-attribute-space:version:${String(terms.version)}`);
  if (!isArrayOf(terms.dimensions) || terms.dimensions.length === 0)
    throw new Error('invalid-attribute-space:dimensions');
  const dimensions = new Map<string, AttributeDimension>();
  for (const dimension of terms.dimensions) {
    if (!isRecord(dimension)) throw new Error('invalid-attribute-space:dimension');
    if (!isName(dimension.id)) throw new Error('invalid-attribute-space:dimension:id');
    if (dimensions.has(dimension.id))
      throw new Error(`invalid-attribute-space:dimension:duplicate:${dimension.id}`);
    if (!(ATTRIBUTE_KINDS as readonly unknown[]).includes(dimension.kind))
      throw new Error(`invalid-attribute-space:dimension:kind:${dimension.id}`);
    if (
      !isFiniteNumber(dimension.min) ||
      !isFiniteNumber(dimension.max) ||
      dimension.max <= dimension.min
    )
      throw new Error(`invalid-attribute-space:dimension:bounds:${dimension.id}`);
    if (dimension.unit !== undefined && !isName(dimension.unit))
      throw new Error(`invalid-attribute-space:dimension:unit:${dimension.id}`);
    dimensions.set(dimension.id, dimension);
  }
  if (!isArrayOf(terms.points) || terms.points.length === 0)
    throw new Error('invalid-attribute-space:points');
  const commodities = new Set<string>();
  for (const point of terms.points) {
    if (!isRecord(point)) throw new Error('invalid-attribute-space:point');
    if (!isName(point.commodity)) throw new Error('invalid-attribute-space:point:commodity');
    if (commodities.has(point.commodity))
      throw new Error(`invalid-attribute-space:point:duplicate:${point.commodity}`);
    commodities.add(point.commodity);
    if (!isRecord(point.coordinates)) throw new Error('invalid-attribute-space:point:coordinates');
    const seen = new Set<string>();
    for (const [dimensionId, value] of Object.entries(point.coordinates)) {
      const dimension = dimensions.get(dimensionId);
      if (dimension === undefined)
        throw new Error(`invalid-attribute-space:point:unknown-dimension:${point.commodity}`);
      seen.add(dimensionId);
      if (!isFiniteNumber(value) || value < dimension.min || value > dimension.max)
        throw new Error(
          `invalid-attribute-space:point:out-of-bounds:${point.commodity}:${dimensionId}`,
        );
    }
    if (seen.size === 0) throw new Error(`invalid-attribute-space:point:empty:${point.commodity}`);
    if (point.qualityTier !== undefined && !isFiniteNumber(point.qualityTier))
      throw new Error(`invalid-attribute-space:point:quality:${point.commodity}`);
  }
}

/** Throws `invalid-hedonic-pricing:<detail>`. */
export function assertHedonicPricing(pricing: HedonicPricing): void {
  if (!isRecord(pricing)) throw new Error('invalid-hedonic-pricing:shape');
  if (pricing.version !== HEDONIC_PRICING_VERSION)
    throw new Error(`invalid-hedonic-pricing:version:${String(pricing.version)}`);
  if (!isFiniteNumber(pricing.base)) throw new Error('invalid-hedonic-pricing:base');
  if (!isFiniteNumber(pricing.saturation) || pricing.saturation <= 0)
    throw new Error('invalid-hedonic-pricing:saturation');
  if (!isArrayOf(pricing.terms) || pricing.terms.length === 0)
    throw new Error('invalid-hedonic-pricing:terms');
  for (const term of pricing.terms) {
    if (!isRecord(term)) throw new Error('invalid-hedonic-pricing:term');
    if (!isName(term.dimensionId)) throw new Error('invalid-hedonic-pricing:dimension');
    // money-cents-v1: a weight is cents per coordinate unit and the saturation a coordinate, so
    // the two are not compared (the former `|weight| ≤ saturation` bound mixed the units).
    if (!isFiniteNumber(term.weight)) throw new Error('invalid-hedonic-pricing:weight');
  }
}

/** Every good name the attribute space introduces (for the definition's cross-part check). */
export function attributeSpaceNamedGoods(terms: AttributeSpaceTerms): string[] {
  return terms.points.map((point) => point.commodity);
}
