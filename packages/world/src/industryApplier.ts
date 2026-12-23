/**
 * Industry S2 applier: re-evaluates every making before applying it, takes its inputs out of stock
 * when it starts and puts what it made in when it ends, and records registrations and labels. A journal whose evaluation
 * numbers do not match the frozen method snapshot and committed input profiles is rejected.
 */
import { withGoodsMade } from './firmBooks';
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
import { asAgentId } from '@aivilization/sim-core';
import { RESIDENT_ACTIVITY_PROGRESS_VERSION } from './events';
import { makingEndsAt, makingOf, makingOutcome } from './making';
import { cowSet } from './projectionDraft';
import { registerWorldEventApplier } from './applierRegistry';
import { isHeld } from './industryStock';
import { industryStateOf, withMadeGoods, writeIndustryProjection } from './industryProjection';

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
  payload: Extract<WorldEvent, { readonly type: 'RecipeMakingStarted' }>['payload'],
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

function applyMakingStarted(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'RecipeMakingStarted' }>['payload'],
): WorldProjection {
  const evaluation = verifyEvaluation(payload);
  const current = industryStateOf(projection);
  if (
    current.trials[payload.trialId] !== undefined ||
    current.makings?.[payload.trialId] !== undefined ||
    makingOf(projection, payload.actorId) !== undefined
  )
    throw new Error(`industry-trial-duplicate:${payload.trialId}`);
  let next = projection;
  for (const consumed of evaluation.consumed.filter(isHeld))
    next = adjustInventory(
      next,
      payload.ownerId,
      payload.ownerKind,
      consumed.definitionId,
      -consumed.quantity,
    );
  const toolDurability = { ...current.toolDurability };
  for (const wear of evaluation.toolWear.filter(isHeld)) {
    const previous = toolDurability[wear.batchId];
    const remaining =
      previous === undefined
        ? wear.remainingDurability
        : Math.min(previous, wear.remainingDurability);
    toolDurability[wear.batchId] = round(remaining);
  }
  const maker = asAgentId(payload.actorId);
  const endsAt = makingEndsAt(payload);
  return writeIndustryProjection(
    {
      ...next,
      activityTimeByAgent: cowSet('activityTimeByAgent', next.activityTimeByAgent, maker, {
        agentId: maker,
        activity: 'production',
        commandType: 'AgentProduce',
        policyVersion: RESIDENT_ACTIVITY_PROGRESS_VERSION,
        settlementTiming: 'effects-during-activity',
        startedAt: payload.at,
        availableAt: endsAt,
        durationSeconds: (endsAt - payload.at) / 1000,
        committedAt: payload.at,
      }),
    },
    { ...current, toolDurability, makings: { ...current.makings, [payload.trialId]: payload } },
  );
}

function applyMakingEnded(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'RecipeMakingEnded' }>['payload'],
): WorldProjection {
  const current = industryStateOf(projection);
  const { [payload.trialId]: making, ...makings } = current.makings ?? {};
  if (making === undefined) throw new Error(`industry-making-not-under-way:${payload.trialId}`);
  const endsAt = makingEndsAt(making);
  if (
    payload.at < making.at ||
    payload.at > endsAt ||
    (payload.reason === 'done') !== (payload.at === endsAt)
  )
    throw new Error('industry-making-end-time');
  const { batches, evaluation, goods, made, returned } = makingOutcome(making, payload.at);
  if (
    batches !== payload.batches ||
    !closeRecord(made, payload.made) ||
    !closeRecord(returned, payload.returned)
  )
    throw new Error('industry-making-outcome-mismatch');
  let next = projection;
  for (const [good, quantity] of [...Object.entries(returned), ...Object.entries(made)])
    next = adjustInventory(next, making.ownerId, making.ownerKind, good, quantity);
  if (making.ownerKind === 'enterprise') next = withGoodsMade(next, making.ownerId, made);
  const busy = next.activityTimeByAgent[making.actorId];
  if (busy !== undefined && busy.startedAt === making.at && busy.availableAt > payload.at)
    next = {
      ...next,
      activityTimeByAgent: cowSet('activityTimeByAgent', next.activityTimeByAgent, making.actorId, {
        ...busy,
        availableAt: payload.at,
        durationSeconds: (payload.at - making.at) / 1000,
      }),
    };
  const {
    version: _version,
    workerProficiency: _proficiency,
    batchesToMake: _batches,
    environment: _environment,
    trade,
    repeated,
    ...tried
  } = making;
  void [_version, _proficiency, _batches, _environment];
  return withPractice(
    writeIndustryProjection(next, {
      ...current,
      makings,
      goods: withMadeGoods(current.goods, goods),
      trials:
        repeated === true || evaluation === undefined
          ? current.trials
          : { ...current.trials, [making.trialId]: { ...tried, evaluation } },
    }),
    making.actorId,
    trade,
    payload.at - making.at,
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
  if (type === 'RecipeMakingStarted')
    return applyMakingStarted(
      projection,
      event.payload as Extract<WorldEvent, { readonly type: 'RecipeMakingStarted' }>['payload'],
    );
  if (type === 'RecipeMakingEnded')
    return applyMakingEnded(
      projection,
      event.payload as Extract<WorldEvent, { readonly type: 'RecipeMakingEnded' }>['payload'],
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
