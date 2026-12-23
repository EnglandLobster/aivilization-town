/**
 * Industry S2 applier: re-evaluates every making before applying it, takes its inputs out of stock
 * and puts what it made in, and records registrations and labels. A journal whose evaluation
 * numbers do not match the frozen method snapshot and committed input profiles is rejected.
 */
import { normalizeInventoryQuantity } from '@aivilization/economy';
import {
  assertProductDefinition,
  evaluateTransformation,
  productDefinitionIdFor,
  withProductHolding,
  withProductLabel,
  withRegisteredProduct,
  type MethodEvaluationSuccess,
  type ProductDefinition,
} from '@aivilization/industry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { withPractice } from './workPractice';
import { registerWorldEventApplier } from './applierRegistry';
import {
  goodsMadeBy,
  industryStateOf,
  withMadeGoods,
  writeIndustryProjection,
  type IndustryProjectionState,
  type IndustryTrialRecord,
} from './industryProjection';

const EPSILON = 1e-6;
const round = (value: number): number => Math.round(value * 1e9) / 1e9;

function close(left: number, right: number): boolean {
  return (
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    Math.abs(left - right) <= EPSILON * Math.max(1, Math.abs(left), Math.abs(right))
  );
}

function closeRecord(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (!close(left[key] ?? 0, right[key] ?? 0)) return false;
  return true;
}

function verifyEvaluation(
  payload: Extract<WorldEvent, { readonly type: 'TransformationTrialCommitted' }>['payload'],
): MethodEvaluationSuccess {
  const recomputed = evaluateTransformation({
    spec: payload.method,
    space: { version: 'attribute-space-v2', dimensions: payload.dimensions, points: [] },
    batches: payload.inputBatches,
    parameters: payload.parameters,
    workerProficiency: payload.workerProficiency,
    tools: payload.tools,
    batchesToMake: payload.batchesToMake,
    ...(payload.environment === undefined ? {} : { environment: payload.environment }),
  });
  if (!recomputed.ok) throw new Error(`industry-trial-recompute-refused:${recomputed.reason}`);
  const recorded = payload.evaluation;
  if ((recomputed.outcome ?? 'success') !== (recorded.outcome ?? 'success'))
    throw new Error('industry-trial-outcome-mismatch');
  if (recomputed.consumed.length !== recorded.consumed.length)
    throw new Error('industry-trial-consumed-mismatch');
  for (const [index, entry] of recomputed.consumed.entries()) {
    const other = recorded.consumed[index];
    if (
      other === undefined ||
      entry.slotId !== other.slotId ||
      entry.batchId !== other.batchId ||
      entry.definitionId !== other.definitionId ||
      !close(entry.quantity, other.quantity)
    )
      throw new Error('industry-trial-consumed-mismatch');
  }
  if (
    !close(recomputed.output.quantity, recorded.output.quantity) ||
    recomputed.output.provenanceDepth !== recorded.output.provenanceDepth ||
    !closeRecord(recomputed.output.coordinates, recorded.output.coordinates)
  )
    throw new Error('industry-trial-output-mismatch');
  if (recomputed.byproducts.length !== recorded.byproducts.length)
    throw new Error('industry-trial-byproduct-mismatch');
  for (const [index, entry] of recomputed.byproducts.entries()) {
    const other = recorded.byproducts[index];
    if (
      other === undefined ||
      entry.byproductId !== other.byproductId ||
      !close(entry.quantity, other.quantity) ||
      !closeRecord(entry.coordinates, other.coordinates)
    )
      throw new Error('industry-trial-byproduct-mismatch');
  }
  if (
    !close(recomputed.workMs, recorded.workMs) ||
    !close(recomputed.durationMs, recorded.durationMs) ||
    !close(recomputed.energyUsed, recorded.energyUsed) ||
    !close(recomputed.energyLoss ?? 0, recorded.energyLoss ?? 0)
  )
    throw new Error('industry-trial-work-mismatch');
  if (recomputed.toolWear.length !== recorded.toolWear.length)
    throw new Error('industry-trial-tool-mismatch');
  for (const [index, entry] of recomputed.toolWear.entries()) {
    const other = recorded.toolWear[index];
    if (
      other === undefined ||
      entry.batchId !== other.batchId ||
      !close(entry.wear, other.wear) ||
      !close(entry.remainingDurability, other.remainingDurability)
    )
      throw new Error('industry-trial-tool-mismatch');
  }
  return recomputed;
}

function adjustInventory(
  projection: WorldProjection,
  ownerId: string,
  ownerKind: 'agent' | 'enterprise',
  definitionId: string,
  delta: number,
): WorldProjection {
  if (ownerKind === 'agent') {
    const agent = projection.agents[ownerId];
    if (agent === undefined) throw new Error(`industry-unknown-agent:${ownerId}`);
    const rawNext = (agent.inventory[definitionId] ?? 0) + delta;
    if (rawNext < -EPSILON)
      throw new Error(`industry-inventory-overdrawn:${ownerId}:${definitionId}`);
    const next = normalizeInventoryQuantity(rawNext);
    const inventory = { ...agent.inventory };
    if (next === 0) delete inventory[definitionId];
    else inventory[definitionId] = next;
    return {
      ...projection,
      agents: { ...projection.agents, [ownerId]: { ...agent, inventory } },
    };
  }
  const enterprise = projection.enterprises[ownerId];
  if (enterprise === undefined) throw new Error(`industry-unknown-enterprise:${ownerId}`);
  const rawNext = (enterprise.inventory[definitionId] ?? 0) + delta;
  if (rawNext < -EPSILON)
    throw new Error(`industry-inventory-overdrawn:${ownerId}:${definitionId}`);
  const next = normalizeInventoryQuantity(rawNext);
  const inventory = { ...enterprise.inventory };
  if (next === 0) delete inventory[definitionId];
  else inventory[definitionId] = next;
  return {
    ...projection,
    enterprises: { ...projection.enterprises, [ownerId]: { ...enterprise, inventory } },
  };
}

function applyTrialCommitted(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'TransformationTrialCommitted' }>['payload'],
): WorldProjection {
  const evaluation = verifyEvaluation(payload);
  const current = industryStateOf(projection);
  if (current.trials[payload.trialId] !== undefined)
    throw new Error(`industry-trial-duplicate:${payload.trialId}`);
  let next = projection;
  for (const consumed of evaluation.consumed)
    next = adjustInventory(
      next,
      payload.ownerId,
      payload.ownerKind,
      consumed.definitionId,
      -consumed.quantity,
    );
  const toolDurability = { ...current.toolDurability };
  for (const wear of evaluation.toolWear) {
    const previous = toolDurability[wear.batchId];
    const remaining =
      previous === undefined
        ? wear.remainingDurability
        : Math.min(previous, wear.remainingDurability);
    toolDurability[wear.batchId] = round(remaining);
  }
  const made = goodsMadeBy({
    definitionId: payload.definitionId,
    label: payload.displayName,
    method: payload.method,
    evaluation: payload.evaluation,
  });
  for (const { good, quantity } of made)
    next = adjustInventory(next, payload.ownerId, payload.ownerKind, good.goodId, quantity);
  const trial: IndustryTrialRecord = {
    trialId: payload.trialId,
    actorId: payload.actorId,
    ownerId: payload.ownerId,
    ownerKind: payload.ownerKind,
    method: payload.method,
    methodId: payload.methodId,
    family: payload.family,
    parameters: payload.parameters,
    definitionId: payload.definitionId,
    displayName: payload.displayName,
    ...(payload.description === undefined ? {} : { description: payload.description }),
    depth: payload.depth,
    lineage: payload.lineage,
    inputBatches: payload.inputBatches,
    tools: payload.tools,
    dimensions: payload.dimensions,
    evaluation,
    at: payload.at,
  };
  const state: IndustryProjectionState = {
    ...current,
    trials:
      payload.repeated === true ? current.trials : { ...current.trials, [payload.trialId]: trial },
    goods: withMadeGoods(current.goods, made),
    toolDurability,
  };
  return withPractice(
    writeIndustryProjection(next, state),
    payload.actorId,
    payload.trade,
    evaluation.durationMs,
  );
}

function verifyDefinitionId(definition: ProductDefinition): void {
  assertProductDefinition(definition);
  const expected = productDefinitionIdFor({
    version: definition.version,
    method: definition.method,
    family: definition.family,
    parameters: definition.parameters,
    depth: definition.depth,
    lineage: definition.lineage,
  });
  if (definition.definitionId !== expected) throw new Error('industry-product-id-mismatch');
}

function applyProductRegistered(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'ProductDefinitionRegistered' }>['payload'],
): WorldProjection {
  verifyDefinitionId(payload.record.definition);
  if (payload.record.definitionId !== payload.record.definition.definitionId)
    throw new Error('industry-product-record-mismatch');
  const current = industryStateOf(projection);
  const products = withRegisteredProduct(current.products, payload.record);
  return writeIndustryProjection(projection, { ...current, products });
}

export function applyIndustryEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const type = event.type as string;
  if (type === 'TransformationTrialCommitted')
    return applyTrialCommitted(
      projection,
      event.payload as Extract<
        WorldEvent,
        { readonly type: 'TransformationTrialCommitted' }
      >['payload'],
    );
  if (type === 'ProductDefinitionRegistered')
    return applyProductRegistered(
      projection,
      event.payload as Extract<
        WorldEvent,
        { readonly type: 'ProductDefinitionRegistered' }
      >['payload'],
    );
  if (type === 'ProductDefinitionLabelChanged') {
    const payload = event.payload as Extract<
      WorldEvent,
      { readonly type: 'ProductDefinitionLabelChanged' }
    >['payload'];
    const current = industryStateOf(projection);
    return writeIndustryProjection(projection, {
      ...current,
      products: withProductLabel(current.products, {
        definitionId: payload.definitionId,
        displayName: payload.displayName,
        ...(payload.description === undefined ? {} : { description: payload.description }),
        isPublic: payload.isPublic,
      }),
    });
  }
  return undefined;
}

export function withIndustryProductHolding(
  projection: WorldProjection,
  input: {
    readonly holderId: string;
    readonly definitionId: string;
    readonly acquiredVia: 'transfer' | 'grant';
    readonly acquiredAt: number;
    readonly sourceFactId: string;
  },
): WorldProjection {
  const current = industryStateOf(projection);
  if (current.products.definitions[input.definitionId] === undefined) return projection;
  return writeIndustryProjection(projection, {
    ...current,
    products: withProductHolding(current.products, input),
  });
}

registerWorldEventApplier(applyIndustryEvent);
