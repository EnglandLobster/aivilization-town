/**
 * `combination-law-v1` contract plus the quantified attribute batch key (W2a.1).
 *
 * RFC §4 D2 fixes the law family to a closed set so `definition-audit-v3` can prove no-arbitrage
 * instead of sampling. A law may only combine bounded, monotone, piecewise-linear, saturating
 * primitives with a bounded knob. Extensive quantities are conserved; intensive ones mix under a
 * bounded law. Two slots are frozen now — a local hidden parameter and a continuous mastery degree —
 * so W2b's `craft-mastery-v1` does not have to version every county law.
 *
 * Shape only. Evaluation, the process executor and the audit arrive with Track K.
 */
import type { AttributeRevealTiming } from '@aivilization/economy';

export const COMBINATION_LAW_VERSION = 'combination-law-v1' as const;
export type CombinationLawVersion = typeof COMBINATION_LAW_VERSION;

/** The closed primitive family a law may be composed from. */
export const LAW_PRIMITIVES = ['weighted', 'min', 'threshold', 'saturate'] as const;
export type LawPrimitiveKind = (typeof LAW_PRIMITIVES)[number];

/** A weighted sum of inputs; weights are bounded by the definition's knob. */
export type WeightedPrimitive = {
  readonly kind: 'weighted';
  readonly inputIds: readonly string[];
  readonly weights: readonly number[];
};

/** The minimum of inputs (a binding constraint). */
export type MinPrimitive = {
  readonly kind: 'min';
  readonly inputIds: readonly string[];
};

/** A step below which the output is zero and above which it is `slope * (x - threshold)`. */
export type ThresholdPrimitive = {
  readonly kind: 'threshold';
  readonly inputId: string;
  readonly threshold: number;
  readonly slope: number;
};

/** A saturating response capped at `cap` with half-saturation `halfSaturation`. */
export type SaturatePrimitive = {
  readonly kind: 'saturate';
  readonly inputId: string;
  readonly cap: number;
  readonly halfSaturation: number;
};

export type LawPrimitive =
  | WeightedPrimitive
  | MinPrimitive
  | ThresholdPrimitive
  | SaturatePrimitive;

/** The bounded technique knob a definition sets once (W2a uses the definition default). */
export type TechniqueKnob = {
  readonly knobId: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
};

/** One combination law: inputs to one output point, with both frozen slots. */
export type CombinationLaw = {
  readonly version: CombinationLawVersion;
  readonly lawId: string;
  readonly outputCommodity: string;
  readonly primitives: readonly LawPrimitive[];
  readonly extensiveAttributeIds: readonly string[];
  readonly intensiveAttributeIds: readonly string[];
  readonly technique: TechniqueKnob;
  /** W2a always takes the definition seed's default. */
  readonly hiddenParameterSlot: 'definition-seed-v1';
  /** W2a always takes the tier's nominal value. */
  readonly masterySlot: 'tier-nominal-v1';
};

/** A batch's identity: the commodity plus its bounded quantified attributes. */
export type QuantifiedAttributeBatchKey = {
  readonly commodity: string;
  readonly attributes: Readonly<Record<string, number>>;
  readonly qualityTier?: number;
  /** Known only to a person once revealed; a batch starts unrevealed. */
  readonly revealedAt?: AttributeRevealTiming;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isStringArray = (value: unknown): value is readonly string[] =>
  isArrayOf(value) && value.every(isName);

/** True when `value` is one of the closed law primitives. */
export function isLawPrimitiveKind(value: unknown): value is LawPrimitiveKind {
  return (LAW_PRIMITIVES as readonly unknown[]).includes(value);
}

function assertPrimitive(primitive: LawPrimitive): void {
  if (!isRecord(primitive)) throw new Error('invalid-combination-law:primitive');
  if (!isLawPrimitiveKind(primitive.kind))
    throw new Error(`invalid-combination-law:primitive-kind:${String(primitive.kind)}`);
  if (primitive.kind === 'weighted') {
    if (!isStringArray(primitive.inputIds) || primitive.inputIds.length === 0)
      throw new Error('invalid-combination-law:weighted-inputs');
    if (
      !isArrayOf(primitive.weights) ||
      primitive.weights.length !== primitive.inputIds.length ||
      !primitive.weights.every(isFinite)
    )
      throw new Error('invalid-combination-law:weighted-weights');
    return;
  }
  if (primitive.kind === 'min') {
    if (!isStringArray(primitive.inputIds) || primitive.inputIds.length === 0)
      throw new Error('invalid-combination-law:min-inputs');
    return;
  }
  if (!isName(primitive.inputId)) throw new Error('invalid-combination-law:input');
  if (primitive.kind === 'threshold') {
    if (!isFinite(primitive.threshold) || !isFinite(primitive.slope) || primitive.slope < 0)
      throw new Error('invalid-combination-law:threshold-term');
  } else if (
    !isFinite(primitive.cap) ||
    primitive.cap <= 0 ||
    !isFinite(primitive.halfSaturation) ||
    primitive.halfSaturation <= 0
  ) {
    throw new Error('invalid-combination-law:saturate-term');
  }
}

/** Throws `invalid-combination-law:<detail>`. */
export function assertCombinationLaw(law: CombinationLaw): void {
  if (!isRecord(law)) throw new Error('invalid-combination-law:shape');
  if (law.version !== COMBINATION_LAW_VERSION)
    throw new Error(`invalid-combination-law:version:${String(law.version)}`);
  if (!isName(law.lawId) || !isName(law.outputCommodity))
    throw new Error('invalid-combination-law:id');
  if (!isArrayOf(law.primitives) || law.primitives.length === 0)
    throw new Error('invalid-combination-law:primitives');
  for (const primitive of law.primitives) assertPrimitive(primitive);
  if (!isStringArray(law.extensiveAttributeIds) || !isStringArray(law.intensiveAttributeIds))
    throw new Error('invalid-combination-law:attribute-kinds');
  const overlap = law.extensiveAttributeIds.filter((id) => law.intensiveAttributeIds.includes(id));
  if (overlap.length > 0) throw new Error('invalid-combination-law:attribute-kind-conflict');
  if (law.hiddenParameterSlot !== 'definition-seed-v1')
    throw new Error('invalid-combination-law:hidden-parameter-slot');
  if (law.masterySlot !== 'tier-nominal-v1')
    throw new Error('invalid-combination-law:mastery-slot');
  const technique = law.technique;
  if (!isRecord(technique) || !isName(technique.knobId))
    throw new Error('invalid-combination-law:technique');
  if (
    !isFinite(technique.value) ||
    !isFinite(technique.min) ||
    !isFinite(technique.max) ||
    technique.max < technique.min ||
    technique.value < technique.min ||
    technique.value > technique.max
  )
    throw new Error('invalid-combination-law:technique-bounds');
}

/** Throws `invalid-quantified-batch-key:<detail>`. */
export function assertQuantifiedAttributeBatchKey(key: QuantifiedAttributeBatchKey): void {
  if (!isRecord(key)) throw new Error('invalid-quantified-batch-key:shape');
  if (!isName(key.commodity)) throw new Error('invalid-quantified-batch-key:commodity');
  if (!isRecord(key.attributes)) throw new Error('invalid-quantified-batch-key:attributes');
  if (Object.keys(key.attributes).length === 0)
    throw new Error('invalid-quantified-batch-key:empty');
  for (const [attributeId, value] of Object.entries(key.attributes)) {
    if (!isName(attributeId)) throw new Error('invalid-quantified-batch-key:attribute');
    if (!isFinite(value)) throw new Error(`invalid-quantified-batch-key:value:${attributeId}`);
  }
  if (key.qualityTier !== undefined && !isFinite(key.qualityTier))
    throw new Error('invalid-quantified-batch-key:quality-tier');
  if (
    key.revealedAt !== undefined &&
    key.revealedAt !== 'on-use' &&
    key.revealedAt !== 'on-inspection'
  )
    throw new Error('invalid-quantified-batch-key:reveal-timing');
}
