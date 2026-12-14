/**
 * `factory-lines-v1` applier (Industry S3). It re-checks every batch fact against the frozen
 * evaluator / calibrated recipe, the firm's stock and tool durability, the shared occupancy
 * calendar and the capacity lane bounds, then applies the physical movements. A tampered journal
 * throws a stable `invalid-factory-event:<detail>`.
 */
import {
  assertMethodParameters,
  evaluateTransformation,
  type MethodEvaluationSuccess,
  type UseSpaceTerms,
} from '@aivilization/industry';
import type { Inventory } from '@aivilization/economy';
import { cowSet } from './projectionDraft';
import { registerWorldEventApplier } from './applierRegistry';
import {
  industryStateOf,
  writeIndustryProjection,
  type IndustryBatchRecord,
  type IndustryProjectionState,
} from './industryProjection';
import {
  assertFactorySessionRecord,
  factoryIntervalOverlaps,
  factoryLanesOverlap,
  factoryStateOf,
  type FactoryEvaluation,
  type FactorySessionRecord,
  type FactoryToolWear,
} from './industryFactoryModel';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

const EPSILON = 1e-6;
const round = (value: number): number => Math.round(value * 1e9) / 1e9;

const close = (left: number, right: number): boolean =>
  Number.isFinite(left) &&
  Number.isFinite(right) &&
  Math.abs(left - right) <= EPSILON * Math.max(1, Math.abs(left), Math.abs(right));

const closeRecord = (
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): boolean => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (!close(left[key] ?? 0, right[key] ?? 0)) return false;
  return true;
};

function invalid(detail: string): never {
  throw new Error(`invalid-factory-event:${detail}`);
}

const scale = (table: Readonly<Record<string, number>>, amount: number): Record<string, number> =>
  Object.fromEntries(
    Object.entries(table)
      .filter(([, per]) => per > 0)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([good, per]) => [good, round(per * amount)]),
  );

const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

function verifyDefinitionSource(
  session: FactorySessionRecord,
  source: Extract<FactorySessionRecord['source'], { readonly kind: 'definition' }>,
  projection: WorldProjection,
): void {
  const industry = industryStateOf(projection);
  const record = industry.products.definitions[source.definitionId];
  if (record === undefined) invalid(`unknown-definition:${source.definitionId}`);
  const definition = record.definition;
  if (
    definition.method.methodId !== source.methodId ||
    definition.family !== source.family ||
    !sameJson(definition.method, source.method)
  )
    invalid('definition-method-mismatch');
  if (record.displayName !== source.displayName) invalid('definition-label-mismatch');
  const trial = industry.trials[definition.sourceTrialFactId];
  if (trial !== undefined && !sameJson(trial.dimensions ?? null, source.dimensions))
    invalid('definition-dimensions-mismatch');
  try {
    assertMethodParameters(source.method, source.parameters);
  } catch {
    invalid('definition-parameters-invalid');
  }
  const enterprise = projection.enterprises[session.enterpriseId];
  if (enterprise === undefined) invalid(`unknown-enterprise:${session.enterpriseId}`);
  const line = enterprise.productionLines?.find((entry) => entry.lineId === session.lineId);
  if (line === undefined) invalid(`unknown-line:${session.lineId}`);
  if (line.source !== 'definition' || line.definitionId !== source.definitionId)
    invalid('definition-line-mismatch');
  if (line.methodId !== source.methodId) invalid('definition-line-method-mismatch');
  const expectedParameters = line.parameters ?? definition.parameters;
  if (!sameJson(expectedParameters, source.parameters))
    invalid('definition-line-parameters-mismatch');
}

function verifyDefinitionEvaluation(
  session: FactorySessionRecord,
  recorded: Extract<FactoryEvaluation, { readonly kind: 'definition' }>,
  source: Extract<FactorySessionRecord['source'], { readonly kind: 'definition' }>,
  projection: WorldProjection,
): MethodEvaluationSuccess {
  verifyDefinitionSource(session, source, projection);
  const space: UseSpaceTerms = {
    version: 'attribute-space-v2',
    dimensions: source.dimensions,
    points: [],
  };
  const recomputed = evaluateTransformation({
    spec: source.method,
    space,
    batches: session.inputBatches,
    parameters: source.parameters,
    workerProficiency: session.workerProficiency,
    tools: session.tools.map((tool) => ({
      batchId: tool.batchId,
      capabilities: { ...tool.capabilities },
      durability: tool.durability,
    })),
    batchesToMake: recorded.batches,
    environment: { hiddenParameter: 0 },
  });
  if (!recomputed.ok) invalid(`recompute-refused:${recomputed.reason}`);
  const expected = recorded.evaluation;
  if ((recomputed.outcome ?? 'success') !== (expected.outcome ?? 'success'))
    invalid('outcome-mismatch');
  if (recomputed.consumed.length !== expected.consumed.length) invalid('consumed-mismatch');
  for (const [index, entry] of recomputed.consumed.entries()) {
    const other = expected.consumed[index];
    if (
      other === undefined ||
      entry.slotId !== other.slotId ||
      entry.batchId !== other.batchId ||
      entry.definitionId !== other.definitionId ||
      !close(entry.quantity, other.quantity)
    )
      invalid('consumed-mismatch');
  }
  if (
    !close(recomputed.output.quantity, expected.output.quantity) ||
    recomputed.output.provenanceDepth !== expected.output.provenanceDepth ||
    !closeRecord(recomputed.output.coordinates, expected.output.coordinates)
  )
    invalid('output-mismatch');
  if (expected.output.definitionId !== source.definitionId) invalid('output-definition-mismatch');
  if (recomputed.byproducts.length !== expected.byproducts.length) invalid('byproduct-mismatch');
  for (const [index, entry] of recomputed.byproducts.entries()) {
    const other = expected.byproducts[index];
    if (
      other === undefined ||
      entry.byproductId !== other.byproductId ||
      !close(entry.quantity, other.quantity) ||
      !closeRecord(entry.coordinates, other.coordinates)
    )
      invalid('byproduct-mismatch');
  }
  if (
    !close(recomputed.workMs, expected.workMs) ||
    !close(recomputed.durationMs, expected.durationMs) ||
    !close(recomputed.energyUsed, expected.energyUsed) ||
    !close(recomputed.energyLoss ?? 0, expected.energyLoss ?? 0)
  )
    invalid('work-mismatch');
  if (recomputed.toolWear.length !== expected.toolWear.length) invalid('tool-wear-mismatch');
  for (const [index, entry] of recomputed.toolWear.entries()) {
    const other = expected.toolWear[index];
    if (
      other === undefined ||
      entry.batchId !== other.batchId ||
      !close(entry.wear, other.wear) ||
      !close(entry.remainingDurability, other.remainingDurability)
    )
      invalid('tool-wear-mismatch');
  }
  const expectedWorkMs = Math.max(1, Math.round(expected.workMs));
  const expectedDurationMs = Math.max(1, Math.round(expected.durationMs));
  if (
    session.workMs !== expectedWorkMs ||
    session.endsAt - session.startedAt !== expectedDurationMs
  )
    invalid('definition-session-time-mismatch');
  return recomputed;
}

function verifyRecipeEvaluation(
  session: FactorySessionRecord,
  recorded: Extract<FactoryEvaluation, { readonly kind: 'recipe' }>,
  source: Extract<FactorySessionRecord['source'], { readonly kind: 'recipe' }>,
  projection: WorldProjection,
): void {
  const recipe = projection.materials?.processV2?.policy.recipes.recipes.find(
    (candidate) => candidate.id === source.recipeId,
  );
  if (recipe === undefined) invalid(`unknown-recipe:${source.recipeId}`);
  if (
    !closeRecord(recipe.inputs, source.inputs) ||
    !closeRecord(recipe.outputs, source.outputs) ||
    !closeRecord(recipe.byproducts ?? {}, source.byproducts)
  )
    invalid('recipe-source-mismatch');
  if (recipe.industryTag !== source.industryTag) invalid('recipe-source-mismatch');
  if (recipe.siteCapacity.slots !== source.siteCapacity.slots)
    invalid('recipe-source-capacity-mismatch');
  if (
    recipe.siteCapacity.msPerSlot !== source.siteCapacity.msPerSlot ||
    recipe.skillRequirements[0]?.workMs !== source.workMs
  )
    invalid('recipe-source-time-mismatch');
  if (recipe.tools.length !== source.tools.length) invalid('recipe-source-tools-mismatch');
  for (const [index, tool] of recipe.tools.entries()) {
    const other = source.tools[index];
    if (
      other === undefined ||
      tool.commodity !== other.commodity ||
      !close(tool.wearPerSession, other.wearPerSession)
    )
      invalid('recipe-source-tools-mismatch');
  }
  if (recorded.batches < 1) invalid('recipe-batches');
  if (!closeRecord(recorded.consumed, scale(source.inputs, recorded.batches)))
    invalid('recipe-consumed-mismatch');
  if (!closeRecord(recorded.produced, scale(source.outputs, recorded.batches)))
    invalid('recipe-produced-mismatch');
  if (!closeRecord(recorded.byproducts, scale(source.byproducts, recorded.batches)))
    invalid('recipe-byproduct-mismatch');
  const expectedWorkMs =
    Math.max(1, Math.round(source.workMs / Math.max(0.01, session.workerProficiency))) *
    recorded.batches;
  if (
    recorded.workMs < 1 ||
    recorded.workMs > recorded.durationMs ||
    recorded.workMs !== expectedWorkMs ||
    recorded.durationMs !== session.endsAt - session.startedAt ||
    session.workMs !== recorded.workMs ||
    session.endsAt !== session.startedAt + recorded.durationMs
  )
    invalid('recipe-time');
  if (recorded.toolWear.length !== source.tools.length) invalid('recipe-tool-wear');
  for (const wear of recorded.toolWear) {
    if (!session.tools.some((tool) => tool.batchId === wear.batchId)) invalid('recipe-tool-wear');
    if (wear.wear <= 0 || wear.remainingDurability < -EPSILON) invalid('recipe-tool-wear');
  }
  const stationId = session.stationId;
  if (stationId.length === 0) invalid('recipe-station');
}

function toolWearOf(evaluation: FactoryEvaluation): readonly FactoryToolWear[] {
  return evaluation.kind === 'recipe' ? evaluation.toolWear : evaluation.evaluation.toolWear;
}

function validateCalendar(projection: WorldProjection, session: FactorySessionRecord): void {
  const state = factoryStateOf(projection);
  for (const active of Object.values(state.sessions))
    if (
      active.status === 'active' &&
      active.sessionId !== session.sessionId &&
      factoryIntervalOverlaps(
        { from: active.startedAt, to: active.endsAt },
        { from: session.startedAt, to: session.endsAt },
      )
    ) {
      if (active.workerId === session.workerId) invalid('actor-busy');
      if (
        active.stationId === session.stationId &&
        factoryLanesOverlap(active.siteSlot, active.slots, session.siteSlot, session.slots)
      )
        invalid('station-slot-taken');
      const used = new Set([...toolWearOf(active.evaluation).map((wear) => wear.batchId)]);
      if (toolWearOf(session.evaluation).some((wear) => used.has(wear.batchId)))
        invalid('tool-busy');
    }
  const processState = projection.materials?.processV2;
  if (processState !== undefined)
    for (const active of Object.values(processState.sessions))
      if (
        active.status === 'active' &&
        factoryIntervalOverlaps(
          { from: active.startedAt, to: active.endsAt },
          { from: session.startedAt, to: session.endsAt },
        )
      ) {
        if (active.actorId === session.workerId) invalid('actor-busy');
        if (
          active.stationId === session.stationId &&
          factoryLanesOverlap(active.siteSlot, active.slots, session.siteSlot, session.slots)
        )
          invalid('station-slot-taken');
        if (
          toolWearOf(session.evaluation).some((wear) => active.toolBatchIds.includes(wear.batchId))
        )
          invalid('tool-busy');
      }
  for (const reservation of Object.values(projection.w1Dining?.reservations ?? {}))
    if (
      factoryIntervalOverlaps(
        { from: reservation.from, to: reservation.to },
        { from: session.startedAt, to: session.endsAt },
      )
    ) {
      if (reservation.actorId === session.workerId) invalid('actor-busy');
      if (
        reservation.stationId === session.stationId &&
        factoryLanesOverlap(reservation.slot, 1, session.siteSlot, session.slots)
      )
        invalid('station-slot-taken');
    }
}

function addInventoryTable(
  inventory: Inventory,
  added: Readonly<Record<string, number>>,
): Inventory {
  const next = { ...inventory };
  for (const [good, quantity] of Object.entries(added))
    if (quantity > 0) next[good] = round((next[good] ?? 0) + quantity);
  return next;
}

function subtractInventoryTable(
  inventory: Inventory,
  consumed: Readonly<Record<string, number>>,
): Inventory {
  const next = { ...inventory };
  for (const [good, quantity] of Object.entries(consumed)) {
    if (!(quantity > 0)) continue;
    if ((next[good] ?? 0) + EPSILON < quantity) invalid(`inventory-overdrawn:${good}`);
    const remaining = round((next[good] ?? 0) - quantity);
    if (remaining <= EPSILON) delete next[good];
    else next[good] = remaining;
  }
  return next;
}

function applyStarted(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'FactoryBatchStarted' }>['payload'],
): WorldProjection {
  const session = payload.session;
  assertFactorySessionRecord(session);
  const currentIndustry = industryStateOf(projection);
  const factory = factoryStateOf(projection);
  if (factory.sessions[session.sessionId] !== undefined) invalid('duplicate-session');
  const enterprise = projection.enterprises[session.enterpriseId];
  if (enterprise === undefined) invalid(`unknown-enterprise:${session.enterpriseId}`);
  if (session.source.kind === 'definition')
    verifyDefinitionEvaluation(
      session,
      session.evaluation as Extract<FactoryEvaluation, { readonly kind: 'definition' }>,
      session.source,
      projection,
    );
  else
    verifyRecipeEvaluation(
      session,
      session.evaluation as Extract<FactoryEvaluation, { readonly kind: 'recipe' }>,
      session.source,
      projection,
    );
  validateCalendar(projection, session);
  let next = projection;
  const batches: Record<string, IndustryBatchRecord> = { ...currentIndustry.batches };
  let inventory = enterprise.inventory;
  if (session.evaluation.kind === 'recipe') {
    inventory = subtractInventoryTable(inventory, session.evaluation.consumed);
  } else {
    for (const consumed of session.evaluation.evaluation.consumed) {
      const batch = batches[consumed.batchId];
      if (batch !== undefined) {
        if (batch.ownerKind !== 'enterprise' || batch.ownerId !== session.enterpriseId)
          invalid(`input-batch-owner:${consumed.batchId}`);
        if (batch.quantity + EPSILON < consumed.quantity)
          invalid(`input-batch-overdrawn:${consumed.batchId}`);
        const remaining = round(batch.quantity - consumed.quantity);
        if (remaining <= EPSILON) delete batches[consumed.batchId];
        else batches[consumed.batchId] = { ...batch, quantity: remaining };
        if (consumed.definitionId.startsWith('pd:')) {
          if ((inventory[consumed.definitionId] ?? 0) + EPSILON < consumed.quantity)
            invalid(`inventory-overdrawn:${consumed.definitionId}`);
          const left = round((inventory[consumed.definitionId] ?? 0) - consumed.quantity);
          if (left <= EPSILON) {
            const copy = { ...inventory };
            delete copy[consumed.definitionId];
            inventory = copy;
          } else inventory = { ...inventory, [consumed.definitionId]: left };
        }
      } else {
        if (!consumed.batchId.startsWith(`inv:${session.enterpriseId}:`))
          invalid(`input-batch-unknown:${consumed.batchId}`);
        if ((inventory[consumed.definitionId] ?? 0) + EPSILON < consumed.quantity)
          invalid(`inventory-overdrawn:${consumed.definitionId}`);
        const left = round((inventory[consumed.definitionId] ?? 0) - consumed.quantity);
        if (left <= EPSILON) {
          const copy = { ...inventory };
          delete copy[consumed.definitionId];
          inventory = copy;
        } else inventory = { ...inventory, [consumed.definitionId]: left };
      }
    }
  }
  const toolDurability = { ...currentIndustry.toolDurability };
  for (const wear of toolWearOf(session.evaluation)) {
    const fact = session.tools.find((tool) => tool.batchId === wear.batchId);
    if (fact === undefined) invalid(`tool-unknown:${wear.batchId}`);
    const current = toolDurability[wear.batchId] ?? fact.durability;
    if (!close(current, fact.durability)) invalid(`tool-durability-stale:${wear.batchId}`);
    if (current + EPSILON < wear.wear) invalid(`tool-overworn:${wear.batchId}`);
    const remaining = round(current - wear.wear);
    if (!close(remaining, wear.remainingDurability)) invalid(`tool-wear-mismatch:${wear.batchId}`);
    toolDurability[wear.batchId] = remaining;
  }
  next = {
    ...next,
    enterprises: cowSet('enterprises', next.enterprises, session.enterpriseId, {
      ...enterprise,
      inventory,
    }),
  };
  const industry: IndustryProjectionState = {
    ...currentIndustry,
    batches,
    toolDurability,
    factory: {
      sessions: {
        ...factory.sessions,
        [session.sessionId]: {
          ...session,
          tools: session.tools.map((tool) => ({
            ...tool,
            durability: toolDurability[tool.batchId] ?? tool.durability,
          })),
        },
      },
    },
  };
  return writeIndustryProjection(next, industry);
}

function applyCompleted(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'FactoryBatchCompleted' }>['payload'],
): WorldProjection {
  const currentIndustry = industryStateOf(projection);
  const factory = factoryStateOf(projection);
  const session = factory.sessions[payload.sessionId];
  if (session === undefined || session.status !== 'active') invalid('complete-not-active');
  if (!Number.isSafeInteger(payload.completedAt) || payload.completedAt !== session.endsAt)
    invalid('completed-at-mismatch');
  const enterprise = projection.enterprises[session.enterpriseId];
  if (enterprise === undefined) invalid(`unknown-enterprise:${session.enterpriseId}`);
  let next = projection;
  const batches: Record<string, IndustryBatchRecord> = { ...currentIndustry.batches };
  const outputBatchIds: string[] = [];
  const byproductBatchIds: string[] = [];
  let inventory = enterprise.inventory;
  if (session.evaluation.kind === 'recipe') {
    inventory = addInventoryTable(inventory, session.evaluation.produced);
    inventory = addInventoryTable(inventory, session.evaluation.byproducts);
  } else {
    const source = session.source;
    if (source.kind !== 'definition') invalid('definition-source-missing');
    const evaluation = session.evaluation.evaluation;
    const success = (evaluation.outcome ?? 'success') !== 'failed';
    if (success && evaluation.output.quantity > 0) {
      const batchId = `${session.sessionId}:output`;
      const record: IndustryBatchRecord = {
        batchId,
        definitionId: source.definitionId,
        ownerId: session.enterpriseId,
        ownerKind: 'enterprise',
        quantity: evaluation.output.quantity,
        coordinates: evaluation.output.coordinates,
        provenanceDepth: evaluation.output.provenanceDepth,
        producedAt: payload.completedAt,
        trialId: session.sessionId,
        displayName: source.displayName,
        methodId: source.methodId,
        family: source.family,
      };
      batches[batchId] = record;
      outputBatchIds.push(batchId);
      inventory = {
        ...inventory,
        [source.definitionId]: round(
          (inventory[source.definitionId] ?? 0) + evaluation.output.quantity,
        ),
      };
    }
    for (const byproduct of evaluation.byproducts) {
      if (!(byproduct.quantity > 0)) continue;
      const batchId = `${session.sessionId}:byproduct:${byproduct.byproductId}`;
      const definitionId = `${source.definitionId}:byproduct:${byproduct.byproductId}`;
      batches[batchId] = {
        batchId,
        definitionId,
        ownerId: session.enterpriseId,
        ownerKind: 'enterprise',
        quantity: byproduct.quantity,
        coordinates: byproduct.coordinates,
        provenanceDepth: evaluation.output.provenanceDepth,
        producedAt: payload.completedAt,
        trialId: session.sessionId,
        byproductId: byproduct.byproductId,
        displayName: byproduct.byproductId,
        methodId: source.methodId,
        family: source.family,
      };
      byproductBatchIds.push(batchId);
      inventory = {
        ...inventory,
        [definitionId]: round((inventory[definitionId] ?? 0) + byproduct.quantity),
      };
    }
  }
  next = {
    ...next,
    enterprises: cowSet('enterprises', next.enterprises, session.enterpriseId, {
      ...enterprise,
      inventory,
    }),
  };
  const completed: FactorySessionRecord = {
    ...session,
    status: 'completed',
    completedAt: payload.completedAt,
    ...(outputBatchIds.length === 0 ? {} : { outputBatchIds }),
    ...(byproductBatchIds.length === 0 ? {} : { byproductBatchIds }),
  };
  return writeIndustryProjection(next, {
    ...currentIndustry,
    batches,
    factory: { sessions: { ...factory.sessions, [session.sessionId]: completed } },
  });
}

function applyInterrupted(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'FactoryBatchInterrupted' }>['payload'],
): WorldProjection {
  const currentIndustry = industryStateOf(projection);
  const factory = factoryStateOf(projection);
  const session = factory.sessions[payload.sessionId];
  if (session === undefined || session.status !== 'active') invalid('interrupt-not-active');
  if (
    !Number.isSafeInteger(payload.interruptedAt) ||
    payload.interruptedAt < session.startedAt ||
    payload.interruptedAt >= session.endsAt
  )
    invalid('interrupted-time');
  return writeIndustryProjection(projection, {
    ...currentIndustry,
    factory: {
      sessions: {
        ...factory.sessions,
        [session.sessionId]: {
          ...session,
          status: 'interrupted',
          completedAt: payload.interruptedAt,
          ...(payload.reason === undefined ? {} : { reason: payload.reason }),
        },
      },
    },
  });
}

export function applyIndustryFactoryEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'FactoryBatchStarted') return applyStarted(projection, event.payload);
  if (event.type === 'FactoryBatchCompleted') return applyCompleted(projection, event.payload);
  if (event.type === 'FactoryBatchInterrupted') return applyInterrupted(projection, event.payload);
  return undefined;
}

registerWorldEventApplier(applyIndustryFactoryEvent);

export { toolWearOf };
