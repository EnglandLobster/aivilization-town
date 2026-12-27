/**
 * `factory-lines-v1` applier (Industry S3). It re-checks every batch fact against the frozen
 * evaluator / calibrated recipe, the firm's stock and tool durability, the shared occupancy
 * calendar and the capacity lane bounds, then applies the physical movements. A tampered journal
 * throws a stable `invalid-factory-event:<detail>`.
 */
import { withGoodsMade } from './firmBooks';
import {
  assertMethodParameters,
  evaluateTransformation,
  recipeBatchMs,
  type MethodEvaluationSuccess,
  type UseSpaceTerms,
} from '@aivilization/industry';
import type { Inventory } from '@aivilization/economy';
import { withEntrusted } from './entrusted';
import { enterprisePartyId } from './goodsAccounts';
import { cowSet } from './projectionDraft';
import { registerWorldEventApplier } from './applierRegistry';
import {
  goodsMadeBy,
  industryStateOf,
  withMadeGoods,
  writeIndustryProjection,
  type IndustryProjectionState,
} from './industryProjection';
import {
  assertFactorySessionRecord,
  factoryIntervalOverlaps,
  factoryLanesOverlap,
  factoryStateOf,
  type FactoryEvaluation,
  type FactoryProjectionState,
  type FactorySessionRecord,
  type FactoryToolWear,
} from './industryFactoryModel';
import { factoryStoppedAt, recipeBatchesDone } from './industryFactory';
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
  if (session.lineId !== `recipe:${source.definitionId}`) invalid('definition-line-mismatch');
  if (!sameJson(definition.parameters, source.parameters))
    invalid('definition-parameters-mismatch');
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
  const recipe = projection.recipes?.find((candidate) => candidate.id === source.recipeId);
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
  const expectedWorkMs = recipeBatchMs(source.workMs, session.workerProficiency) * recorded.batches;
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

const DAY_MS = 86_400_000;

/** A shift may start and stop many times: a firm's work over for a day is in the journal alone. */
const withoutOldWork = (
  sessions: Readonly<Record<string, FactorySessionRecord>>,
  { enterpriseId, startedAt }: FactorySessionRecord,
): Readonly<Record<string, FactorySessionRecord>> => {
  const kept = Object.entries(sessions).filter(
    ([, one]) =>
      one.enterpriseId !== enterpriseId ||
      one.status === 'active' ||
      (one.completedAt ?? startedAt) > startedAt - DAY_MS,
  );
  return kept.length === Object.keys(sessions).length ? sessions : Object.fromEntries(kept);
};

const withoutStand = (
  { sessions, stands }: FactoryProjectionState,
  laborSessionId: string | undefined,
): FactoryProjectionState => {
  if (stands === undefined) return { sessions };
  const { [laborSessionId ?? '']: _over, ...left } = stands;
  void _over;
  return { sessions, stands: left };
};

/** Whoever stands idle, and why; a shift that is over stands no more. */
function applyStood(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'FactoryWorkStood' }>['payload'],
): WorldProjection {
  const labor = projection.residentLabor?.process.sessions ?? {};
  if (labor[payload.laborSessionId]?.status !== 'active') invalid('stood-not-at-work');
  const factory = factoryStateOf(projection);
  return writeIndustryProjection(projection, {
    ...industryStateOf(projection),
    factory: {
      ...factory,
      stands: {
        ...Object.fromEntries(
          Object.entries(factory.stands ?? {}).filter(([id]) => labor[id]?.status === 'active'),
        ),
        [payload.laborSessionId]: payload.stand,
      },
    },
  });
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
  const consumed: Record<string, number> = {};
  if (session.evaluation.kind === 'recipe') Object.assign(consumed, session.evaluation.consumed);
  else
    for (const one of session.evaluation.evaluation.consumed) {
      if (one.batchId !== `inv:${session.enterpriseId}:${one.definitionId}`)
        invalid(`input-batch-unknown:${one.batchId}`);
      consumed[one.definitionId] = round((consumed[one.definitionId] ?? 0) + one.quantity);
    }
  // What the customer gave is taken from theirs, whole; the rest from the firm's own.
  const theirs = session.madeFor?.materials ?? {};
  for (const [good, quantity] of Object.entries(theirs))
    if (!close(quantity, consumed[good] ?? 0)) invalid(`customer-material-mismatch:${good}`);
  next = withCustomers(next, session, 'used', theirs);
  const inventory = subtractInventoryTable(
    enterprise.inventory,
    Object.fromEntries(Object.entries(consumed).filter(([good]) => theirs[good] === undefined)),
  );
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
    toolDurability,
    factory: {
      ...withoutStand(factory, session.laborSessionId),
      sessions: {
        ...withoutOldWork(factory.sessions, session),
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

/** A customer's goods in the firm's hands, after some of them went into work or came of it. */
function withCustomers(
  projection: WorldProjection,
  { enterpriseId, madeFor }: FactorySessionRecord,
  what: 'used' | 'made',
  goods: Inventory,
  sign: 1 | -1 = 1,
): WorldProjection {
  const between = { holderId: enterprisePartyId(enterpriseId), ownerId: madeFor?.ownerId ?? '' };
  return Object.entries(goods).reduce(
    (next, [good, quantity]) =>
      withEntrusted(next, between, good, what, sign * quantity) ??
      invalid(`customer-goods-short:${good}`),
    projection,
  );
}

/** The town with goods made: the firm's, or the customer's of whose materials they are. */
function withMade(
  projection: WorldProjection,
  session: FactorySessionRecord,
  stock: Inventory,
  made: Inventory,
): WorldProjection {
  const { enterpriseId, madeFor } = session;
  const enterprise = projection.enterprises[enterpriseId]!;
  return {
    ...(madeFor === undefined
      ? withGoodsMade(projection, enterpriseId, made)
      : withCustomers(projection, session, 'made', made)),
    enterprises: cowSet('enterprises', projection.enterprises, enterpriseId, {
      ...enterprise,
      inventory: madeFor === undefined ? addInventoryTable(stock, made) : stock,
    }),
  };
}

/** What batches `from` to `to` of a recipe make: the whole less the part, so no crumb is lost. */
function recipeGoods(session: FactorySessionRecord, from: number, to: number): Inventory {
  if (session.source.kind !== 'recipe') return {};
  const { outputs, byproducts } = session.source;
  const goods: Record<string, number> = {};
  for (const table of [outputs, byproducts])
    for (const [good, per] of Object.entries(table))
      goods[good] = round((goods[good] ?? 0) + round(per * to) - round(per * from));
  return goods;
}

function applyBatchesDone(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'FactoryBatchesDone' }>['payload'],
): WorldProjection {
  const factory = factoryStateOf(projection);
  const session = factory.sessions[payload.sessionId];
  if (session === undefined || session.status !== 'active') invalid('done-not-active');
  const before = session.handedOver ?? 0;
  if (
    !Number.isSafeInteger(payload.at) ||
    payload.at >= session.endsAt ||
    payload.batches <= before ||
    payload.batches !== recipeBatchesDone(session, payload.at)
  )
    invalid('done-batches');
  const enterprise = projection.enterprises[session.enterpriseId];
  if (enterprise === undefined) invalid(`unknown-enterprise:${session.enterpriseId}`);
  const made = recipeGoods(session, before, payload.batches);
  return writeIndustryProjection(withMade(projection, session, enterprise.inventory, made), {
    ...industryStateOf(projection),
    factory: {
      ...factory,
      sessions: {
        ...factory.sessions,
        [session.sessionId]: { ...session, handedOver: payload.batches },
      },
    },
  });
}

/** What the session made and has not handed over enters the firm's stock, and its record is closed. */
function withWorkOver(
  projection: WorldProjection,
  session: FactorySessionRecord,
  stock: Inventory,
): WorldProjection {
  const currentIndustry = industryStateOf(projection);
  let made: Inventory;
  let goods = currentIndustry.goods;
  if (session.evaluation.kind === 'recipe') {
    made = recipeGoods(session, session.handedOver ?? 0, session.evaluation.batches);
  } else {
    if (session.source.kind !== 'definition') invalid('definition-source-missing');
    const lots = goodsMadeBy({
      definitionId: session.source.definitionId,
      label: session.source.displayName,
      method: session.source.method,
      evaluation: session.evaluation.evaluation,
    });
    made = Object.fromEntries(lots.map(({ good, quantity }) => [good.goodId, quantity]));
    goods = withMadeGoods(goods, lots);
  }
  return writeIndustryProjection(withMade(projection, session, stock, made), {
    ...currentIndustry,
    goods,
    factory: {
      ...factoryStateOf(projection),
      sessions: { ...factoryStateOf(projection).sessions, [session.sessionId]: session },
    },
  });
}

function applyCompleted(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'FactoryBatchCompleted' }>['payload'],
): WorldProjection {
  const factory = factoryStateOf(projection);
  const session = factory.sessions[payload.sessionId];
  if (session === undefined || session.status !== 'active') invalid('complete-not-active');
  if (!Number.isSafeInteger(payload.completedAt) || payload.completedAt !== session.endsAt)
    invalid('completed-at-mismatch');
  const enterprise = projection.enterprises[session.enterpriseId];
  if (enterprise === undefined) invalid(`unknown-enterprise:${session.enterpriseId}`);
  const completed: FactorySessionRecord = {
    ...session,
    status: 'completed',
    completedAt: payload.completedAt,
  };
  return withWorkOver(projection, completed, enterprise.inventory);
}

function applyInterrupted(
  projection: WorldProjection,
  payload: Extract<WorldEvent, { readonly type: 'FactoryBatchInterrupted' }>['payload'],
): WorldProjection {
  const factory = factoryStateOf(projection);
  const session = factory.sessions[payload.sessionId];
  if (session === undefined || session.status !== 'active') invalid('interrupt-not-active');
  if (
    !Number.isSafeInteger(payload.interruptedAt) ||
    payload.interruptedAt < session.startedAt ||
    payload.interruptedAt >= session.endsAt
  )
    invalid('interrupted-time');
  const enterprise = projection.enterprises[session.enterpriseId];
  if (enterprise === undefined) invalid(`unknown-enterprise:${session.enterpriseId}`);
  const { evaluation, returned } = factoryStoppedAt(session, payload.interruptedAt);
  if (evaluation.batches !== payload.batches || !closeRecord(returned, payload.returned))
    invalid('interrupted-outcome');
  const theirs = session.madeFor?.materials ?? {};
  const back = (whose: boolean) =>
    Object.fromEntries(
      Object.entries(returned).filter(([good]) => (theirs[good] !== undefined) === whose),
    );
  return withWorkOver(
    withCustomers(projection, session, 'used', back(true), -1),
    {
      ...session,
      evaluation,
      status: 'interrupted',
      completedAt: payload.interruptedAt,
      ...(payload.reason === undefined ? {} : { reason: payload.reason }),
    },
    addInventoryTable(enterprise.inventory, back(false)),
  );
}

export function applyIndustryFactoryEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'FactoryBatchStarted') return applyStarted(projection, event.payload);
  if (event.type === 'FactoryWorkStood') return applyStood(projection, event.payload);
  if (event.type === 'FactoryBatchesDone') return applyBatchesDone(projection, event.payload);
  if (event.type === 'FactoryBatchCompleted') return applyCompleted(projection, event.payload);
  if (event.type === 'FactoryBatchInterrupted') return applyInterrupted(projection, event.payload);
  return undefined;
}

registerWorldEventApplier(applyIndustryFactoryEvent);

export { toolWearOf };
