/**
 * `factory-lines-v1` (Industry S3): the unified generation-2 firm production handler.
 *
 * This module owns the pure planning of a batch session: resolve the firm's line (a held product
 * definition or a calibrated seed recipe), pick eligible enterprise stock/batch inputs by
 * Requirement, choose capable tool/equipment batches, evaluate the method with the frozen
 * transformation evaluator (or scale a calibrated seed recipe), and take a worker + station lane
 * + tool reservation on the shared occupancy calendar (premises-capacity-v2, process sessions and
 * dining reservations). The applier in `industryFactoryApplier.ts` re-checks and applies the facts.
 */
import type { Inventory } from '@aivilization/economy';
import {
  evaluateTransformation,
  matchesRequirement,
  recipeBatchMs,
  type BatchProfile,
  type MethodEvaluationBatch,
  type MethodEvaluationSuccess,
  type MethodSpec,
  type UseSpaceConfig,
  type UseSpaceTerms,
} from '@aivilization/industry';
import {
  facilityCapacityOf,
  bookCapacity,
  type CapacityBooking,
  type CapacityLedger,
} from '@aivilization/premises';
import type { ProcessRecipe } from '@aivilization/materials';
import { createEventEnvelope, refusal, type RefusalReason } from '@aivilization/sim-core';
import { enterpriseUtilityLimit } from './handlers/utilityNetwork';
import { heldFor } from './entrusted';
import { enterprisePartyId } from './goodsAccounts';
import { batchesToKept, madeFor, type FirmOrder } from './keptStock';
import { mayUseBuilding } from './shopfronts';
import { goodsMadeBy, industryStateOf, mayMakeRecipe } from './industryProjection';
import { stockProfiles, stockTools, type StockHolder } from './industryStock';
import { serviceStateOf } from './serviceProjection';
import { allocateRequirementsFromInventory } from './useSpace';
import {
  FACTORY_BATCH_VERSION,
  activeFactorySessions,
  assertFactorySessionRecord,
  factoryDefinitionSourceOf,
  factoryIntervalOverlaps,
  factoryRecipeSourceOf,
  factoryStateOf,
  type FactoryDefinitionEvaluation,
  type FactoryEvaluation,
  type FactoryRecipeEvaluation,
  type FactorySessionRecord,
  type FactoryToolFact,
  type IndustryFactoryPolicy,
  type WorkStand,
} from './industryFactoryModel';
import type { FactoryEventPayloadByType } from './industryFactoryEvents';
import type { WorldEvent } from './events';
import { firmStockToCome } from './freight';
import { batchesDone, evaluationOfFirst, goodsLeft, goodsUsed } from './partialWork';
import type { WorldProjection } from './projection';

const round = (value: number): number => Math.round(value * 1e9) / 1e9;

const scaleTable = (table: Readonly<Record<string, number>>, amount: number): Inventory =>
  Object.fromEntries(
    Object.entries(table)
      .filter(([, per]) => per > 0)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([good, per]) => [good, round(per * amount)]),
  );

export const factoryEventEnvelope = <TType extends keyof FactoryEventPayloadByType>(input: {
  readonly id: string;
  readonly simulationId: string;
  readonly commandId: string;
  readonly occurredAt: number;
  readonly sequence: number;
  readonly type: TType;
  readonly payload: FactoryEventPayloadByType[TType];
}): Extract<WorldEvent, { readonly type: TType }> =>
  // eslint-disable-next-line no-restricted-syntax -- validated event boundary: the envelope type and payload table share one key.
  createEventEnvelope({
    id: input.id,
    simulationId: input.simulationId,
    commandId: input.commandId,
    type: input.type,
    payload: input.payload,
    occurredAt: input.occurredAt,
    sequence: input.sequence,
  }) as unknown as Extract<WorldEvent, { readonly type: TType }>;

function processRecipeOf(projection: WorldProjection, recipeId: string): ProcessRecipe | undefined {
  return projection.recipes?.find((recipe) => recipe.id === recipeId);
}

export type ResolvedFactoryLine =
  | {
      readonly kind: 'recipe';
      readonly lineId: string;
      readonly recipeId: string;
      readonly recipe: ProcessRecipe;
      readonly sitePlaceId: string;
      readonly facilityKind: string;
    }
  | {
      readonly kind: 'definition';
      readonly lineId: string;
      readonly definitionId: string;
      readonly method: MethodSpec;
      readonly parameters: Readonly<Record<string, number>>;
      readonly displayName: string;
      readonly sitePlaceId: string;
      readonly facilityKind: string;
    };

/** What a work command makes: the recipe it names, or else the one the firm is set to make. */
export function resolveFactoryLine(input: {
  readonly projection: WorldProjection;
  readonly enterprise: {
    readonly enterpriseId: string;
    readonly ownerAgentId: string;
    readonly placeId?: string;
    readonly productionRecipeId?: string;
  };
  readonly recipeId?: string;
}): ResolvedFactoryLine | undefined {
  const { projection, enterprise } = input;
  const recipeId = input.recipeId ?? enterprise.productionRecipeId;
  if (recipeId === undefined) return undefined;
  const site = { lineId: `recipe:${recipeId}`, sitePlaceId: enterprise.placeId ?? '' };
  const recipe = processRecipeOf(projection, recipeId);
  if (recipe !== undefined)
    return { ...site, kind: 'recipe', recipeId, recipe, facilityKind: 'workplace' };
  // A recipe of somebody's own: the firm makes what it was set to make or what its owner may make.
  const record = industryStateOf(projection).products.definitions[recipeId];
  if (
    record === undefined ||
    (enterprise.productionRecipeId !== recipeId &&
      !mayMakeRecipe(projection, enterprise.ownerAgentId, recipeId))
  )
    return undefined;
  const { method, parameters } = record.definition;
  return {
    ...site,
    kind: 'definition',
    definitionId: recipeId,
    method,
    parameters,
    displayName: record.displayName,
    facilityKind: method.capacityRequirement.facilityKind,
  };
}

export type FactoryStartPlanInput = {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly workerId: string;
  readonly line: ResolvedFactoryLine;
  readonly sessionId: string;
  readonly laborSessionId: string;
  /** The time there is for it: the shift, or what is left of it. */
  readonly shiftMs: number;
  /** The whole shift, over which its tools wear (absent: this is all of it). */
  readonly wholeShiftMs?: number;
  readonly proficiencyOutput: number;
  readonly workerProficiency: number;
  readonly at: number;
  readonly space: UseSpaceConfig;
  readonly factory: IndustryFactoryPolicy;
  /** What the firm has signed to deliver next. */
  readonly orders?: readonly FirmOrder[];
};

export type FactoryStartPlanResult =
  | { readonly status: 'planned'; readonly session: FactorySessionRecord }
  | (WorkStand & { readonly status: 'empty'; readonly reason: RefusalReason })
  /** There is as much of it as the owner keeps: nothing to make for now. */
  | (WorkStand & { readonly status: 'enough' })
  | (WorkStand & { readonly status: 'rejected'; readonly reason: RefusalReason });

const ENOUGH = { status: 'enough', stop: 'enough' } as const;
/** It cannot be made here at all, whoever comes and whatever is brought. */
const barred = (reason: RefusalReason) => ({ status: 'rejected', stop: 'barred', reason }) as const;

type ActiveCalendarEntry = {
  readonly sessionId: string;
  readonly actorId: string;
  readonly stationId: string;
  readonly siteSlot: number;
  readonly slots: number;
  readonly from: number;
  readonly to: number;
  readonly toolBatchIds: readonly string[];
};

function calendarEntries(projection: WorldProjection): readonly ActiveCalendarEntry[] {
  const entries: ActiveCalendarEntry[] = activeFactorySessions(factoryStateOf(projection)).map(
    (session) => ({
      sessionId: session.sessionId,
      actorId: session.workerId,
      stationId: session.stationId,
      siteSlot: session.siteSlot,
      slots: session.slots,
      from: session.startedAt,
      to: session.endsAt,
      toolBatchIds:
        session.evaluation.kind === 'recipe'
          ? session.evaluation.toolWear.map((wear) => wear.batchId)
          : session.evaluation.evaluation.toolWear.map((wear) => wear.batchId),
    }),
  );
  return entries;
}

const NO_ROOM: WorkStand = { stop: 'room' };
function reserveFactorySlot(input: {
  readonly projection: WorldProjection;
  readonly factory: IndustryFactoryPolicy;
  readonly sessionId: string;
  readonly workerId: string;
  readonly stationId: string;
  readonly facilityKind: string;
  readonly slots: number;
  readonly from: number;
  readonly to: number;
  readonly tools: readonly { readonly batchId: string; readonly commodity: string }[];
  readonly entries: readonly ActiveCalendarEntry[];
}):
  | { readonly ok: true; readonly siteSlot: number; readonly facilitySlots: number }
  | { readonly ok: false; readonly stand: WorkStand; readonly reason: RefusalReason } {
  const capacity = facilityCapacityOf(input.factory.capacity, input.facilityKind);
  if (capacity === undefined)
    return {
      ok: false,
      stand: { stop: 'barred' },
      reason: `factory-capacity-kind-unknown:${input.facilityKind}`,
    };
  if (capacity.semantics !== 'time-slot')
    return {
      ok: false,
      stand: { stop: 'barred' },
      reason: `factory-capacity-unsupported:${capacity.semantics}`,
    };
  if (input.slots > capacity.slots)
    return {
      ok: false,
      stand: NO_ROOM,
      reason: refusal('work-needs-more-room', { needs: input.slots, holds: capacity.slots }),
    };
  const during = input.entries.filter((active) =>
    factoryIntervalOverlaps(
      { from: active.from, to: active.to },
      { from: input.from, to: input.to },
    ),
  );
  for (const active of during) {
    if (active.actorId === input.workerId)
      return {
        ok: false,
        stand: NO_ROOM,
        reason: refusal('agent-busy', { activity: 'labor', until: active.to }),
      };
    const tool = input.tools.find(({ batchId }) => active.toolBatchIds.includes(batchId));
    if (tool !== undefined)
      return {
        ok: false,
        stand: { stop: 'tool', goods: [tool.commodity] },
        reason: refusal('work-place-taken', {
          tool: tool.commodity,
          by: [active.actorId],
          until: active.to,
        }),
      };
  }
  const bookings: Record<string, CapacityBooking> = {};
  for (const active of input.entries)
    if (active.stationId === input.stationId)
      bookings[active.sessionId] = {
        bookingId: active.sessionId,
        semantics: 'time-slot',
        kind: input.facilityKind,
        slot: active.siteSlot,
        slots: active.slots,
        from: active.from,
        to: active.to,
      };
  const ledger: CapacityLedger = { bookings };
  for (let slot = 0; slot <= capacity.slots - input.slots; slot += 1) {
    const decision = bookCapacity(input.factory.capacity, ledger, {
      bookingId: input.sessionId,
      semantics: 'time-slot',
      kind: input.facilityKind,
      slot,
      slots: input.slots,
      from: input.from,
      to: input.to,
    });
    if (decision.accepted) return { ok: true, siteSlot: slot, facilitySlots: capacity.slots };
  }
  const there = during.filter(({ stationId }) => stationId === input.stationId);
  return {
    ok: false,
    stand: NO_ROOM,
    reason: refusal('work-place-taken', {
      tool: null,
      by: there.map(({ actorId }) => actorId),
      until: Math.min(...there.map(({ to }) => to)),
    }),
  };
}

const toolNamed = (tools: readonly FactoryToolFact[], batchId: string) => ({
  batchId,
  commodity: tools.find((one) => one.batchId === batchId)?.definitionId ?? batchId,
});

const stockOf = (input: FactoryStartPlanInput, inventory: Inventory): StockHolder => ({
  projection: input.projection,
  ownerId: input.enterpriseId,
  inventory,
  space: input.space.terms,
});

function definitionRecipeRequirements(recipe: ProcessRecipe) {
  if (
    recipe.inputRequirements !== undefined &&
    recipe.inputRequirements.length === Object.keys(recipe.inputs).length
  )
    return recipe.inputRequirements.map((entry) => ({
      demandId: entry.slotId,
      requirement: entry.requirement,
    }));
  return Object.entries(recipe.inputs).map(([good, quantity]) => ({
    demandId: good,
    requirement: {
      quantity,
      constraints: [] as const,
      preferredDefinitionId: good,
    },
  }));
}

/**
 * A shift on a recipe: first of a customer's own materials, as far as something made of them is owed
 * to that customer, then of the firm's.
 */
function planRecipeSession(input: FactoryStartPlanInput): FactoryStartPlanResult {
  if (input.line.kind !== 'recipe') return barred('factory:line-kind');
  const { outputs } = factoryRecipeSourceOf(input.line.recipe);
  const { projection, orders = [] } = input;
  const firm = projection.enterprises[input.enterpriseId];
  if (firm === undefined) return barred('enterprise is missing');
  let short: FactoryStartPlanResult | undefined;
  for (const order of orders) {
    const per = outputs[order.commodity] ?? 0;
    const theirs = Object.fromEntries(
      Object.entries(heldFor(projection, enterprisePartyId(input.enterpriseId), order.buyerId))
        .filter(([good, { held }]) => held > 0 && outputs[good] === undefined)
        .map(([good, { held }]) => [good, held]),
    );
    if (!(per > 0) || Object.keys(theirs).length === 0) continue;
    const wanted = Math.ceil((order.quantity - madeFor(projection, firm, order)) / per - 1e-9);
    if (wanted < 1) continue;
    const plan = planRecipeOf(input, { wanted, theirs: { ownerId: order.buyerId, goods: theirs } });
    if (plan.status === 'planned') return plan;
    short ??= plan;
  }
  const own = planRecipeOf(input, { wanted: batchesToKept(projection, firm, outputs, orders) });
  // With nothing of its own to make, what holds up the customer's is what there is to say.
  return own.status === 'enough' && short !== undefined ? short : own;
}

function planRecipeOf(
  input: FactoryStartPlanInput,
  {
    wanted,
    theirs,
  }: {
    readonly wanted: number;
    /** Whose materials go in, and what there is of them. */
    readonly theirs?: { readonly ownerId: string; readonly goods: Inventory };
  },
): FactoryStartPlanResult {
  if (input.line.kind !== 'recipe') return barred('factory:line-kind');
  const recipe = input.line.recipe;
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return barred('enterprise is missing');
  const materials = { ...enterprise.inventory, ...theirs?.goods };
  if (!(input.shiftMs > 0)) return barred('factory:shift-invalid');
  const source = factoryRecipeSourceOf(recipe);
  const worker = input.projection.agents[input.workerId];
  const stationId = input.line.sitePlaceId || enterprise.placeId || worker?.locationId || '';
  if (!stationId) return barred('factory:site-place-missing');
  const effectiveWorkMs = recipeBatchMs(source.workMs, input.proficiencyOutput);
  const maxByTime = Math.floor(input.shiftMs / effectiveWorkMs);
  if (maxByTime < 1) {
    const baseMinutes = Math.ceil(source.workMs / 60_000);
    const needMinutes = Math.ceil(effectiveWorkMs / 60_000);
    const shiftMinutes = Math.floor(input.shiftMs / 60_000);
    const profPct = Math.round(Math.max(0.01, input.proficiencyOutput) * 100);
    return {
      status: 'empty',
      // Too short for a piece, where a piece is asked for.
      stop: wanted < 1 ? 'enough' : 'shift',
      reason: refusal('shift-too-short', {
        shiftMinutes,
        needMinutes,
        baseMinutes,
        proficiencyPercent: profPct,
      }),
    };
  }
  if (wanted < 1) return ENOUGH;
  const requirements = definitionRecipeRequirements(recipe);
  const allocate = (batches: number) =>
    allocateRequirementsFromInventory({
      demands: requirements.map((entry) => ({
        demandId: entry.demandId,
        requirement: entry.requirement,
        multiplier: batches,
      })),
      inventory: materials,
      terms: input.space.terms,
    });
  let low = 0;
  let high = Math.min(maxByTime, wanted);
  let allocation: ReturnType<typeof allocate> | undefined;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = allocate(mid);
    if (candidate.ok) {
      low = mid;
      allocation = candidate;
    } else high = mid - 1;
  }
  if (low < 1 || allocation === undefined || !allocation.ok) {
    const one = allocate(1);
    const goods = one.ok ? [] : one.missing;
    return {
      status: 'empty',
      stop: 'materials',
      goods,
      reason: refusal('firm-lacks-inputs', { commodities: goods }),
    };
  }
  const batches = low;
  const given = Object.fromEntries(
    Object.entries(allocation.goods).filter(([good]) => theirs?.goods[good] !== undefined),
  );
  // Nothing of theirs goes into it: it is the firm's own work.
  if (theirs !== undefined && Object.keys(given).length === 0) return ENOUGH;
  // Work that is done at the owner's number, or with the materials, is over then; its maker stays,
  // and goes on when some of it is gone or a lorry has come (`resumedWorkEvents`).
  const durationMs = batches < maxByTime ? effectiveWorkMs * batches : input.shiftMs;
  const wearShare = Math.min(1, durationMs / (input.wholeShiftMs ?? input.shiftMs));
  const toolFacts = stockTools(
    stockOf(input, enterprise.inventory),
    source.tools.map((tool) => tool.commodity),
  );
  const toolWear: {
    readonly batchId: string;
    readonly wear: number;
    readonly remainingDurability: number;
  }[] = [];
  for (const requirement of source.tools) {
    const fact = toolFacts.find(
      (candidate) =>
        candidate.definitionId === requirement.commodity &&
        candidate.durability >= requirement.wearPerSession * wearShare,
    );
    if (fact === undefined) {
      const present = (enterprise.inventory[requirement.commodity] ?? 0) > 0;
      return {
        status: 'rejected',
        stop: 'tool',
        goods: [requirement.commodity],
        reason: refusal('work-tool-needed', {
          commodity: requirement.commodity,
          wornOut: present,
        }),
      };
    }
    toolWear.push({
      batchId: fact.batchId,
      wear: round(requirement.wearPerSession * wearShare),
      remainingDurability: round(fact.durability - requirement.wearPerSession * wearShare),
    });
  }
  const consumed = Object.fromEntries(
    Object.entries(allocation.goods).sort(([left], [right]) => left.localeCompare(right, 'en')),
  );
  const produced = scaleTable(source.outputs, batches);
  const byproducts = scaleTable(source.byproducts, batches);
  const workMs = Math.max(1, effectiveWorkMs * batches);
  const startedAt = input.at;
  const endsAt = startedAt + durationMs;
  const slots = source.siteCapacity.slots;
  const entries = calendarEntries(input.projection);
  const reservation = reserveFactorySlot({
    projection: input.projection,
    factory: input.factory,
    sessionId: input.sessionId,
    workerId: input.workerId,
    stationId,
    facilityKind: input.line.facilityKind,
    slots,
    from: startedAt,
    to: endsAt,
    tools: toolWear.map(({ batchId }) => toolNamed(toolFacts, batchId)),
    entries,
  });
  if (!reservation.ok)
    return { ...reservation.stand, status: 'rejected', reason: reservation.reason };
  const evaluation: FactoryRecipeEvaluation = {
    kind: 'recipe',
    batches,
    consumed,
    produced,
    byproducts,
    workMs,
    durationMs,
    toolWear,
  };
  const session: FactorySessionRecord = {
    sessionId: input.sessionId,
    enterpriseId: input.enterpriseId,
    laborSessionId: input.laborSessionId,
    lineId: input.line.lineId,
    workerId: input.workerId,
    stationId,
    siteSlot: reservation.siteSlot,
    slots,
    facilityKind: input.line.facilityKind,
    facilitySlots: reservation.facilitySlots,
    startedAt,
    endsAt,
    workMs,
    source,
    inputBatches: [],
    tools: toolFacts,
    workerProficiency: input.workerProficiency,
    evaluation,
    ...(theirs === undefined ? {} : { madeFor: { ownerId: theirs.ownerId, materials: given } }),
    status: 'active',
  };
  return { status: 'planned', session };
}

/** What a holder's stock gives each slot of a method, or the first slot it cannot fill. */
export function allocateMethodInputs(
  method: MethodSpec,
  available: readonly BatchProfile[],
  batchesToMake: number,
): { readonly entries: readonly MethodEvaluationBatch[] } | { readonly missingSlot: string } {
  const remaining = new Map(available.map((batch) => [batch.batchId, batch.quantity]));
  const entries: MethodEvaluationBatch[] = [];
  for (const slot of method.inputs) {
    let left = slot.requirement.quantity * batchesToMake;
    for (const batch of available) {
      if (left <= 1e-9) break;
      if (!matchesRequirement(slot.requirement, batch)) continue;
      const take = Math.min(remaining.get(batch.batchId) ?? 0, left);
      if (!(take > 1e-9)) continue;
      remaining.set(batch.batchId, (remaining.get(batch.batchId) ?? 0) - take);
      entries.push({ slotId: slot.slotId, batch, quantity: round(take) });
      left -= take;
    }
    if (left > 1e-9) return { missingSlot: slot.slotId };
  }
  return { entries };
}

function evaluateDefinition(input: {
  readonly method: MethodSpec;
  readonly space: UseSpaceTerms;
  readonly parameters: Readonly<Record<string, number>>;
  readonly inputBatches: readonly MethodEvaluationBatch[];
  readonly tools: readonly FactoryToolFact[];
  readonly workerProficiency: number;
  readonly batchesToMake: number;
}) {
  return evaluateTransformation({
    spec: input.method,
    space: input.space,
    batches: input.inputBatches,
    parameters: input.parameters,
    workerProficiency: input.workerProficiency,
    tools: input.tools.map((tool) => ({
      batchId: tool.batchId,
      capabilities: { ...tool.capabilities },
      durability: tool.durability,
    })),
    batchesToMake: input.batchesToMake,
    environment: { hiddenParameter: 0 },
  });
}

function planDefinitionSession(input: FactoryStartPlanInput): FactoryStartPlanResult {
  const line = input.line;
  if (line.kind !== 'definition') return barred('factory:line-kind');
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return barred('enterprise is missing');
  if (!(input.shiftMs > 0)) return barred('factory:shift-invalid');
  const method = line.method;
  if (method.capacityRequirement.semantics !== 'time-slot')
    return barred(`factory-capacity-unsupported:${method.capacityRequirement.semantics}`);
  if (method.family === 'grow' || method.family === 'extract')
    return barred(`factory-method-unsupported:${method.family}`);
  const source = factoryDefinitionSourceOf({
    definitionId: line.definitionId,
    method,
    parameters: line.parameters,
    displayName: line.displayName,
    dimensions: input.space.terms.dimensions,
  });
  const holder = stockOf(input, enterprise.inventory);
  const available = stockProfiles(holder);
  const toolFacts = stockTools(holder);
  const evaluateFor = (
    batches: number,
  ):
    | {
        readonly ok: true;
        readonly inputBatches: readonly MethodEvaluationBatch[];
        readonly evaluation: MethodEvaluationSuccess;
      }
    | (WorkStand & { readonly ok: false; readonly reason: RefusalReason }) => {
    const allocated = allocateMethodInputs(method, available, batches);
    if ('missingSlot' in allocated)
      return {
        ok: false,
        stop: 'materials',
        goods: [allocated.missingSlot],
        reason: refusal('firm-lacks-inputs', { commodities: [allocated.missingSlot] }),
      };
    const evaluation = evaluateDefinition({
      method,
      space: input.space.terms,
      parameters: line.parameters,
      inputBatches: allocated.entries,
      tools: toolFacts,
      workerProficiency: input.workerProficiency,
      batchesToMake: batches,
    });
    if (!evaluation.ok)
      return {
        ok: false,
        stop: /^tool-/u.test(evaluation.reason) ? 'tool' : 'barred',
        reason: evaluation.reason,
      };
    if ((evaluation.outcome ?? 'success') === 'failed')
      return { ok: false, stop: 'barred', reason: 'factory-method-failed' };
    if (evaluation.durationMs > input.shiftMs)
      return {
        ok: false,
        stop: 'shift',
        reason: refusal('shift-too-short', {
          shiftMinutes: Math.floor(input.shiftMs / 60_000),
          needMinutes: Math.ceil(evaluation.durationMs / 60_000),
        }),
      };
    if (!(evaluation.output.quantity > 0))
      return { ok: false, stop: 'barred', reason: 'factory-no-output' };
    return { ok: true, inputBatches: allocated.entries, evaluation };
  };
  const first = evaluateFor(1);
  if (!first.ok) {
    const { ok: _no, reason, ...stand } = first;
    void _no;
    if (typeof reason !== 'string') return { ...stand, status: 'empty', reason };
    const [cause, capability] = reason.split(':');
    return {
      ...stand,
      status: 'rejected',
      reason:
        (cause === 'tool-required' || cause === 'tool-exhausted') && capability !== undefined
          ? refusal('recipe:tool-needed', { capability })
          : refusal('work-makes-nothing', { cause: reason }),
    };
  }
  const wanted = batchesToKept(
    input.projection,
    enterprise,
    Object.fromEntries(
      goodsMadeBy({
        definitionId: line.definitionId,
        label: line.displayName,
        method,
        evaluation: {
          ...first.evaluation,
          output: { ...first.evaluation.output, definitionId: line.definitionId },
        },
      })
        // What is left over in the making is not what it is made for.
        .filter(({ good }) => good.byproductId === undefined)
        .map(({ good, quantity }) => [good.goodId, quantity]),
    ),
  );
  if (wanted < 1) return ENOUGH;
  const maxByTime = Math.min(
    1_000,
    wanted,
    Math.max(1, Math.floor(input.shiftMs / Math.max(1, first.evaluation.durationMs))),
  );
  let best = { batches: 1, ...first };
  let low = 1;
  let high = maxByTime;
  while (low <= high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = evaluateFor(mid);
    if (candidate.ok) {
      best = { batches: mid, ...candidate };
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const evaluationWithId: MethodEvaluationSuccess = {
    ...best.evaluation,
    output: { ...best.evaluation.output, definitionId: line.definitionId },
  };
  const worker = input.projection.agents[input.workerId];
  const stationId = line.sitePlaceId || enterprise.placeId || worker?.locationId || '';
  if (!stationId) return barred('factory:site-place-missing');
  const slots = Math.max(1, method.capacityRequirement.slots ?? 1);
  const startedAt = input.at;
  const workMs = Math.max(1, Math.round(evaluationWithId.workMs));
  const durationMs = Math.max(1, Math.round(evaluationWithId.durationMs));
  const endsAt = startedAt + durationMs;
  const reservation = reserveFactorySlot({
    projection: input.projection,
    factory: input.factory,
    sessionId: input.sessionId,
    workerId: input.workerId,
    stationId,
    facilityKind: line.facilityKind,
    slots,
    from: startedAt,
    to: endsAt,
    tools: evaluationWithId.toolWear.map(({ batchId }) => toolNamed(toolFacts, batchId)),
    entries: calendarEntries(input.projection),
  });
  if (!reservation.ok)
    return { ...reservation.stand, status: 'rejected', reason: reservation.reason };
  const evaluation: FactoryDefinitionEvaluation = {
    kind: 'definition',
    batches: best.batches,
    evaluation: evaluationWithId,
  };
  const session: FactorySessionRecord = {
    sessionId: input.sessionId,
    enterpriseId: input.enterpriseId,
    laborSessionId: input.laborSessionId,
    lineId: line.lineId,
    workerId: input.workerId,
    stationId,
    siteSlot: reservation.siteSlot,
    slots,
    facilityKind: line.facilityKind,
    facilitySlots: reservation.facilitySlots,
    startedAt,
    endsAt,
    workMs,
    source,
    inputBatches: best.inputBatches,
    tools: toolFacts,
    workerProficiency: input.workerProficiency,
    evaluation,
    status: 'active',
  };
  return { status: 'planned', session };
}

/** Plan one batch session for a worker's shift on a resolved line. */
export function planFactoryStart(input: FactoryStartPlanInput): FactoryStartPlanResult {
  // A firm whose power or water is cut off makes nothing.
  const cut = enterpriseUtilityLimit(input.projection, input.enterpriseId, input.at);
  if (cut?.blocked === true)
    return {
      status: 'rejected',
      stop: 'power',
      goods: [cut.carrier],
      reason: `utility-capacity-exhausted:${cut.carrier}`,
    };
  const enterprise = input.projection.enterprises[input.enterpriseId];
  /** Whose place it is to work in is asked of the one rule for where a firm may be. */
  const isOutOf = (placeId: string, at: number) =>
    enterprise !== undefined &&
    placeId !== '' &&
    mayUseBuilding(input.projection, enterprise, placeId, at) === false;
  if (isOutOf(input.line.sitePlaceId || enterprise?.placeId || '', input.at))
    return barred(refusal('factory:use-right-expired'));
  const result =
    input.line.kind === 'recipe' ? planRecipeSession(input) : planDefinitionSession(input);
  if (result.status === 'planned' && isOutOf(result.session.stationId, result.session.endsAt))
    return barred(refusal('factory:use-right-expired'));
  return result;
}

/** When what is on the way to the firm lets work start that lacks materials now. */
export function factoryGoesOnAt(input: FactoryStartPlanInput): number | undefined {
  const until = input.at + input.shiftMs;
  return firmStockToCome(input.projection, input.enterpriseId, until).find(
    ({ at, projection }) =>
      planFactoryStart({ ...input, projection, at, shiftMs: until - at }).status === 'planned',
  )?.at;
}

/** What a plan that makes nothing says of whoever is at work on it. */
export const standOf = (
  plan: Exclude<FactoryStartPlanResult, { readonly status: 'planned' }>,
): WorkStand => ({
  stop: plan.stop,
  ...(plan.goods === undefined || plan.goods.length === 0 ? {} : { goods: plan.goods }),
});

/** Somebody at work makes nothing for now, and why. */
export const workStoodEvent = (input: {
  readonly laborSessionId: string;
  readonly stand: WorkStand;
  readonly requestId: string;
  readonly simulationId: string;
  readonly occurredAt: number;
  readonly nextSequence: number;
}): WorldEvent =>
  factoryEventEnvelope({
    id: `${input.requestId}:stood`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    occurredAt: input.occurredAt,
    sequence: input.nextSequence,
    type: 'FactoryWorkStood',
    payload: {
      version: FACTORY_BATCH_VERSION,
      laborSessionId: input.laborSessionId,
      at: input.occurredAt,
      stand: input.stand,
    },
  });

export function factoryStartEvent(input: {
  readonly session: FactorySessionRecord;
  readonly requestId: string;
  readonly simulationId: string;
  readonly occurredAt: number;
  readonly nextSequence: number;
}): WorldEvent {
  assertFactorySessionRecord(input.session);
  return factoryEventEnvelope({
    id: `${input.requestId}:factory-start`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    occurredAt: input.occurredAt,
    sequence: input.nextSequence,
    type: 'FactoryBatchStarted',
    payload: { version: FACTORY_BATCH_VERSION, session: input.session },
  });
}

/** The batches of recipes under way that are done by `at` and not in the firm's stock yet. */
export function factoryBatchesDoneEvents(input: {
  readonly projection: WorldProjection;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): readonly WorldEvent[] {
  return activeFactorySessions(factoryStateOf(input.projection))
    .filter((session) => session.endsAt > input.at)
    .sort((left, right) => left.sessionId.localeCompare(right.sessionId, 'en'))
    .flatMap((session) => {
      const batches = recipeBatchesDone(session, input.at);
      return batches > (session.handedOver ?? 0) ? [{ sessionId: session.sessionId, batches }] : [];
    })
    .map((done, index) =>
      factoryEventEnvelope({
        id: `${input.requestId}:factory-done:${index}`,
        simulationId: input.simulationId,
        commandId: input.requestId,
        occurredAt: input.at,
        sequence: input.nextSequence + index,
        type: 'FactoryBatchesDone',
        payload: { version: FACTORY_BATCH_VERSION, ...done, at: input.at },
      }),
    );
}

/** How many batches of a recipe are done by `at`; a method of one's own is one lot, done at its end. */
export const recipeBatchesDone = (session: FactorySessionRecord, at: number): number =>
  session.evaluation.kind === 'recipe'
    ? batchesDone(session.evaluation.batches, at - session.startedAt, session.evaluation.workMs)
    : 0;

/** Due completion facts for active factory sessions whose interval elapsed by `at`. */
export function factoryCompletionEvents(input: {
  readonly projection: WorldProjection;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): readonly WorldEvent[] {
  const due = activeFactorySessions(factoryStateOf(input.projection))
    .filter((session) => session.endsAt <= input.at)
    .sort(
      (left, right) =>
        left.endsAt - right.endsAt || left.sessionId.localeCompare(right.sessionId, 'en'),
    );
  return due.map((session, index) =>
    factoryEventEnvelope({
      id: `${input.requestId}:factory-complete:${index}`,
      simulationId: input.simulationId,
      commandId: input.requestId,
      occurredAt: session.endsAt,
      sequence: input.nextSequence + index,
      type: 'FactoryBatchCompleted',
      payload: {
        version: FACTORY_BATCH_VERSION,
        sessionId: session.sessionId,
        completedAt: session.endsAt,
      },
    }),
  );
}

/** What a session put down at `at` made, and the materials it did not use. */
export function factoryStoppedAt(
  session: FactorySessionRecord,
  at: number,
): { readonly evaluation: FactoryEvaluation; readonly returned: Inventory } {
  const { evaluation, source } = session;
  const elapsedMs = at - session.startedAt;
  if (evaluation.kind === 'recipe') {
    const batches = batchesDone(evaluation.batches, elapsedMs, evaluation.workMs);
    const part = (goods: Inventory) => scaleTable(goods, batches / evaluation.batches);
    const consumed = part(evaluation.consumed);
    return {
      evaluation: {
        ...evaluation,
        batches,
        consumed,
        produced: part(evaluation.produced),
        byproducts: part(evaluation.byproducts),
      },
      returned: goodsLeft(evaluation.consumed, consumed),
    };
  }
  if (source.kind !== 'definition') throw new Error('invalid-factory-session:source');
  const whole = evaluation.evaluation;
  const wear = new Map(whole.toolWear.map((one) => [one.batchId, one.wear]));
  const batches = batchesDone(evaluation.batches, elapsedMs, whole.durationMs);
  const done = evaluationOfFirst(
    {
      method: source.method,
      dimensions: source.dimensions,
      inputBatches: session.inputBatches,
      parameters: source.parameters,
      workerProficiency: session.workerProficiency,
      // As they were when the work began: the record has them worn already.
      tools: session.tools.map((tool) => ({
        ...tool,
        durability: tool.durability + (wear.get(tool.batchId) ?? 0),
      })),
      environment: { hiddenParameter: 0 },
      evaluation: whole,
      batches: evaluation.batches,
    },
    batches,
  );
  return {
    evaluation: {
      kind: 'definition',
      batches: done === undefined ? 0 : batches,
      evaluation: done ?? {
        ...whole,
        consumed: [],
        output: { ...whole.output, quantity: 0 },
        byproducts: [],
      },
    },
    returned: goodsLeft(goodsUsed(whole), goodsUsed(done)),
  };
}

/** Interrupt (or complete, if already due) the batch tied to one resident labour session. */
export function factoryEventsForStoppedLabor(input: {
  readonly projection: WorldProjection;
  readonly laborSessionId: string;
  readonly at: number;
  readonly reason?: string;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): readonly WorldEvent[] {
  const session = activeFactorySessions(factoryStateOf(input.projection)).find(
    (entry) => entry.laborSessionId === input.laborSessionId,
  );
  if (session === undefined) return [];
  if (input.at >= session.endsAt)
    return [
      factoryEventEnvelope({
        id: `${input.requestId}:factory-complete`,
        simulationId: input.simulationId,
        commandId: input.requestId,
        occurredAt: session.endsAt,
        sequence: input.nextSequence,
        type: 'FactoryBatchCompleted',
        payload: {
          version: FACTORY_BATCH_VERSION,
          sessionId: session.sessionId,
          completedAt: session.endsAt,
        },
      }),
    ];
  const { evaluation, returned } = factoryStoppedAt(session, input.at);
  return [
    factoryEventEnvelope({
      id: `${input.requestId}:factory-interrupt`,
      simulationId: input.simulationId,
      commandId: input.requestId,
      occurredAt: input.at,
      sequence: input.nextSequence,
      type: 'FactoryBatchInterrupted',
      payload: {
        version: FACTORY_BATCH_VERSION,
        sessionId: session.sessionId,
        interruptedAt: input.at,
        batches: evaluation.batches,
        returned,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      },
    }),
  ];
}
