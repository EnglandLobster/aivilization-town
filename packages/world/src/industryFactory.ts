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
import { addInventory, type Inventory } from '@aivilization/economy';
import { useRightCoversInstant, type ServiceUseRightGrant } from '@aivilization/services';
import {
  assertMethodParameters,
  evaluateTransformation,
  matchesRequirement,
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
import type { ProcessRecipeV2 } from '@aivilization/materials';
import {
  decideAddEnterpriseProductionLine,
  decideRemoveEnterpriseProductionLine,
  decideSetEnterpriseProductionLineActive,
  type EnterpriseProductionLine,
} from '@aivilization/enterprise';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { industryStateOf, productHoldsBy } from './industryProjection';
import { serviceStateOf } from './serviceProjection';
import { activeLicenseFor } from './handlers/composite';
import { patentsOf } from './handlers/patents';
import { allocateRequirementsFromInventory } from './useSpace';
import {
  FACTORY_BATCH_VERSION,
  activeFactorySessions,
  assertFactorySessionRecord,
  factoryDefinitionSourceOf,
  factoryIntervalOverlaps,
  factoryRecipeSourceOf,
  factoryStateOf,
  type FactoryBatchSource,
  type FactoryDefinitionEvaluation,
  type FactoryEvaluation,
  type FactoryRecipeEvaluation,
  type FactorySessionRecord,
  type FactoryToolFact,
  type IndustryFactoryPolicy,
} from './industryFactoryModel';
import type { FactoryEventPayloadByType } from './industryFactoryEvents';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

const round = (value: number): number => Math.round(value * 1e9) / 1e9;

const scaleTable = (table: Readonly<Record<string, number>>, amount: number): Inventory =>
  Object.fromEntries(
    Object.entries(table)
      .filter(([, per]) => per > 0)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([good, per]) => [good, round(per * amount)]),
  );

const inventoryAdd = (inventory: Inventory, added: Inventory): Inventory => {
  let next = inventory;
  for (const [good, quantity] of Object.entries(added))
    if (quantity > 0) next = addInventory(next, good, quantity);
  return next;
};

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

/** Both the firm itself and its owner may hold a definition (registration, copy, or licence). */
export function mayUseProductDefinition(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly actorId: string;
  readonly definitionId: string;
  readonly at: number;
}): boolean {
  if (
    productHoldsBy(input.projection, input.enterpriseId, input.definitionId) ||
    productHoldsBy(input.projection, input.actorId, input.definitionId)
  )
    return true;
  const patents = patentsOf(input.projection);
  const patentId = patents.byArtifact[input.definitionId];
  if (patentId !== undefined) {
    const live = Object.values(patents.licenses).some(
      (license) =>
        license.patentId === patentId &&
        (license.licenseeId === input.enterpriseId || license.licenseeId === input.actorId) &&
        input.at >= license.grantedAt &&
        input.at < license.grantedAt + license.termMs,
    );
    if (live) return true;
  }
  return (
    activeLicenseFor(input.projection, input.enterpriseId, input.definitionId, input.at) !==
      undefined ||
    activeLicenseFor(input.projection, input.actorId, input.definitionId, input.at) !== undefined
  );
}

export type FactoryLinePlanInput = {
  readonly action: 'add' | 'set-active' | 'remove';
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly enterpriseId: string;
  readonly definitionId?: string;
  readonly recipeId?: string;
  readonly lineId?: string;
  readonly active?: boolean;
  readonly facilityKind?: string;
  readonly parameters?: Readonly<Record<string, number>>;
  readonly requestId: string;
  readonly simulationId: string;
  readonly at: number;
  readonly nextSequence: number;
  readonly authorization?: Parameters<typeof decideAddEnterpriseProductionLine>[0]['authorize'];
};

export type FactoryLinePlanResult =
  | {
      readonly status: 'accepted';
      readonly events: readonly WorldEvent[];
      readonly data: Record<string, unknown>;
    }
  | { readonly status: 'rejected'; readonly reason: string };

function processRecipeOf(
  projection: WorldProjection,
  recipeId: string,
): ProcessRecipeV2 | undefined {
  return projection.materials?.processV2?.policy.recipes.recipes.find(
    (recipe) => recipe.id === recipeId,
  );
}

function lineIdFor(
  enterprise: { readonly productionLines?: readonly EnterpriseProductionLine[] },
  seed: string,
): string {
  const taken = new Set(enterprise.productionLines?.map((line) => line.lineId) ?? []);
  const base = `line:${seed.replace(/[^A-Za-z0-9:._-]/gu, '_').slice(0, 64)}`;
  if (!taken.has(base)) return base;
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = `${base}:${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error('factory-line-id-exhausted');
}

/** Handle the `industry.line` management operation (add / switch / remove a firm line). */
export function handleFactoryLineOperation(input: FactoryLinePlanInput): FactoryLinePlanResult {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return { status: 'rejected', reason: 'enterprise is missing' };
  const actor = input.projection.agents[input.actorId];
  if (actor === undefined) return { status: 'rejected', reason: 'factory:unknown-actor' };
  if (input.action === 'set-active' || input.action === 'remove') {
    if (typeof input.lineId !== 'string' || !input.lineId)
      return { status: 'rejected', reason: 'factory:line-id' };
    const decision =
      input.action === 'set-active'
        ? decideSetEnterpriseProductionLineActive({
            enterprise,
            actorAgentId: asAgentId(input.actorId),
            lineId: input.lineId,
            active: input.active === true,
            ...(input.authorization ? { authorize: input.authorization } : {}),
          })
        : decideRemoveEnterpriseProductionLine({
            enterprise,
            actorAgentId: asAgentId(input.actorId),
            lineId: input.lineId,
            ...(input.authorization ? { authorize: input.authorization } : {}),
          });
    if (decision.status === 'rejected') return { status: 'rejected', reason: decision.reason };
    const event = decision.events[0]!;
    if (
      event.type !== 'EnterpriseProductionLineActiveSet' &&
      event.type !== 'EnterpriseProductionLineRemoved'
    )
      throw Error('factory-line-event-mismatch');

    return {
      status: 'accepted',
      events: [
        // eslint-disable-next-line no-restricted-syntax -- validated event boundary: the decision event and payload share one type.
        createEventEnvelope({
          id: `${input.requestId}:line`,
          simulationId: input.simulationId,
          commandId: input.requestId,
          type: event.type,
          payload:
            event.type === 'EnterpriseProductionLineActiveSet'
              ? {
                  enterpriseId: enterprise.enterpriseId,
                  actorId: actor.agentId,
                  lineId: event.lineId,
                  active: event.active,
                  ...(event.authority ? { managementAuthority: event.authority } : {}),
                }
              : {
                  enterpriseId: enterprise.enterpriseId,
                  actorId: actor.agentId,
                  lineId: event.lineId,
                  ...(event.authority ? { managementAuthority: event.authority } : {}),
                },
          occurredAt: input.at,
          sequence: input.nextSequence,
        }) as unknown as WorldEvent,
      ],
      data: { action: input.action, lineId: input.lineId },
    };
  }
  let line: EnterpriseProductionLine;
  if (typeof input.definitionId === 'string' && input.definitionId.length > 0) {
    const record = industryStateOf(input.projection).products.definitions[input.definitionId];
    if (record === undefined)
      return { status: 'rejected', reason: `factory:unknown-definition:${input.definitionId}` };
    if (
      !mayUseProductDefinition({
        projection: input.projection,
        enterpriseId: enterprise.enterpriseId,
        actorId: input.actorId,
        definitionId: input.definitionId,
        at: input.at,
      })
    )
      return { status: 'rejected', reason: 'factory:definition-not-held-or-licensed' };
    const method = record.definition.method;
    const placeId = enterprise.placeId;
    if (placeId === undefined) return { status: 'rejected', reason: 'factory:site-place-missing' };
    const facilityKind = input.facilityKind ?? method.capacityRequirement.facilityKind;
    let parameters: Record<string, number> = { ...record.definition.parameters };
    if (input.parameters !== undefined) {
      try {
        assertMethodParameters(method, input.parameters);
      } catch {
        return { status: 'rejected', reason: 'factory:parameters-invalid' };
      }
      parameters = { ...input.parameters };
    }
    line = {
      lineId:
        input.lineId ??
        lineIdFor(enterprise, `${input.definitionId.slice(3, 23) || input.definitionId}`),
      source: 'definition',
      definitionId: input.definitionId,
      methodId: method.methodId,
      parameters,
      sitePlaceId: placeId,
      facilityKind,
      active: true,
      createdAt: input.at,
      createdBy: actor.agentId,
    };
  } else if (typeof input.recipeId === 'string' && input.recipeId.length > 0) {
    const recipe = processRecipeOf(input.projection, input.recipeId);
    if (recipe === undefined)
      return { status: 'rejected', reason: `factory:unknown-recipe:${input.recipeId}` };
    if (enterprise.industryTag !== undefined && recipe.industryTag !== enterprise.industryTag)
      return {
        status: 'rejected',
        reason: `recipe-not-of-this-trade:${enterprise.industryTag}`,
      };
    const placeId = enterprise.placeId;
    if (placeId === undefined) return { status: 'rejected', reason: 'factory:site-place-missing' };
    line = {
      lineId: input.lineId ?? lineIdFor(enterprise, `recipe-${input.recipeId}`),
      source: 'recipe',
      recipeId: input.recipeId,
      methodId: recipe.id,
      sitePlaceId: placeId,
      facilityKind: input.facilityKind ?? 'workplace',
      active: true,
      createdAt: input.at,
      createdBy: actor.agentId,
    };
  } else {
    return { status: 'rejected', reason: 'factory:line-source-required' };
  }
  const decision = decideAddEnterpriseProductionLine({
    enterprise,
    actorAgentId: actor.agentId,
    line,
    ...(input.authorization ? { authorize: input.authorization } : {}),
  });
  if (decision.status === 'rejected') return { status: 'rejected', reason: decision.reason };
  const event = decision.events[0]!;
  if (event.type !== 'EnterpriseProductionLineAdded') throw Error('factory-line-event-mismatch');
  return {
    status: 'accepted',
    events: [
      createEventEnvelope({
        id: `${input.requestId}:line`,
        simulationId: input.simulationId,
        commandId: input.requestId,
        type: 'EnterpriseProductionLineAdded',
        payload: {
          enterpriseId: enterprise.enterpriseId,
          actorId: actor.agentId,
          line: event.line,
          ...(event.authority ? { managementAuthority: event.authority } : {}),
        },
        occurredAt: input.at,
        sequence: input.nextSequence,
      }),
    ],
    data: { action: 'add', line: event.line },
  };
}

export type ResolvedFactoryLine =
  | {
      readonly kind: 'recipe';
      readonly lineId: string;
      readonly recipeId: string;
      readonly recipe: ProcessRecipeV2;
      readonly sitePlaceId: string;
      readonly facilityKind: string;
      readonly active: boolean;
    }
  | {
      readonly kind: 'definition';
      readonly lineId: string;
      readonly line: EnterpriseProductionLine;
      readonly definitionId: string;
      readonly method: MethodSpec;
      readonly parameters: Readonly<Record<string, number>>;
      readonly displayName: string;
      readonly sitePlaceId: string;
      readonly facilityKind: string;
      readonly active: boolean;
    };

/** Resolve the line a work command names, or the firm's default active line / recipe. */
export function resolveFactoryLine(input: {
  readonly projection: WorldProjection;
  readonly enterprise: {
    readonly enterpriseId: string;
    readonly placeId?: string;
    readonly productionRecipeId?: string;
    readonly productionLines?: readonly EnterpriseProductionLine[];
  };
  readonly recipeId?: string;
}): ResolvedFactoryLine | undefined {
  const { projection, enterprise } = input;
  const lines = [...(enterprise.productionLines ?? [])].sort((left, right) =>
    left.lineId.localeCompare(right.lineId, 'en'),
  );
  const resolveExplicit = (line: EnterpriseProductionLine): ResolvedFactoryLine | undefined => {
    if (line.source === 'recipe' && line.recipeId !== undefined) {
      const recipe = processRecipeOf(projection, line.recipeId);
      if (recipe === undefined) return undefined;
      return {
        kind: 'recipe',
        lineId: line.lineId,
        recipeId: recipe.id,
        recipe,
        sitePlaceId: line.sitePlaceId,
        facilityKind: line.facilityKind,
        active: line.active,
      };
    }
    if (line.source === 'definition' && line.definitionId !== undefined) {
      const record = industryStateOf(projection).products.definitions[line.definitionId];
      if (record === undefined) return undefined;
      return {
        kind: 'definition',
        lineId: line.lineId,
        line,
        definitionId: line.definitionId,
        method: record.definition.method,
        parameters: line.parameters ?? record.definition.parameters,
        displayName: record.displayName,
        sitePlaceId: line.sitePlaceId,
        facilityKind: line.facilityKind,
        active: line.active,
      };
    }
    return undefined;
  };
  const recipeLine = (recipeId: string): ResolvedFactoryLine | undefined => {
    const recipe = processRecipeOf(projection, recipeId);
    if (recipe === undefined) return undefined;
    return {
      kind: 'recipe',
      lineId: `recipe:${recipeId}`,
      recipeId,
      recipe,
      sitePlaceId: enterprise.placeId ?? '',
      facilityKind: 'workplace',
      active: true,
    };
  };
  if (input.recipeId !== undefined) {
    const byLine = lines.find((line) => line.lineId === input.recipeId);
    if (byLine !== undefined) return resolveExplicit(byLine);
    return recipeLine(input.recipeId);
  }
  const active = lines.find((line) => line.active);
  if (active !== undefined) return resolveExplicit(active);
  if (enterprise.productionRecipeId !== undefined) return recipeLine(enterprise.productionRecipeId);
  return undefined;
}

export type FactoryStartPlanInput = {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly workerId: string;
  readonly line: ResolvedFactoryLine;
  readonly sessionId: string;
  readonly laborSessionId: string;
  readonly shiftMs: number;
  readonly proficiencyOutput: number;
  readonly workerProficiency: number;
  readonly at: number;
  readonly space: UseSpaceConfig;
  readonly factory: IndustryFactoryPolicy;
};

export type FactoryStartPlanResult =
  | { readonly status: 'planned'; readonly session: FactorySessionRecord }
  | { readonly status: 'empty'; readonly reason: string }
  | { readonly status: 'rejected'; readonly reason: string };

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
  const processState = projection.materials?.processV2;
  if (processState !== undefined)
    for (const session of Object.values(processState.sessions))
      if (session.status === 'active')
        entries.push({
          sessionId: `process:${session.sessionId}`,
          actorId: session.actorId,
          stationId: session.stationId,
          siteSlot: session.siteSlot,
          slots: session.slots,
          from: session.startedAt,
          to: session.endsAt,
          toolBatchIds: session.toolBatchIds,
        });
  for (const reservation of Object.values(projection.w1Dining?.reservations ?? {}))
    entries.push({
      sessionId: `dining:${reservation.sessionId}`,
      actorId: reservation.actorId,
      stationId: reservation.stationId,
      siteSlot: reservation.slot,
      slots: 1,
      from: reservation.from,
      to: reservation.to,
      toolBatchIds: [],
    });
  return entries;
}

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
  readonly toolBatchIds: readonly string[];
  readonly entries: readonly ActiveCalendarEntry[];
}):
  | { readonly ok: true; readonly siteSlot: number; readonly facilitySlots: number }
  | { readonly ok: false; readonly reason: string } {
  const capacity = facilityCapacityOf(input.factory.capacity, input.facilityKind);
  if (capacity === undefined)
    return { ok: false, reason: `factory-capacity-kind-unknown:${input.facilityKind}` };
  if (capacity.semantics !== 'time-slot')
    return { ok: false, reason: `factory-capacity-unsupported:${capacity.semantics}` };
  if (input.slots > capacity.slots)
    return { ok: false, reason: 'process-station-capacity-insufficient' };
  for (const active of input.entries) {
    if (
      !factoryIntervalOverlaps(
        { from: active.from, to: active.to },
        { from: input.from, to: input.to },
      )
    )
      continue;
    if (active.actorId === input.workerId) return { ok: false, reason: 'process-actor-busy' };
    if (active.toolBatchIds.some((id) => input.toolBatchIds.includes(id)))
      return { ok: false, reason: 'process-tool-busy' };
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
  return { ok: false, reason: 'process-station-slot-taken' };
}

function toolFactsFor(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly enterpriseInventory: Inventory;
  readonly space: UseSpaceTerms;
  readonly includeCommodities?: readonly string[];
}): readonly FactoryToolFact[] {
  const toolDurability = industryStateOf(input.projection).toolDurability;
  const facts: FactoryToolFact[] = [];
  const seen = new Set<string>();
  const addFact = (definitionId: string, coordinates: Readonly<Record<string, number>>) => {
    const capabilities = Object.fromEntries(
      Object.entries(coordinates).filter(
        ([dimensionId, value]) => dimensionId.startsWith('cap.') && value > 0,
      ),
    );
    if (Object.keys(capabilities).length === 0) return;
    const batchId = `inv:${input.enterpriseId}:${definitionId}`;
    if (seen.has(batchId)) return;
    seen.add(batchId);
    const durability = toolDurability[batchId] ?? coordinates['durability'] ?? 1;
    facts.push({ batchId, definitionId, capabilities, durability });
  };
  for (const [definitionId, quantity] of Object.entries(input.enterpriseInventory).sort(
    ([left], [right]) => left.localeCompare(right, 'en'),
  )) {
    if (!(quantity > 0)) continue;
    if (input.includeCommodities !== undefined && !input.includeCommodities.includes(definitionId))
      continue;
    const point = input.space.points.find((entry) => entry.definitionId === definitionId);
    if (point !== undefined) addFact(definitionId, point.coordinates);
  }
  for (const batch of Object.values(industryStateOf(input.projection).batches).sort((left, right) =>
    left.batchId.localeCompare(right.batchId, 'en'),
  )) {
    if (
      batch.ownerKind !== 'enterprise' ||
      batch.ownerId !== input.enterpriseId ||
      !(batch.quantity > 0)
    )
      continue;
    const capabilities = Object.fromEntries(
      Object.entries(batch.coordinates).filter(
        ([dimensionId, value]) => dimensionId.startsWith('cap.') && value > 0,
      ),
    );
    if (Object.keys(capabilities).length === 0) continue;
    if (seen.has(batch.batchId)) continue;
    seen.add(batch.batchId);
    const durability = toolDurability[batch.batchId] ?? batch.coordinates['durability'] ?? 1;
    facts.push({
      batchId: batch.batchId,
      definitionId: batch.definitionId,
      capabilities,
      durability,
    });
  }
  return facts;
}

function definitionRecipeRequirements(recipe: ProcessRecipeV2) {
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

function planRecipeSession(input: FactoryStartPlanInput): FactoryStartPlanResult {
  if (input.line.kind !== 'recipe') return { status: 'rejected', reason: 'factory:line-kind' };
  const recipe = input.line.recipe;
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return { status: 'rejected', reason: 'enterprise is missing' };
  if (!input.line.active) return { status: 'rejected', reason: 'factory:line-inactive' };
  if (!(input.shiftMs > 0)) return { status: 'rejected', reason: 'factory:shift-invalid' };
  const source = factoryRecipeSourceOf(recipe);
  const worker = input.projection.agents[input.workerId];
  const stationId = input.line.sitePlaceId || enterprise.placeId || worker?.locationId || '';
  if (!stationId) return { status: 'rejected', reason: 'factory:site-place-missing' };
  const effectiveWorkMs = Math.max(
    1,
    Math.round(source.workMs / Math.max(0.01, input.proficiencyOutput)),
  );
  const maxByTime = Math.floor(input.shiftMs / effectiveWorkMs);
  if (maxByTime < 1) {
    const baseMinutes = Math.ceil(source.workMs / 60_000);
    const needMinutes = Math.ceil(effectiveWorkMs / 60_000);
    const shiftMinutes = Math.floor(input.shiftMs / 60_000);
    const profPct = Math.round(Math.max(0.01, input.proficiencyOutput) * 100);
    return {
      status: 'empty',
      reason: `factory-shift-too-short:need=${needMinutes}m,shift=${shiftMinutes}m,base=${baseMinutes}m,prof=${profPct}%`,
    };
  }
  const requirements = definitionRecipeRequirements(recipe);
  const allocate = (batches: number) =>
    allocateRequirementsFromInventory({
      demands: requirements.map((entry) => ({
        demandId: entry.demandId,
        requirement: entry.requirement,
        multiplier: batches,
      })),
      inventory: enterprise.inventory,
      terms: input.space.terms,
    });
  let low = 0;
  let high = maxByTime;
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
    if (!one.ok)
      return { status: 'empty', reason: `factory-inputs-missing:${one.missing[0] ?? 'input'}` };
    return { status: 'empty', reason: 'factory-inputs-missing' };
  }
  const batches = low;
  const toolFacts = toolFactsFor({
    projection: input.projection,
    enterpriseId: input.enterpriseId,
    enterpriseInventory: enterprise.inventory,
    space: input.space.terms,
    includeCommodities: source.tools.map((tool) => tool.commodity),
  });
  const toolWear: {
    readonly batchId: string;
    readonly wear: number;
    readonly remainingDurability: number;
  }[] = [];
  for (const requirement of source.tools) {
    const fact = toolFacts.find(
      (candidate) =>
        candidate.definitionId === requirement.commodity &&
        candidate.durability >= requirement.wearPerSession,
    );
    if (fact === undefined) {
      const present = (enterprise.inventory[requirement.commodity] ?? 0) > 0;
      return {
        status: 'rejected',
        reason: present
          ? `process-tool-exhausted:${requirement.commodity}`
          : `process-tool-missing:${requirement.commodity}`,
      };
    }
    toolWear.push({
      batchId: fact.batchId,
      wear: round(requirement.wearPerSession),
      remainingDurability: round(fact.durability - requirement.wearPerSession),
    });
  }
  const consumed = Object.fromEntries(
    Object.entries(allocation.goods).sort(([left], [right]) => left.localeCompare(right, 'en')),
  );
  const produced = scaleTable(source.outputs, batches);
  const byproducts = scaleTable(source.byproducts, batches);
  const workMs = Math.max(1, effectiveWorkMs * batches);
  const startedAt = input.at;
  const endsAt = startedAt + input.shiftMs;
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
    toolBatchIds: toolWear.map((wear) => wear.batchId),
    entries,
  });
  if (!reservation.ok) return { status: 'rejected', reason: reservation.reason };
  const evaluation: FactoryRecipeEvaluation = {
    kind: 'recipe',
    batches,
    consumed,
    produced,
    byproducts,
    workMs,
    durationMs: input.shiftMs,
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
    status: 'active',
  };
  return { status: 'planned', session };
}

function allocateDefinitionInputs(
  method: MethodSpec,
  available: readonly {
    readonly profile: {
      readonly batchId: string;
      readonly definitionId: string;
      readonly ownerId: string;
      readonly quantity: number;
      readonly coordinates: Readonly<Record<string, number>>;
      readonly provenanceDepth: number;
    };
  }[],
  batchesToMake: number,
): { readonly entries: readonly MethodEvaluationBatch[] } | { readonly missingSlot: string } {
  const remaining = new Map<string, number>();
  for (const entry of available)
    remaining.set(
      entry.profile.batchId,
      (remaining.get(entry.profile.batchId) ?? 0) + entry.profile.quantity,
    );
  const entries: MethodEvaluationBatch[] = [];
  for (const slot of method.inputs) {
    let left = slot.requirement.quantity * batchesToMake;
    const chosen: { batchId: string; quantity: number }[] = [];
    for (const entry of available) {
      if (left <= 1e-9) break;
      if (!matchesRequirement(slot.requirement, entry.profile)) continue;
      const availableQuantity = remaining.get(entry.profile.batchId) ?? 0;
      if (availableQuantity <= 1e-9) continue;
      const take = Math.min(availableQuantity, left);
      if (!(take > 1e-9)) continue;
      remaining.set(entry.profile.batchId, availableQuantity - take);
      chosen.push({ batchId: entry.profile.batchId, quantity: round(take) });
      left -= take;
    }
    if (left > 1e-9) return { missingSlot: slot.slotId };
    for (const take of chosen) {
      const profile = available.find((entry) => entry.profile.batchId === take.batchId)!.profile;
      entries.push({ slotId: slot.slotId, batch: profile, quantity: take.quantity });
    }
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
  if (line.kind !== 'definition') return { status: 'rejected', reason: 'factory:line-kind' };
  const enterprise = input.projection.enterprises[input.enterpriseId];
  if (enterprise === undefined) return { status: 'rejected', reason: 'enterprise is missing' };
  if (!line.active) return { status: 'rejected', reason: 'factory:line-inactive' };
  if (!(input.shiftMs > 0)) return { status: 'rejected', reason: 'factory:shift-invalid' };
  const method = line.method;
  if (method.capacityRequirement.semantics !== 'time-slot')
    return {
      status: 'rejected',
      reason: `factory-capacity-unsupported:${method.capacityRequirement.semantics}`,
    };
  if (method.family === 'grow' || method.family === 'extract')
    return { status: 'rejected', reason: `factory-method-unsupported:${method.family}` };
  const source = factoryDefinitionSourceOf({
    definitionId: line.definitionId,
    method,
    parameters: line.parameters,
    displayName: line.displayName,
    dimensions: input.space.terms.dimensions,
  });
  const available: {
    readonly profile: {
      readonly batchId: string;
      readonly definitionId: string;
      readonly ownerId: string;
      readonly quantity: number;
      readonly coordinates: Readonly<Record<string, number>>;
      readonly provenanceDepth: number;
    };
  }[] = [];
  const industry = industryStateOf(input.projection);
  for (const [definitionId, quantity] of Object.entries(enterprise.inventory).sort(
    ([left], [right]) => left.localeCompare(right, 'en'),
  )) {
    if (!(quantity > 0) || definitionId.startsWith('pd:')) continue;
    const point = input.space.terms.points.find((entry) => entry.definitionId === definitionId);
    if (point === undefined) continue;
    available.push({
      profile: {
        batchId: `inv:${input.enterpriseId}:${definitionId}`,
        definitionId,
        ownerId: input.enterpriseId,
        quantity,
        coordinates: point.coordinates,
        provenanceDepth: 1,
      },
    });
  }
  for (const batch of Object.values(industry.batches).sort((left, right) =>
    left.batchId.localeCompare(right.batchId, 'en'),
  )) {
    if (
      batch.ownerKind !== 'enterprise' ||
      batch.ownerId !== input.enterpriseId ||
      !(batch.quantity > 0)
    )
      continue;
    available.push({
      profile: {
        batchId: batch.batchId,
        definitionId: batch.definitionId,
        ownerId: batch.ownerId,
        quantity: batch.quantity,
        coordinates: batch.coordinates,
        provenanceDepth: batch.provenanceDepth,
      },
    });
  }
  const toolFacts: FactoryToolFact[] = [
    ...toolFactsFor({
      projection: input.projection,
      enterpriseId: input.enterpriseId,
      enterpriseInventory: enterprise.inventory,
      space: input.space.terms,
    }),
  ];
  for (const batch of Object.values(industry.batches).sort((left, right) =>
    left.batchId.localeCompare(right.batchId, 'en'),
  )) {
    if (
      batch.ownerKind !== 'enterprise' ||
      batch.ownerId !== input.enterpriseId ||
      !(batch.quantity > 0)
    )
      continue;
    if (toolFacts.some((tool) => tool.batchId === batch.batchId)) continue;
    const capabilities = Object.fromEntries(
      Object.entries(batch.coordinates).filter(
        ([dimensionId, value]) => dimensionId.startsWith('cap.') && value > 0,
      ),
    );
    if (Object.keys(capabilities).length === 0) continue;
    const durability =
      industry.toolDurability[batch.batchId] ?? batch.coordinates['durability'] ?? 1;
    toolFacts.push({
      batchId: batch.batchId,
      definitionId: batch.definitionId,
      capabilities,
      durability,
    });
  }
  const evaluateFor = (
    batches: number,
  ):
    | {
        readonly ok: true;
        readonly inputBatches: readonly MethodEvaluationBatch[];
        readonly evaluation: MethodEvaluationSuccess;
      }
    | { readonly ok: false; readonly reason: string } => {
    const allocated = allocateDefinitionInputs(method, available, batches);
    if ('missingSlot' in allocated)
      return { ok: false, reason: `factory-inputs-missing:${allocated.missingSlot}` };
    const evaluation = evaluateDefinition({
      method,
      space: input.space.terms,
      parameters: line.parameters,
      inputBatches: allocated.entries,
      tools: toolFacts,
      workerProficiency: input.workerProficiency,
      batchesToMake: batches,
    });
    if (!evaluation.ok) return { ok: false, reason: evaluation.reason };
    if ((evaluation.outcome ?? 'success') === 'failed')
      return { ok: false, reason: 'factory-method-failed' };
    if (evaluation.durationMs > input.shiftMs)
      return { ok: false, reason: 'factory-shift-too-short' };
    if (!(evaluation.output.quantity > 0)) return { ok: false, reason: 'factory-no-output' };
    return { ok: true, inputBatches: allocated.entries, evaluation };
  };
  const first = evaluateFor(1);
  if (!first.ok) {
    if (first.reason.startsWith('factory-inputs-missing'))
      return { status: 'empty', reason: first.reason };
    if (first.reason === 'factory-shift-too-short')
      return { status: 'empty', reason: first.reason };
    if (first.reason.startsWith('tool-') || first.reason.startsWith('energy-'))
      return { status: 'rejected', reason: `factory:${first.reason}` };
    return { status: 'rejected', reason: `factory:${first.reason}` };
  }
  const maxByTime = Math.min(
    1_000,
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
  if (!stationId) return { status: 'rejected', reason: 'factory:site-place-missing' };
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
    toolBatchIds: evaluationWithId.toolWear.map((wear) => wear.batchId),
    entries: calendarEntries(input.projection),
  });
  if (!reservation.ok) return { status: 'rejected', reason: reservation.reason };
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

/**
 * S6: a line whose equipment or site is rented under a `service-orders-v1` use right may start
 * only while that right is active and covers the booked interval. Own assets need no grant; once a
 * grant for the line's equipment or site exists, an expired or not-yet-live grant refuses the start
 * (`factory:use-right-expired`) rather than silently treating the asset as owned.
 */
export function factoryUseRightRefusal(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly ownerAgentId: string;
  readonly workerId: string;
  readonly sitePlaceId: string;
  readonly at: number;
  readonly through: number;
}): string | undefined {
  const parties = new Set([input.enterpriseId, input.ownerAgentId, input.workerId]);
  const grants = Object.values(serviceStateOf(input.projection).useRights).filter(
    (grant) => parties.has(grant.customerId) && !parties.has(grant.providerId),
  );
  if (grants.length === 0) return undefined;
  const live = (grant: ServiceUseRightGrant) =>
    grant.status === 'active' &&
    useRightCoversInstant(grant, input.at) &&
    useRightCoversInstant(grant, input.through);
  const spaceGrants = grants.filter(
    (grant) =>
      ['space', 'building', 'property', 'parcel'].includes(grant.asset.kind) &&
      (grant.asset.id === input.sitePlaceId || grant.locationId === input.sitePlaceId),
  );
  if (spaceGrants.length > 0 && !spaceGrants.some(live)) return 'factory:use-right-expired';
  const equipmentGrants = grants.filter((grant) => grant.asset.kind === 'equipment');
  if (equipmentGrants.length > 0 && !equipmentGrants.some(live)) return 'factory:use-right-expired';
  return undefined;
}

/** Plan one batch session for a worker's shift on a resolved line. */
export function planFactoryStart(input: FactoryStartPlanInput): FactoryStartPlanResult {
  const enterprise = input.projection.enterprises[input.enterpriseId];
  const sitePlaceId = input.line.sitePlaceId || enterprise?.placeId || '';
  if (enterprise !== undefined && sitePlaceId !== '') {
    const refusal = factoryUseRightRefusal({
      projection: input.projection,
      enterpriseId: enterprise.enterpriseId,
      ownerAgentId: enterprise.ownerAgentId,
      workerId: input.workerId,
      sitePlaceId,
      at: input.at,
      through: input.at,
    });
    if (refusal !== undefined) return { status: 'rejected', reason: refusal };
  }
  const result =
    input.line.kind === 'recipe' ? planRecipeSession(input) : planDefinitionSession(input);
  if (result.status === 'planned' && enterprise !== undefined && result.session.stationId !== '') {
    const refusal = factoryUseRightRefusal({
      projection: input.projection,
      enterpriseId: enterprise.enterpriseId,
      ownerAgentId: enterprise.ownerAgentId,
      workerId: input.workerId,
      sitePlaceId: result.session.stationId,
      at: input.at,
      through: result.session.endsAt,
    });
    if (refusal !== undefined) return { status: 'rejected', reason: refusal };
  }
  return result;
}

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
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      },
    }),
  ];
}

/** Inventory after adding a definition batch output and byproducts (used by the applier). */
export function factoryOutputInventory(input: {
  readonly enterpriseInventory: Inventory;
  readonly evaluation: FactoryEvaluation;
  readonly source: FactoryBatchSource;
  readonly completedAt: number;
  readonly sessionId: string;
}): {
  readonly inventory: Inventory;
  readonly outputBatchIds: string[];
  readonly byproductBatchIds: string[];
} {
  if (input.evaluation.kind === 'recipe') {
    return {
      inventory: inventoryAdd(
        inventoryAdd(input.enterpriseInventory, input.evaluation.produced),
        input.evaluation.byproducts,
      ),
      outputBatchIds: [],
      byproductBatchIds: [],
    };
  }
  const evaluation = input.evaluation.evaluation;
  const inventory =
    (evaluation.outcome ?? 'success') !== 'failed' && evaluation.output.quantity > 0
      ? addInventory(
          input.enterpriseInventory,
          input.source.kind === 'definition' ? input.source.definitionId : 'unknown-definition',
          evaluation.output.quantity,
        )
      : input.enterpriseInventory;
  const outputBatchIds =
    (evaluation.outcome ?? 'success') !== 'failed' && evaluation.output.quantity > 0
      ? [`${input.sessionId}:output`]
      : [];
  const byproductBatchIds = evaluation.byproducts
    .filter((entry) => entry.quantity > 0)
    .map((entry) => `${input.sessionId}:byproduct:${entry.byproductId}`);
  return { inventory, outputBatchIds, byproductBatchIds };
}

// Re-export helpers used by the projection applier/tests without duplicating them.
