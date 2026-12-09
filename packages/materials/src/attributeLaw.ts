/**
 * `attribute-law-evaluation-v1`: the deterministic evaluator for the closed combination-law family.
 *
 * The contract (`combinationLaws.ts`) fixes the closed primitive set. This module gives it one
 * exact meaning so `definition-audit-v3` can prove properties instead of sampling:
 *
 * - each declared output attribute dimension is evaluated by the primitive pipeline in order;
 * - `weighted`/`min` read the named input commodities' coordinates on that dimension;
 * - `threshold`/`saturate` act on the running value (monotone, piecewise linear, saturating);
 * - a bounded multiplier folds in the technique knob and the two frozen slots (local hidden
 *   parameter, continuous mastery). W2a passes the definition seed's default and the tier's
 *   nominal value; W2b fills the same slots with real values.
 * - extensive dimensions are capped by the conserved input total (`sum quantity * coordinate`), so
 *   a law can never create mass, energy or volume; intensive dimensions are clamped into their
 *   declared bounds (bounded mixing).
 *
 * The function reads no clock, no environment and no randomness: time, seeds and the two slot
 * values are arguments supplied by `world` (AGENTS.md §4). The output is a pure function of
 * `(law, dimensions, inputs, setting)`.
 */
import type { AttributeDimension } from '@aivilization/economy';
import type { CombinationLaw, LawPrimitive } from './combinationLaws';

export const ATTRIBUTE_LAW_EVALUATION_VERSION = 'attribute-law-evaluation-v1' as const;
export type AttributeLawEvaluationVersion = typeof ATTRIBUTE_LAW_EVALUATION_VERSION;

/** Numerical tolerance for conservation and bound checks; the audit uses the same constant. */
export const ATTRIBUTE_LAW_EPSILON = 1e-9;

/** Bounded effect of the technique knob: nominal maps to 1, the endpoints to `MIN`/`MAX`. */
const TECHNIQUE_FACTOR_MIN = 0.75;
const TECHNIQUE_FACTOR_MAX = 1.25;
/** A local hidden parameter in [-1, 1] shifts the yield by at most this fraction. */
const HIDDEN_PARAMETER_SPAN = 0.1;
/** Mastery 0 is this fraction of nominal; mastery 1 is nominal. */
const MASTERY_FACTOR_MIN = 0.6;

/** One reachable setting of a law: the technique knob and the two frozen slots. */
export type AttributeLawSetting = {
  readonly techniqueValue: number;
  readonly hiddenParameter: number;
  readonly mastery: number;
};

/** One named input batch the law consumes. Quantities are unit-free numbers. */
export type AttributeLawInput = {
  readonly commodity: string;
  readonly quantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
};

export type AttributeLawEvaluation = {
  readonly version: AttributeLawEvaluationVersion;
  readonly coordinates: Readonly<Record<string, number>>;
  readonly quantity: number;
  /** Per-dimension conserved input total; defined for extensive dimensions. */
  readonly inputTotals: Readonly<Record<string, number>>;
  readonly factor: number;
  readonly setting: AttributeLawSetting;
};

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const clamp01 = (value: number): number => clamp(value, 0, 1);

/** The setting W2a uses: the definition's technique default, no hidden shift, nominal mastery. */
export function nominalAttributeLawSetting(law: CombinationLaw): AttributeLawSetting {
  return { techniqueValue: law.technique.value, hiddenParameter: 0, mastery: 1 };
}

/** Throws `invalid-attribute-law-setting:<detail>`. */
export function assertAttributeLawSetting(law: CombinationLaw, setting: AttributeLawSetting): void {
  if (!isFinite(setting.techniqueValue)) throw new Error('invalid-attribute-law-setting:technique');
  if (setting.techniqueValue < law.technique.min || setting.techniqueValue > law.technique.max)
    throw new Error('invalid-attribute-law-setting:technique-out-of-bounds');
  if (
    !isFinite(setting.hiddenParameter) ||
    setting.hiddenParameter < -1 ||
    setting.hiddenParameter > 1
  )
    throw new Error('invalid-attribute-law-setting:hidden-parameter');
  if (!isFinite(setting.mastery) || setting.mastery < 0 || setting.mastery > 1)
    throw new Error('invalid-attribute-law-setting:mastery');
}

/**
 * Every setting the audit must consider. The pipeline is monotone in each parameter, so the
 * endpoints bound the interior; the nominal value is added because the town actually runs it.
 */
export function reachableAttributeLawSettings(
  law: CombinationLaw,
  options: {
    readonly techniqueValues?: readonly number[];
    readonly hiddenParameterValues?: readonly number[];
    readonly masteryValues?: readonly number[];
  } = {},
): readonly AttributeLawSetting[] {
  const techniqueValues = options.techniqueValues ?? [
    law.technique.min,
    law.technique.value,
    law.technique.max,
  ];
  const hiddenParameterValues = options.hiddenParameterValues ?? [-1, 0, 1];
  const masteryValues = options.masteryValues ?? [0, 1];
  const settings: AttributeLawSetting[] = [];
  const seen = new Set<string>();
  for (const techniqueValue of techniqueValues)
    for (const hiddenParameter of hiddenParameterValues)
      for (const mastery of masteryValues) {
        const setting = { techniqueValue, hiddenParameter, mastery };
        const id = `${techniqueValue}:${hiddenParameter}:${mastery}`;
        if (seen.has(id)) continue;
        seen.add(id);
        settings.push(setting);
      }
  return settings;
}

/** The bounded multiplier the technique knob and the two slots apply to the primitive result. */
export function attributeLawFactor(law: CombinationLaw, setting: AttributeLawSetting): number {
  const span = law.technique.max - law.technique.min;
  const normalized = span <= 0 ? 0 : (setting.techniqueValue - law.technique.min) / span;
  const technique =
    TECHNIQUE_FACTOR_MIN + (TECHNIQUE_FACTOR_MAX - TECHNIQUE_FACTOR_MIN) * clamp01(normalized);
  const hidden = 1 + HIDDEN_PARAMETER_SPAN * setting.hiddenParameter;
  const mastery = MASTERY_FACTOR_MIN + (1 - MASTERY_FACTOR_MIN) * setting.mastery;
  return technique * hidden * mastery;
}

function primitiveValue(
  primitive: LawPrimitive,
  dimensionId: string,
  coordinateOf: (commodity: string) => Readonly<Record<string, number>>,
  running: number,
): number {
  switch (primitive.kind) {
    case 'weighted': {
      let value = 0;
      for (let index = 0; index < primitive.inputIds.length; index += 1) {
        const inputId = primitive.inputIds[index];
        const weight = primitive.weights[index];
        if (inputId === undefined || weight === undefined)
          throw new Error('invalid-attribute-law:weighted-shape');
        value += weight * (coordinateOf(inputId)[dimensionId] ?? 0);
      }
      return value;
    }
    case 'min': {
      let value = Number.POSITIVE_INFINITY;
      for (const inputId of primitive.inputIds)
        value = Math.min(value, coordinateOf(inputId)[dimensionId] ?? 0);
      return value;
    }
    case 'threshold':
      return running < primitive.threshold ? 0 : primitive.slope * (running - primitive.threshold);
    case 'saturate':
      // Piecewise linear and saturating: slope `cap / halfSaturation` up to the half point, then a
      // flat cap. Monotone and bounded, so endpoint settings still bound the interior.
      return Math.min(
        primitive.cap,
        (primitive.cap / primitive.halfSaturation) * Math.max(0, running),
      );
  }
}

/**
 * Evaluate one law against named input points. Throws `attribute-law-*` for a broken input; a
 * valid evaluation always lies inside every declared dimension bound and never exceeds the
 * conserved extensive input total.
 */
export function evaluateCombinationLaw(input: {
  readonly law: CombinationLaw;
  readonly dimensions: readonly AttributeDimension[];
  readonly inputs: readonly AttributeLawInput[];
  readonly quantity: number;
  readonly setting?: AttributeLawSetting;
}): AttributeLawEvaluation {
  const { law, dimensions, inputs, quantity } = input;
  if (!isFinite(quantity) || quantity < 0) throw new Error('attribute-law-invalid-quantity');
  if (inputs.length === 0) throw new Error('attribute-law-no-inputs');
  const setting = input.setting ?? nominalAttributeLawSetting(law);
  assertAttributeLawSetting(law, setting);

  const byCommodity = new Map<string, Readonly<Record<string, number>>>();
  const totalQuantityByCommodity = new Map<string, number>();
  for (const entry of inputs) {
    if (!isFinite(entry.quantity) || entry.quantity < 0)
      throw new Error(`attribute-law-invalid-input-quantity:${entry.commodity}`);
    if (entry.coordinates === null || typeof entry.coordinates !== 'object')
      throw new Error(`attribute-law-invalid-input-coordinates:${entry.commodity}`);
    byCommodity.set(entry.commodity, entry.coordinates);
    totalQuantityByCommodity.set(
      entry.commodity,
      (totalQuantityByCommodity.get(entry.commodity) ?? 0) + entry.quantity,
    );
  }
  const coordinateOf = (commodity: string): Readonly<Record<string, number>> => {
    const coordinates = byCommodity.get(commodity);
    if (coordinates === undefined) throw new Error(`attribute-law-unknown-input:${commodity}`);
    return coordinates;
  };
  // Touch every referenced input now so a missing commodity fails before a partial result exists.
  for (const primitive of law.primitives) {
    if (primitive.kind === 'weighted' || primitive.kind === 'min')
      for (const inputId of primitive.inputIds) coordinateOf(inputId);
    else coordinateOf(primitive.inputId);
  }

  const factor = attributeLawFactor(law, setting);
  const inputTotals: Record<string, number> = {};
  for (const dimension of dimensions)
    if (dimension.kind === 'extensive') {
      let total = 0;
      for (const entry of inputs) total += entry.quantity * (entry.coordinates[dimension.id] ?? 0);
      inputTotals[dimension.id] = total;
    }

  const coordinates: Record<string, number> = {};
  for (const dimension of dimensions) {
    let running = 0;
    for (const primitive of law.primitives)
      running = primitiveValue(primitive, dimension.id, coordinateOf, running);
    let adjusted = running * factor;
    if (dimension.kind === 'extensive') {
      // Extensive conservation: the batch can never hold more of the dimension than it took in.
      const perUnitCap = quantity > 0 ? (inputTotals[dimension.id] ?? 0) / quantity : 0;
      adjusted = Math.min(adjusted, perUnitCap);
    }
    coordinates[dimension.id] = clamp(adjusted, dimension.min, dimension.max);
  }

  return {
    version: ATTRIBUTE_LAW_EVALUATION_VERSION,
    coordinates,
    quantity,
    inputTotals,
    factor,
    setting,
  };
}

/**
 * Whether an evaluation satisfies extensive conservation and the declared bounds. The evaluator
 * enforces both, so this is the independent witness `definition-audit-v3` checks against.
 */
export function attributeLawWithinConservation(
  law: CombinationLaw,
  dimensions: readonly AttributeDimension[],
  evaluation: AttributeLawEvaluation,
): { readonly ok: boolean; readonly detail: string } {
  const extensive = new Set(law.extensiveAttributeIds);
  for (const dimension of dimensions) {
    const coordinate = evaluation.coordinates[dimension.id];
    if (coordinate === undefined) return { ok: false, detail: `missing-dimension:${dimension.id}` };
    if (
      coordinate < dimension.min - ATTRIBUTE_LAW_EPSILON ||
      coordinate > dimension.max + ATTRIBUTE_LAW_EPSILON
    )
      return { ok: false, detail: `out-of-bounds:${dimension.id}:${coordinate}` };
    if (extensive.has(dimension.id)) {
      const conserved = (evaluation.inputTotals[dimension.id] ?? 0) + ATTRIBUTE_LAW_EPSILON;
      if (evaluation.quantity * coordinate > conserved)
        return {
          ok: false,
          detail: `extensive-over-input:${dimension.id}:${evaluation.quantity * coordinate}>${conserved}`,
        };
    }
  }
  return { ok: true, detail: '' };
}
