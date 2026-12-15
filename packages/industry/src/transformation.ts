/**
 * `transformation-law-v1`: the frozen contract of the closed production-method families.
 *
 * A method is definition data: requirements in, bounded rules for the output profile, work,
 * energy, duration, byproducts, tools and site capacity out. The resident chooses a method, legal
 * parameters and input batches; they never write result attributes. The pure evaluator lives
 * behind `TransformationEvaluator` and is implemented in the laws step; S0 only freezes shapes,
 * validators and the evaluator interface so later steps do not version every caller.
 */
import {
  assertRequirement,
  assertUseSpaceTerms,
  type BatchProfile,
  type Requirement,
  type UseSpaceTerms,
} from './useSpace';

export const TRANSFORMATION_LAW_VERSION = 'transformation-law-v1' as const;
export type TransformationLawVersion = typeof TRANSFORMATION_LAW_VERSION;

/** The closed method families. A new family is a new contract version, never a new string. */
export const METHOD_FAMILIES = [
  'mix',
  'heat',
  'cut',
  'assemble',
  'refine',
  'grow',
  'extract',
] as const;
export type MethodFamily = (typeof METHOD_FAMILIES)[number];

/** The skill labels the existing process vocabulary shares. */
export const INDUSTRY_SKILL_TIERS = ['general', 'skilled', 'professional'] as const;
export type IndustrySkillTier = (typeof INDUSTRY_SKILL_TIERS)[number];

/** A bounded parameter the resident may choose; omitting it takes `defaultValue`. */
export type MethodParameterSpec = {
  readonly id: string;
  readonly min: number;
  readonly max: number;
  readonly defaultValue: number;
  readonly unit?: string;
};

export type MethodInputRole = 'material' | 'fuel' | 'auxiliary';

/** One input slot: a requirement rather than a named commodity, plus its role in the method. */
export type MethodInputSlot = {
  readonly slotId: string;
  readonly role: MethodInputRole;
  readonly requirement: Requirement;
};

/**
 * Closed monotone/bounded primitives. `weighted` and `min` read the quantity-weighted coordinates
 * of the named input slots on the output dimension; `threshold` and `saturate` act on the running
 * value, exactly as the existing attribute-law family does. Slots are resolved by the evaluator
 * before a primitive runs.
 */
export type MethodPrimitive =
  | {
      readonly kind: 'weighted';
      readonly slotIds: readonly string[];
      readonly weights: readonly number[];
    }
  | { readonly kind: 'min'; readonly slotIds: readonly string[] }
  | { readonly kind: 'threshold'; readonly threshold: number; readonly slope: number }
  | { readonly kind: 'saturate'; readonly cap: number; readonly halfSaturation: number };

/** The rule that computes one output dimension from the method's inputs. */
export type DimensionRule = {
  readonly dimensionId: string;
  readonly primitives: readonly MethodPrimitive[];
};

/** A bounded parameter multiplier on one output dimension (interpolated inside its spec range). */
export type ParameterEffect = {
  readonly parameterId: string;
  readonly dimensionId: string;
  readonly minMultiplier: number;
  readonly maxMultiplier: number;
};

export type MethodDifficultyRule = {
  readonly dimensionId: string;
  readonly minMultiplier: number;
  readonly maxMultiplier: number;
};

export type MethodWorkRule = {
  readonly baseMsPerBatch: number;
  readonly minWorkMs: number;
  readonly difficulty?: MethodDifficultyRule;
};

export type MethodEnergyRule = {
  readonly requiredPerBatch: number;
  /** Conversion efficiency in basis points (1..10000); the rest is recorded as loss. */
  readonly efficiencyBps: number;
};

export type MethodDurationRule = {
  readonly durationMsPerBatch: number;
};

export type MethodByproductRule = {
  readonly byproductId: string;
  readonly quantityPerBatch: number;
  readonly profileRules: readonly DimensionRule[];
};

export type MethodToolRule = {
  readonly dimensionId: string;
  readonly minCapability: number;
  readonly maxTimeSavingBps: number;
  readonly wearPerBatch: number;
};
/** The law's bounded tool time saving: capability times the rule's ceiling, in basis points. */
export function toolTimeSavingBps(rule: MethodToolRule, capability: number): number {
  const bounded = Math.min(1, Math.max(0, Number.isFinite(capability) ? capability : 0));
  return Math.round(rule.maxTimeSavingBps * bounded);
}

/** Combined work-time factor for the selected tools on the method's tool rules. */
export function toolTimeSavingFactor(
  rules: readonly MethodToolRule[],
  capabilities: readonly number[],
): number {
  let factor = 1;
  for (let index = 0; index < rules.length; index += 1)
    factor *= 1 - toolTimeSavingBps(rules[index]!, capabilities[index] ?? 0) / 10_000;
  return factor;
}

export const METHOD_CAPACITY_SEMANTICS = ['time-slot', 'area-season', 'storage'] as const;
export type MethodCapacitySemantics = (typeof METHOD_CAPACITY_SEMANTICS)[number];

export type MethodCapacityRequirement = {
  readonly semantics: MethodCapacitySemantics;
  readonly facilityKind: string;
  readonly slots?: number;
  readonly areaSqm?: number;
  readonly seasons?: readonly string[];
  readonly maxQuantity?: number;
  readonly maxKinds?: number;
};

export type MethodOutputRule = {
  readonly unitsPerBatch: number;
  /** Optional cap on output units per input unit, enforced by the evaluator. */
  readonly maxPerInputUnit?: number;
};

export type MethodSpec = {
  readonly version: typeof TRANSFORMATION_LAW_VERSION;
  readonly methodId: string;
  readonly family: MethodFamily;
  readonly inputs: readonly MethodInputSlot[];
  readonly parameters: readonly MethodParameterSpec[];
  readonly outputQuantity: MethodOutputRule;
  readonly profileRules: readonly DimensionRule[];
  readonly parameterEffects?: readonly ParameterEffect[];
  readonly workRule: MethodWorkRule;
  readonly energyRule?: MethodEnergyRule;
  readonly durationRule?: MethodDurationRule;
  readonly byproducts: readonly MethodByproductRule[];
  readonly toolRules: readonly MethodToolRule[];
  readonly skillTier: IndustrySkillTier;
  readonly capacityRequirement: MethodCapacityRequirement;
  readonly shelfLifeMs?: number;
};

const isArray = (value: unknown): boolean => Array.isArray(value);
const isUnknownArray = (value: unknown): value is readonly unknown[] => Array.isArray(value);

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isPositive = (value: unknown): value is number => isFinite(value) && value > 0;

const isNonNegative = (value: unknown): value is number => isFinite(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 10_000;

const isDimensionUnit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function assertNonEmptyStringArray(value: unknown, path: string): void {
  if (!isUnknownArray(value) || value.length === 0) throw new Error(`${path}:empty`);
  for (const item of value) if (!isName(item)) throw new Error(`${path}:name`);
}

function assertPrimitive(primitive: MethodPrimitive, path: string): void {
  if (!isRecord(primitive)) throw new Error(`${path}:shape`);
  switch (primitive.kind) {
    case 'weighted': {
      if (!isArray(primitive.slotIds) || primitive.slotIds.length === 0)
        throw new Error(`${path}:slots`);
      if (!isArray(primitive.weights) || primitive.weights.length !== primitive.slotIds.length)
        throw new Error(`${path}:weights`);
      for (const slotId of primitive.slotIds) if (!isName(slotId)) throw new Error(`${path}:slot`);
      for (const weight of primitive.weights)
        if (!isNonNegative(weight)) throw new Error(`${path}:weight`);
      return;
    }
    case 'min': {
      if (!isArray(primitive.slotIds) || primitive.slotIds.length === 0)
        throw new Error(`${path}:slots`);
      for (const slotId of primitive.slotIds) if (!isName(slotId)) throw new Error(`${path}:slot`);
      return;
    }
    case 'threshold': {
      if (!isFinite(primitive.threshold) || !isNonNegative(primitive.slope))
        throw new Error(`${path}:threshold`);
      return;
    }
    case 'saturate': {
      if (!isPositive(primitive.cap) || !isPositive(primitive.halfSaturation))
        throw new Error(`${path}:saturate`);
      return;
    }
    default:
      throw new Error(`${path}:kind:${String((primitive as { kind?: unknown }).kind)}`);
  }
}

function assertProfileRules(
  rules: readonly DimensionRule[],
  slotIds: ReadonlySet<string>,
  path: string,
): void {
  if (!isArray(rules) || rules.length === 0) throw new Error(`${path}:empty`);
  const seenDimensions = new Set<string>();
  for (const [index, rule] of rules.entries()) {
    if (!isRecord(rule)) throw new Error(`${path}:${index}:shape`);
    if (!isName(rule.dimensionId)) throw new Error(`${path}:${index}:dimension`);
    if (seenDimensions.has(rule.dimensionId))
      throw new Error(`${path}:${index}:duplicate-dimension:${rule.dimensionId}`);
    seenDimensions.add(rule.dimensionId);
    if (!isArray(rule.primitives) || rule.primitives.length === 0)
      throw new Error(`${path}:${index}:primitives`);
    for (const primitive of rule.primitives) {
      assertPrimitive(primitive, `${path}:${index}:primitive`);
      if (primitive.kind === 'weighted' || primitive.kind === 'min')
        for (const slotId of primitive.slotIds)
          if (!slotIds.has(slotId)) throw new Error(`${path}:${index}:unknown-slot:${slotId}`);
    }
  }
}

function assertCapacity(capacity: MethodCapacityRequirement, path: string): void {
  if (!isRecord(capacity)) throw new Error(`${path}:shape`);
  if (!(METHOD_CAPACITY_SEMANTICS as readonly unknown[]).includes(capacity.semantics))
    throw new Error(`${path}:semantics:${String(capacity.semantics)}`);
  if (!isName(capacity.facilityKind)) throw new Error(`${path}:facility-kind`);
  switch (capacity.semantics) {
    case 'time-slot':
      if (
        capacity.slots !== undefined &&
        (!Number.isSafeInteger(capacity.slots) || capacity.slots < 1)
      )
        throw new Error(`${path}:slots`);
      return;
    case 'area-season':
      if (capacity.areaSqm !== undefined && !isPositive(capacity.areaSqm))
        throw new Error(`${path}:area`);
      if (capacity.seasons !== undefined)
        assertNonEmptyStringArray(capacity.seasons, `${path}:seasons`);
      return;
    case 'storage':
      if (capacity.maxQuantity !== undefined && !isPositive(capacity.maxQuantity))
        throw new Error(`${path}:max-quantity`);
      if (
        capacity.maxKinds !== undefined &&
        (!Number.isSafeInteger(capacity.maxKinds) || capacity.maxKinds < 1)
      )
        throw new Error(`${path}:max-kinds`);
      return;
  }
}

/** Throws `invalid-method-spec:<detail>`. */
export function assertMethodSpec(spec: MethodSpec): void {
  if (!isRecord(spec)) throw new Error('invalid-method-spec:shape');
  if (spec.version !== TRANSFORMATION_LAW_VERSION)
    throw new Error(`invalid-method-spec:version:${String(spec.version)}`);
  if (!isName(spec.methodId)) throw new Error('invalid-method-spec:id');
  if (!(METHOD_FAMILIES as readonly unknown[]).includes(spec.family))
    throw new Error(`invalid-method-spec:family:${String(spec.family)}`);
  if (!isArray(spec.inputs) || spec.inputs.length === 0)
    throw new Error('invalid-method-spec:inputs');
  const slotIds = new Set<string>();
  for (const slot of spec.inputs) {
    if (!isRecord(slot)) throw new Error('invalid-method-spec:input:shape');
    if (!isName(slot.slotId)) throw new Error('invalid-method-spec:input:slot');
    if (slotIds.has(slot.slotId))
      throw new Error(`invalid-method-spec:input:duplicate:${slot.slotId}`);
    slotIds.add(slot.slotId);
    if (!['material', 'fuel', 'auxiliary'].includes(slot.role))
      throw new Error(`invalid-method-spec:input:role:${String(slot.role)}`);
    if (!isRecord(slot.requirement)) throw new Error(`invalid-method-spec:input:requirement`);
    try {
      assertRequirement(slot.requirement);
    } catch (error) {
      throw new Error(
        `invalid-method-spec:input:requirement:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!isArray(spec.parameters)) throw new Error('invalid-method-spec:parameters');
  const parameterIds = new Set<string>();
  for (const parameter of spec.parameters) {
    if (!isRecord(parameter)) throw new Error('invalid-method-spec:parameter:shape');
    if (!isName(parameter.id)) throw new Error('invalid-method-spec:parameter:id');
    if (parameterIds.has(parameter.id))
      throw new Error(`invalid-method-spec:parameter:duplicate:${parameter.id}`);
    parameterIds.add(parameter.id);
    if (!isFinite(parameter.min) || !isFinite(parameter.max) || parameter.max <= parameter.min)
      throw new Error(`invalid-method-spec:parameter:bounds:${parameter.id}`);
    if (
      !isFinite(parameter.defaultValue) ||
      parameter.defaultValue < parameter.min ||
      parameter.defaultValue > parameter.max
    )
      throw new Error(`invalid-method-spec:parameter:default:${parameter.id}`);
    if (parameter.unit !== undefined && !isName(parameter.unit))
      throw new Error(`invalid-method-spec:parameter:unit:${parameter.id}`);
  }
  if (!isRecord(spec.outputQuantity) || !isPositive(spec.outputQuantity.unitsPerBatch))
    throw new Error('invalid-method-spec:output-quantity');
  if (
    spec.outputQuantity.maxPerInputUnit !== undefined &&
    !isPositive(spec.outputQuantity.maxPerInputUnit)
  )
    throw new Error('invalid-method-spec:output-cap');
  assertProfileRules(spec.profileRules, slotIds, 'invalid-method-spec:profile');
  const dimensionIds = new Set(spec.profileRules.map((rule) => rule.dimensionId));
  const effectKeys = new Set<string>();
  for (const effect of spec.parameterEffects ?? []) {
    if (!isRecord(effect)) throw new Error('invalid-method-spec:effect:shape');
    if (!parameterIds.has(effect.parameterId))
      throw new Error(`invalid-method-spec:effect:parameter:${effect.parameterId}`);
    if (!dimensionIds.has(effect.dimensionId))
      throw new Error(`invalid-method-spec:effect:dimension:${effect.dimensionId}`);
    if (!isPositive(effect.minMultiplier) || !isPositive(effect.maxMultiplier))
      throw new Error(`invalid-method-spec:effect:multiplier:${effect.parameterId}`);
    const key = `${effect.parameterId}:${effect.dimensionId}`;
    if (effectKeys.has(key)) throw new Error(`invalid-method-spec:effect:duplicate:${key}`);
    effectKeys.add(key);
  }
  if (!isRecord(spec.workRule) || !isPositive(spec.workRule.baseMsPerBatch))
    throw new Error('invalid-method-spec:work');
  if (!Number.isSafeInteger(spec.workRule.minWorkMs) || spec.workRule.minWorkMs < 1)
    throw new Error('invalid-method-spec:min-work');
  if (spec.workRule.difficulty !== undefined) {
    const difficulty = spec.workRule.difficulty;
    if (!isRecord(difficulty) || !isName(difficulty.dimensionId))
      throw new Error('invalid-method-spec:difficulty');
    if (!isPositive(difficulty.minMultiplier) || !isPositive(difficulty.maxMultiplier))
      throw new Error('invalid-method-spec:difficulty:multiplier');
  }
  if (spec.family === 'heat' && spec.energyRule === undefined)
    throw new Error('invalid-method-spec:heat:energy-required');
  if (spec.energyRule !== undefined) {
    if (!isPositive(spec.energyRule.requiredPerBatch))
      throw new Error('invalid-method-spec:energy:required');
    if (!isBps(spec.energyRule.efficiencyBps))
      throw new Error('invalid-method-spec:energy:efficiency');
  }
  if (spec.durationRule !== undefined) {
    if (
      !Number.isSafeInteger(spec.durationRule.durationMsPerBatch) ||
      spec.durationRule.durationMsPerBatch < 0
    )
      throw new Error('invalid-method-spec:duration');
  }
  if (!isArray(spec.byproducts)) throw new Error('invalid-method-spec:byproducts');
  const byproductIds = new Set<string>();
  for (const byproduct of spec.byproducts) {
    if (!isRecord(byproduct)) throw new Error('invalid-method-spec:byproduct:shape');
    if (!isName(byproduct.byproductId)) throw new Error('invalid-method-spec:byproduct:id');
    if (byproductIds.has(byproduct.byproductId))
      throw new Error(`invalid-method-spec:byproduct:duplicate:${byproduct.byproductId}`);
    byproductIds.add(byproduct.byproductId);
    if (!isPositive(byproduct.quantityPerBatch))
      throw new Error(`invalid-method-spec:byproduct:quantity:${byproduct.byproductId}`);
    assertProfileRules(
      byproduct.profileRules,
      slotIds,
      `invalid-method-spec:byproduct:${byproduct.byproductId}`,
    );
  }
  if (!isArray(spec.toolRules)) throw new Error('invalid-method-spec:tools');
  const toolDimensions = new Set<string>();
  for (const tool of spec.toolRules) {
    if (!isRecord(tool)) throw new Error('invalid-method-spec:tool:shape');
    if (!isName(tool.dimensionId)) throw new Error('invalid-method-spec:tool:dimension');
    if (toolDimensions.has(tool.dimensionId))
      throw new Error(`invalid-method-spec:tool:duplicate:${tool.dimensionId}`);
    toolDimensions.add(tool.dimensionId);
    if (!isDimensionUnit(tool.minCapability)) throw new Error('invalid-method-spec:tool:min');
    if (
      typeof tool.maxTimeSavingBps !== 'number' ||
      !Number.isSafeInteger(tool.maxTimeSavingBps) ||
      tool.maxTimeSavingBps < 0 ||
      tool.maxTimeSavingBps > 10_000
    )
      throw new Error('invalid-method-spec:tool:saving');
    if (!isPositive(tool.wearPerBatch)) throw new Error('invalid-method-spec:tool:wear');
  }
  if (!(INDUSTRY_SKILL_TIERS as readonly unknown[]).includes(spec.skillTier))
    throw new Error(`invalid-method-spec:skill:${String(spec.skillTier)}`);
  assertCapacity(spec.capacityRequirement, 'invalid-method-spec:capacity');
  if (
    spec.shelfLifeMs !== undefined &&
    (!Number.isSafeInteger(spec.shelfLifeMs) || spec.shelfLifeMs <= 0)
  )
    throw new Error('invalid-method-spec:shelf-life');
}

/** One batch an evaluator consumes from a slot. */
export type MethodEvaluationBatch = {
  readonly slotId: string;
  readonly batch: BatchProfile;
  readonly quantity: number;
};

export type MethodEvaluationTool = {
  readonly batchId: string;
  readonly capabilities: Readonly<Record<string, number>>;
  readonly durability: number;
};

export type MethodEvaluationEnvironment = {
  /** Deterministic hidden parameter in [-1, 1] supplied by the world from the trial seed. */
  readonly hiddenParameter?: number;
  readonly areaUnits?: number;
  readonly seasons?: readonly string[];
  /** Remaining natural stock for grow/extract; tracked by the owning context, never invented. */
  readonly naturalStockAvailable?: number;
};

export type MethodEvaluationInput = {
  readonly spec: MethodSpec;
  readonly space: UseSpaceTerms;
  readonly batches: readonly MethodEvaluationBatch[];
  readonly parameters: Readonly<Record<string, number>>;
  /** Worker proficiency in [0, 1] from the existing work-proficiency facts. */
  readonly workerProficiency: number;
  readonly tools: readonly MethodEvaluationTool[];
  readonly batchesToMake: number;
  readonly environment?: MethodEvaluationEnvironment;
};

export type MethodEvaluationConsumption = {
  readonly slotId: string;
  readonly batchId: string;
  readonly definitionId: string;
  readonly quantity: number;
};

export type MethodEvaluationOutput = {
  readonly definitionId?: string;
  readonly quantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
  readonly provenanceDepth: number;
};

export type MethodEvaluationByproduct = {
  readonly byproductId: string;
  readonly quantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
};

export type MethodEvaluationToolWear = {
  readonly batchId: string;
  readonly wear: number;
  readonly remainingDurability: number;
};

export type MethodEvaluationOutcome = 'success' | 'degraded' | 'failed';

export type MethodEvaluationEnvironmentUsed = {
  readonly areaUnits?: number;
  readonly seasons?: readonly string[];
  readonly naturalStock?: number;
};

export type MethodEvaluationSuccess = {
  readonly ok: true;
  readonly consumed: readonly MethodEvaluationConsumption[];
  readonly output: MethodEvaluationOutput;
  readonly byproducts: readonly MethodEvaluationByproduct[];
  readonly workMs: number;
  readonly durationMs: number;
  readonly energyUsed: number;
  readonly energyLoss?: number;
  readonly toolWear: readonly MethodEvaluationToolWear[];
  /** The trial's physical outcome: a failed trial still consumes its inputs and time. */
  readonly outcome?: MethodEvaluationOutcome;
  readonly failureReason?: string;
  readonly environmentUsed?: MethodEvaluationEnvironmentUsed;
};

export type MethodEvaluationRefusal = {
  readonly ok: false;
  readonly reason: string;
};

export type MethodEvaluation = MethodEvaluationSuccess | MethodEvaluationRefusal;

/**
 * Pure evaluation port. It reads no clock, randomness, environment or I/O; all facts arrive in the
 * input. The laws step implements the closed families behind this interface.
 */
export interface TransformationEvaluator {
  evaluate(input: MethodEvaluationInput): MethodEvaluation;
}

/** The dimensions a method might read; exposed for the evaluator and contract tests. */
export function methodDimensionIds(spec: MethodSpec): readonly string[] {
  const ids = new Set<string>(spec.profileRules.map((rule) => rule.dimensionId));
  for (const byproduct of spec.byproducts)
    for (const rule of byproduct.profileRules) ids.add(rule.dimensionId);
  for (const tool of spec.toolRules) ids.add(tool.dimensionId);
  return [...ids];
}

/** Validate that every dimension a method declares belongs to the given use space. */
export function methodFitsUseSpace(spec: MethodSpec, space: UseSpaceTerms): boolean {
  const dimensions = new Map(space.dimensions.map((dimension) => [dimension.id, dimension]));
  for (const dimensionId of methodDimensionIds(spec)) {
    const dimension = dimensions.get(dimensionId);
    if (dimension === undefined) return false;
    if (
      spec.toolRules.some((tool) => tool.dimensionId === dimensionId) &&
      dimension.category !== 'capability'
    )
      return false;
  }
  for (const tool of spec.toolRules) {
    const dimension = dimensions.get(tool.dimensionId);
    if (dimension === undefined || dimension.max < tool.minCapability) return false;
  }
  return true;
}

/** Structural check of a trial-suggestion's method reference (also used by the menu adapter). */
export function methodParameterDefaults(spec: MethodSpec): Readonly<Record<string, number>> {
  return Object.fromEntries(
    spec.parameters.map((parameter) => [parameter.id, parameter.defaultValue]),
  );
}

/** Throws `invalid-method-parameters:<detail>`. */
export function assertMethodParameters(
  spec: MethodSpec,
  parameters: Readonly<Record<string, number>>,
): void {
  for (const [id, value] of Object.entries(parameters)) {
    const specEntry = spec.parameters.find((parameter) => parameter.id === id);
    if (specEntry === undefined) throw new Error(`invalid-method-parameters:unknown:${id}`);
    if (!isFinite(value) || value < specEntry.min || value > specEntry.max)
      throw new Error(`invalid-method-parameters:bounds:${id}`);
  }
}

/** Validate the batch/tool references a suggestion names against the method's slots. */
export function assertMethodEvaluationInputShape(input: MethodEvaluationInput): void {
  assertMethodSpec(input.spec);
  assertUseSpaceTerms(input.space);
  if (!isPositive(input.batchesToMake)) throw new Error('invalid-method-input:batches');
  if (!isDimensionUnit(input.workerProficiency))
    throw new Error('invalid-method-input:proficiency');
  assertMethodParameters(input.spec, input.parameters);
  const slots = new Set(input.spec.inputs.map((slot) => slot.slotId));
  for (const consumed of input.batches) {
    if (!slots.has(consumed.slotId))
      throw new Error(`invalid-method-input:unknown-slot:${consumed.slotId}`);
    if (!isPositive(consumed.quantity)) throw new Error('invalid-method-input:quantity');
  }
}
