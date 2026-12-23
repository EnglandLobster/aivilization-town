/**
 * The closed seven-family transformation evaluator (`transformation-law-v1`).
 *
 * Given a method, real input batches with their actual profiles, chosen parameters, worker
 * proficiency, tools and a deterministic hidden parameter, it computes every output coordinate,
 * quantity, byproduct, work time, duration, energy use and tool wear. Nothing in the result is
 * self-reported: a caller cannot submit coordinates or quantities.
 *
 * The evaluator is pure: no clock, randomness, environment or I/O. Hidden variation is supplied
 * by the caller from a seeded deterministic fact. Hard precondition failures are `ok: false`
 * refusals (nothing consumed); physical trial failures are `ok: true` with `outcome: 'failed'`
 * and zero output, so the caller consumes the real inputs and records the failed fact.
 */
import { matchesRequirement, type BatchProfile, type UseSpaceTerms } from './useSpace';
import {
  assertMethodEvaluationInputShape,
  toolTimeSavingBps,
  type MethodEvaluation,
  type MethodEvaluationBatch,
  type MethodEvaluationByproduct,
  type MethodEvaluationConsumption,
  type MethodEvaluationInput,
  type MethodEvaluationOutput,
  type MethodEvaluationSuccess,
  type MethodEvaluationTool,
  type MethodEvaluationToolWear,
  type MethodEvaluationOutcome,
  type MethodSpec,
  type TransformationEvaluator,
} from './transformation';

const EPSILON = 1e-9;
const MAX_TRIAL_HIDDEN = 1;
const FAILURE_BELOW = -0.9;
const DEGRADED_BELOW = -0.6;
const ENVIRONMENT_MASS_PER_AREA = 1;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
const clamp01 = (value: number): number => clamp(value, 0, 1);
const round = (value: number): number => Math.round(value * 1e9) / 1e9;
/** Six decimals, rounded down, so the same making always reads the same and never holds more. */
const profileValue = (value: number): number => Math.floor(value * 1e6 + 1e-3) / 1e6;
const refusal = (reason: string): MethodEvaluation => ({ ok: false, reason });

type SlotConsumption = {
  readonly slotId: string;
  readonly total: number;
  readonly coordinates: Readonly<Record<string, number>>;
  readonly energyTotal: number;
  readonly entries: readonly MethodEvaluationConsumption[];
};

type ToolSelection = {
  readonly tool: MethodEvaluationTool;
  readonly wear: number;
  readonly remainingDurability: number;
  readonly capability: number;
  readonly savingBps: number;
};

function resolveParameters(
  spec: MethodSpec,
  supplied: Readonly<Record<string, number>>,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const parameter of spec.parameters) result[parameter.id] = parameter.defaultValue;
  for (const [id, value] of Object.entries(supplied)) result[id] = value;
  return result;
}

function parameterFactor(
  spec: MethodSpec,
  parameters: Readonly<Record<string, number>>,
  parameterId: string,
): number {
  const parameter = spec.parameters.find((entry) => entry.id === parameterId);
  if (parameter === undefined) return 0;
  const value = parameters[parameterId] ?? parameter.defaultValue;
  const span = parameter.max - parameter.min;
  return span <= 0 ? 0 : clamp01((value - parameter.min) / span);
}

function slotCoordinate(slot: SlotConsumption | undefined, dimensionId: string): number {
  return slot?.coordinates[dimensionId] ?? 0;
}

function evaluateRule(
  spec: MethodSpec,
  rule: MethodSpec['profileRules'][number],
  slots: ReadonlyMap<string, SlotConsumption>,
  parameters: Readonly<Record<string, number>>,
  dimensions: ReadonlyMap<string, UseSpaceTerms['dimensions'][number]>,
  hidden: number,
  outcome: MethodEvaluationOutcome,
): Record<string, number> {
  let running = 0;
  for (const primitive of rule.primitives) {
    switch (primitive.kind) {
      case 'weighted': {
        let value = 0;
        for (let index = 0; index < primitive.slotIds.length; index += 1) {
          const slotId = primitive.slotIds[index]!;
          const weight = primitive.weights[index]!;
          value += weight * slotCoordinate(slots.get(slotId), rule.dimensionId);
        }
        running = value;
        break;
      }
      case 'min': {
        let value = Number.POSITIVE_INFINITY;
        for (const slotId of primitive.slotIds)
          value = Math.min(value, slotCoordinate(slots.get(slotId), rule.dimensionId));
        running = Number.isFinite(value) ? value : 0;
        break;
      }
      case 'threshold':
        running =
          running < primitive.threshold ? 0 : primitive.slope * (running - primitive.threshold);
        break;
      case 'saturate':
        running = Math.min(
          primitive.cap,
          (primitive.cap / primitive.halfSaturation) * Math.max(0, running),
        );
        break;
    }
  }
  for (const effect of spec.parameterEffects ?? []) {
    if (effect.dimensionId !== rule.dimensionId) continue;
    const normalized = parameterFactor(spec, parameters, effect.parameterId);
    running *= effect.minMultiplier + (effect.maxMultiplier - effect.minMultiplier) * normalized;
  }
  const dimension = dimensions.get(rule.dimensionId);
  if (dimension !== undefined) {
    if (dimension.kind === 'extensive' && hidden < 0) running *= 1 + 0.02 * hidden;
    else if (dimension.kind === 'intensive') {
      const hiddenFactor = outcome === 'degraded' ? 0.85 : 1 + 0.02 * hidden;
      running *= hiddenFactor;
    }
    return { [rule.dimensionId]: clamp(running, dimension.min, dimension.max) };
  }
  return { [rule.dimensionId]: running };
}

function evaluateProfileRules(
  spec: MethodSpec,
  rules: readonly MethodSpec['profileRules'][number][],
  slots: ReadonlyMap<string, SlotConsumption>,
  parameters: Readonly<Record<string, number>>,
  space: UseSpaceTerms,
  hidden: number,
  outcome: MethodEvaluationOutcome,
): Record<string, number> {
  const dimensions = new Map(space.dimensions.map((dimension) => [dimension.id, dimension]));
  const coordinates: Record<string, number> = Object.fromEntries(
    space.dimensions.map((dimension) => [dimension.id, 0]),
  );
  const clampIntensiveToInputs =
    spec.family === 'mix' || spec.family === 'grow' || spec.family === 'extract';
  for (const rule of rules) {
    const computed = evaluateRule(spec, rule, slots, parameters, dimensions, hidden, outcome);
    if (clampIntensiveToInputs) {
      const dimension = dimensions.get(rule.dimensionId);
      if (dimension?.kind === 'intensive') {
        let inputMax = 0;
        for (const slot of slots.values())
          inputMax = Math.max(inputMax, slot.coordinates[rule.dimensionId] ?? 0);
        computed[rule.dimensionId] = clamp(
          computed[rule.dimensionId] ?? 0,
          dimension.min,
          Math.min(dimension.max, inputMax),
        );
      }
    }
    Object.assign(coordinates, computed);
  }
  return coordinates;
}

function hiddenOutcome(hidden: number): {
  readonly outcome: MethodEvaluationOutcome;
  readonly yieldFactor: number;
  readonly failureReason?: string;
} {
  if (hidden <= FAILURE_BELOW)
    return { outcome: 'failed', yieldFactor: 0, failureReason: 'hidden-parameter-miss' };
  if (hidden < DEGRADED_BELOW)
    return {
      outcome: 'degraded',
      yieldFactor: 0.7 + 0.3 * ((hidden - FAILURE_BELOW) / (DEGRADED_BELOW - FAILURE_BELOW)),
    };
  return { outcome: 'success', yieldFactor: 1 + 0.05 * hidden };
}

export function evaluateTransformation(input: MethodEvaluationInput): MethodEvaluation {
  try {
    assertMethodEvaluationInputShape(input);
  } catch (error) {
    return refusal(
      `invalid-method-input:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const { spec, space, batchesToMake } = input;
  const parameters = resolveParameters(spec, input.parameters);
  try {
    assertMethodEvaluationInputShape({ ...input, parameters });
  } catch (error) {
    return refusal(
      `invalid-method-input:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!Number.isFinite(batchesToMake) || batchesToMake <= 0)
    return refusal('invalid-method-input:batches');
  const hidden = clamp(
    Number.isFinite(input.environment?.hiddenParameter ?? 0)
      ? (input.environment?.hiddenParameter ?? 0)
      : 0,
    -MAX_TRIAL_HIDDEN,
    MAX_TRIAL_HIDDEN,
  );

  const consumed: MethodEvaluationConsumption[] = [];
  const slots = new Map<string, SlotConsumption>();
  const globalRemaining = new Map<string, number>();
  for (const entry of input.batches) {
    const key = entry.batch.batchId;
    if (!globalRemaining.has(key)) globalRemaining.set(key, entry.batch.quantity);
  }
  for (const slotSpec of spec.inputs) {
    const requirement = slotSpec.requirement;
    const required = requirement.quantity * batchesToMake;
    const entries = input.batches
      .filter((entry) => entry.slotId === slotSpec.slotId)
      .sort((left, right) =>
        left.batch.batchId < right.batch.batchId
          ? -1
          : left.batch.batchId > right.batch.batchId
            ? 1
            : 0,
      );
    for (const entry of entries) {
      if (!matchesRequirement(requirement, entry.batch))
        return refusal(`input-unmatched:${slotSpec.slotId}:${entry.batch.batchId}`);
    }
    const totalAvailable = entries.reduce(
      (sum, entry) => sum + Math.min(entry.quantity, globalRemaining.get(entry.batch.batchId) ?? 0),
      0,
    );
    if (totalAvailable + EPSILON < required) return refusal(`input-shortage:${slotSpec.slotId}`);
    let remaining = required;
    let consumedQuantity = 0;
    let energyTotal = 0;
    const coordinatesSum = new Map<string, number>();
    const slotEntries: MethodEvaluationConsumption[] = [];
    for (const entry of entries) {
      if (remaining <= EPSILON) break;
      const available = globalRemaining.get(entry.batch.batchId) ?? 0;
      const quantity = Math.min(remaining, entry.quantity, available);
      if (quantity <= EPSILON) continue;
      globalRemaining.set(entry.batch.batchId, available - quantity);
      remaining -= quantity;
      consumedQuantity += quantity;
      energyTotal += quantity * (entry.batch.coordinates['energy'] ?? 0);
      for (const [dimensionId, value] of Object.entries(entry.batch.coordinates))
        coordinatesSum.set(dimensionId, (coordinatesSum.get(dimensionId) ?? 0) + value * quantity);
      const consumption: MethodEvaluationConsumption = {
        slotId: slotSpec.slotId,
        batchId: entry.batch.batchId,
        definitionId: entry.batch.definitionId,
        quantity: round(quantity),
      };
      consumed.push(consumption);
      slotEntries.push(consumption);
    }
    const coordinates: Record<string, number> = {};
    for (const [dimensionId, sum] of coordinatesSum)
      coordinates[dimensionId] = consumedQuantity > 0 ? sum / consumedQuantity : 0;
    slots.set(slotSpec.slotId, {
      slotId: slotSpec.slotId,
      total: consumedQuantity,
      coordinates,
      energyTotal,
      entries: slotEntries,
    });
  }

  const dimensionMap = new Map(space.dimensions.map((dimension) => [dimension.id, dimension]));
  const roll = hiddenOutcome(hidden);
  const outcome = roll.outcome;

  // Energy: a heat method (or any method with an energy rule) must have real fuel energy.
  let energyUsed = 0;
  let energyLoss = 0;
  if (spec.energyRule !== undefined) {
    const fuelSlots = new Set(
      spec.inputs.filter((slot) => slot.role === 'fuel').map((slot) => slot.slotId),
    );
    let availableFuelEnergy = 0;
    for (const [slotId, slot] of slots)
      if (fuelSlots.size === 0 || fuelSlots.has(slotId)) availableFuelEnergy += slot.energyTotal;
    const useful = spec.energyRule.requiredPerBatch * batchesToMake;
    const efficiency = spec.energyRule.efficiencyBps / 10_000;
    const neededFromInputs = useful / efficiency;
    if (availableFuelEnergy + EPSILON < neededFromInputs) return refusal('energy-insufficient');
    energyUsed = round(useful);
    energyLoss = round(Math.max(0, neededFromInputs - useful));
  }

  // What a batch falls short by is missing from what each unit holds, not from the count of units.
  const kept = Math.min(1, roll.yieldFactor);
  const outputCoordinates = Object.fromEntries(
    Object.entries(
      evaluateProfileRules(spec, spec.profileRules, slots, parameters, space, hidden, outcome),
    ).map(([dimensionId, value]) => [
      dimensionId,
      profileValue(dimensionMap.get(dimensionId)?.kind === 'extensive' ? value * kept : value),
    ]),
  );

  let outputQuantity = outcome === 'failed' ? 0 : spec.outputQuantity.unitsPerBatch * batchesToMake;
  if (spec.outputQuantity.maxPerInputUnit !== undefined) {
    const totalInput = consumed.reduce((sum, entry) => sum + entry.quantity, 0);
    outputQuantity = Math.min(outputQuantity, spec.outputQuantity.maxPerInputUnit * totalInput);
  }
  outputQuantity = Math.max(0, round(outputQuantity));

  const byproducts: MethodEvaluationByproduct[] = [];
  if (outcome !== 'failed') {
    for (const rule of spec.byproducts) {
      const coordinates = evaluateProfileRules(
        spec,
        rule.profileRules,
        slots,
        parameters,
        space,
        hidden,
        outcome,
      );
      const quantity = round(rule.quantityPerBatch * batchesToMake * kept);
      if (quantity > 0) byproducts.push({ byproductId: rule.byproductId, quantity, coordinates });
    }
  }

  // Environment: grow needs area-season; extract needs a real natural stock balance.
  const environmentUsed: {
    areaUnits?: number;
    seasons?: readonly string[];
    naturalStock?: number;
  } = {};
  if (spec.family === 'grow' || spec.capacityRequirement.semantics === 'area-season') {
    const requiredArea = (spec.capacityRequirement.areaSqm ?? 1) * batchesToMake;
    const availableArea = input.environment?.areaUnits;
    if (availableArea === undefined) return refusal('area-required');
    if (!Number.isFinite(availableArea) || availableArea + EPSILON < requiredArea)
      return refusal('area-insufficient');
    const allowedSeasons = spec.capacityRequirement.seasons;
    const providedSeasons = input.environment?.seasons;
    if (allowedSeasons !== undefined && allowedSeasons.length > 0) {
      if (providedSeasons === undefined || providedSeasons.length === 0)
        return refusal('season-required');
      if (!providedSeasons.some((season) => allowedSeasons.includes(season)))
        return refusal('season-not-allowed');
    }
    environmentUsed.areaUnits = round(requiredArea);
    if (providedSeasons !== undefined) environmentUsed.seasons = [...providedSeasons];
  }
  if (spec.family === 'extract') {
    const available = input.environment?.naturalStockAvailable;
    const requiredStock = outputQuantity * Math.max(1, outputCoordinates['mass'] ?? 0);
    if (available === undefined) return refusal('natural-stock-required');
    if (!Number.isFinite(available) || available + EPSILON < requiredStock)
      return refusal('natural-stock-insufficient');
    environmentUsed.naturalStock = round(requiredStock);
  }

  // Conservation: every extensive total never grows, except the declared environment source.
  for (const dimension of space.dimensions) {
    if (dimension.kind !== 'extensive') continue;
    const inputTotal = consumed.reduce((sum, entry) => {
      const entryInput = input.batches.find(
        (candidate) =>
          candidate.batch.batchId === entry.batchId &&
          candidate.batch.definitionId === entry.definitionId,
      );
      return sum + entry.quantity * (entryInput?.batch.coordinates[dimension.id] ?? 0);
    }, 0);
    const outputTotal =
      outputQuantity * (outputCoordinates[dimension.id] ?? 0) +
      byproducts.reduce(
        (sum, byproduct) => sum + byproduct.quantity * (byproduct.coordinates[dimension.id] ?? 0),
        0,
      );
    let allowedIncrease = 0;
    if (spec.family === 'grow')
      allowedIncrease = (environmentUsed.areaUnits ?? 0) * ENVIRONMENT_MASS_PER_AREA;
    else if (spec.family === 'extract') allowedIncrease = environmentUsed.naturalStock ?? 0;
    if (outputTotal > inputTotal + allowedIncrease + 1e-6)
      return refusal(`conservation-exceeded:${dimension.id}`);
  }

  // Tools: capability thresholds, bounded time saving and real wear.
  const toolWearByBatch = new Map<string, ToolSelection>();
  const selectedForRule: ToolSelection[] = [];
  for (const rule of spec.toolRules) {
    const candidates = input.tools
      .filter((tool) => (tool.capabilities[rule.dimensionId] ?? 0) + EPSILON >= rule.minCapability)
      .map((tool) => {
        const capability = clamp01(tool.capabilities[rule.dimensionId] ?? 0);
        const savingBps = toolTimeSavingBps(rule, capability);
        const wear = rule.wearPerBatch * batchesToMake;
        const remainingDurability = tool.durability - wear;
        return { tool, capability, savingBps, wear, remainingDurability };
      })
      .sort((left, right) =>
        right.capability !== left.capability
          ? right.capability - left.capability
          : right.tool.durability !== left.tool.durability
            ? right.tool.durability - left.tool.durability
            : left.tool.batchId.localeCompare(right.tool.batchId, 'en'),
      );
    const capable = candidates[0];
    if (capable === undefined) {
      const exists = input.tools.some((tool) => (tool.capabilities[rule.dimensionId] ?? 0) > 0);
      return refusal(`${exists ? 'tool-exhausted' : 'tool-required'}:${rule.dimensionId}`);
    }
    if (capable.remainingDurability < -EPSILON)
      return refusal(`tool-exhausted:${rule.dimensionId}`);
    selectedForRule.push(capable);
    const previous = toolWearByBatch.get(capable.tool.batchId);
    if (previous === undefined) toolWearByBatch.set(capable.tool.batchId, capable);
    else {
      const totalWear = previous.wear + capable.wear;
      toolWearByBatch.set(capable.tool.batchId, {
        ...previous,
        wear: totalWear,
        remainingDurability: previous.tool.durability - totalWear,
      });
    }
  }
  const toolWear: MethodEvaluationToolWear[] = [...toolWearByBatch.values()]
    .sort((left, right) => left.tool.batchId.localeCompare(right.tool.batchId, 'en'))
    .map((entry) => ({
      batchId: entry.tool.batchId,
      wear: round(entry.wear),
      remainingDurability: round(entry.remainingDurability),
    }));
  for (const wear of toolWear)
    if (wear.remainingDurability < -EPSILON) return refusal(`tool-exhausted:${wear.batchId}`);

  let difficultyMultiplier = 1;
  if (spec.workRule.difficulty !== undefined) {
    const difficulty = spec.workRule.difficulty;
    const dimension = dimensionMap.get(difficulty.dimensionId);
    let weighted = 0;
    let total = 0;
    for (const slot of slots.values()) {
      const value = slot.coordinates[difficulty.dimensionId] ?? 0;
      const span =
        dimension === undefined || dimension.max <= dimension.min
          ? 1
          : (dimension.max - dimension.min) / 1;
      const normalized =
        dimension === undefined ? clamp01(value) : clamp01((value - dimension.min) / span);
      weighted += normalized * slot.total;
      total += slot.total;
    }
    const normalized = total > 0 ? weighted / total : 0;
    difficultyMultiplier =
      difficulty.minMultiplier + (difficulty.maxMultiplier - difficulty.minMultiplier) * normalized;
  }
  const proficiencyMultiplier = 1.2 - 0.4 * clamp01(input.workerProficiency);
  let savingFactor = 1;
  for (const selected of selectedForRule) savingFactor *= 1 - selected.savingBps / 10_000;
  const workMs = Math.max(
    spec.workRule.minWorkMs,
    round(
      spec.workRule.baseMsPerBatch *
        batchesToMake *
        difficultyMultiplier *
        proficiencyMultiplier *
        savingFactor,
    ),
  );
  const durationMs = Math.max(
    workMs,
    spec.durationRule === undefined
      ? 0
      : Math.max(0, spec.durationRule.durationMsPerBatch * batchesToMake),
  );

  // The batch depth is one plus the deepest consumed input.
  const deepestInput = consumed.reduce((max, entry) => {
    const found = input.batches.find(
      (candidate) =>
        candidate.batch.batchId === entry.batchId &&
        candidate.batch.definitionId === entry.definitionId,
    );
    return Math.max(max, found?.batch.provenanceDepth ?? 1);
  }, 1);
  const output: MethodEvaluationOutput = {
    quantity: outputQuantity,
    coordinates: outputQuantity > 0 ? outputCoordinates : {},
    provenanceDepth: 1 + deepestInput,
  };
  const success: MethodEvaluationSuccess = {
    ok: true,
    consumed,
    output,
    byproducts,
    workMs,
    durationMs,
    energyUsed,
    ...(energyLoss > 0 ? { energyLoss } : {}),
    toolWear,
    outcome,
    ...(roll.failureReason === undefined ? {} : { failureReason: roll.failureReason }),
    ...(Object.keys(environmentUsed).length === 0 ? {} : { environmentUsed }),
  };
  return success;
}

export const transformationEvaluator: TransformationEvaluator = {
  evaluate: evaluateTransformation,
};

export function createTransformationEvaluator(): TransformationEvaluator {
  return transformationEvaluator;
}

export type { BatchProfile, MethodEvaluationBatch };
