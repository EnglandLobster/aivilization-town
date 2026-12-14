/**
 * `factory-lines-v1` data shapes and validators (Industry S3).
 *
 * A firm's production lines adopt either a registered product definition or a calibrated seed
 * recipe. A line session is a batch of one or more whole method applications that occupies its
 * worker, a site slot and its tool/equipment batches for the whole interval; inputs are taken from
 * the enterprise stock/batch ledger at start and outputs enter it on completion. The pure planner
 * lives beside this file in `industryFactory.ts`; the projection applier in
 * `industryFactoryApplier.ts`.
 */
import type { Inventory } from '@aivilization/economy';
import type {
  BatchProfile,
  MethodEvaluationBatch,
  MethodEvaluationSuccess,
  MethodEvaluationTool,
  MethodFamily,
  MethodSpec,
  UseDimension,
  UseSpaceConfig,
} from '@aivilization/industry';
import type { ProcessRecipeV2 } from '@aivilization/materials';
import type { PremisesCapacityTermsV2 } from '@aivilization/premises';
import type { EnterpriseProductionLine } from '@aivilization/enterprise';
import type { WorldProjection } from './projection';

export const INDUSTRY_FACTORY_POLICY_VERSION = 'factory-lines-v1' as const;
export const FACTORY_BATCH_VERSION = 'factory-batch-v1' as const;

/** Town/definition policy for the unified gen2 factory engine. */
export type IndustryFactoryPolicy = {
  readonly version: typeof INDUSTRY_FACTORY_POLICY_VERSION;
  readonly methods: readonly MethodSpec[];
  readonly maxDepth: number;
  readonly capacity: PremisesCapacityTermsV2;
};

export type FactoryRecipeSource = {
  readonly kind: 'recipe';
  readonly recipeId: string;
  readonly inputs: Readonly<Record<string, number>>;
  readonly inputRequirements?: ProcessRecipeV2['inputRequirements'];
  readonly outputs: Readonly<Record<string, number>>;
  readonly byproducts: Readonly<Record<string, number>>;
  readonly workMs: number;
  readonly siteCapacity: {
    readonly semantics: 'time-slot';
    readonly slots: number;
    readonly msPerSlot: number;
  };
  readonly tools: readonly { readonly commodity: string; readonly wearPerSession: number }[];
  readonly shelfLifeMs?: number;
  readonly industryTag: string;
};

export type FactoryDefinitionSource = {
  readonly kind: 'definition';
  readonly definitionId: string;
  readonly method: MethodSpec;
  readonly methodId: string;
  readonly family: MethodFamily;
  readonly parameters: Readonly<Record<string, number>>;
  readonly displayName: string;
  readonly dimensions: readonly UseDimension[];
};

export type FactoryBatchSource = FactoryRecipeSource | FactoryDefinitionSource;

export type FactoryToolFact = {
  readonly batchId: string;
  readonly definitionId: string;
  readonly capabilities: Readonly<Record<string, number>>;
  readonly durability: number;
};

export type FactoryToolWear = {
  readonly batchId: string;
  readonly wear: number;
  readonly remainingDurability: number;
};

export type FactoryRecipeEvaluation = {
  readonly kind: 'recipe';
  readonly batches: number;
  readonly consumed: Inventory;
  readonly produced: Inventory;
  readonly byproducts: Inventory;
  readonly workMs: number;
  readonly durationMs: number;
  readonly toolWear: readonly FactoryToolWear[];
};

export type FactoryDefinitionEvaluation = {
  readonly kind: 'definition';
  readonly batches: number;
  readonly evaluation: MethodEvaluationSuccess;
};

export type FactoryEvaluation = FactoryRecipeEvaluation | FactoryDefinitionEvaluation;

export type FactorySessionRecord = {
  readonly sessionId: string;
  readonly enterpriseId: string;
  /** The resident labour session this batch was started by (for interruption). */
  readonly laborSessionId?: string;
  readonly lineId: string;
  readonly workerId: string;
  readonly stationId: string;
  readonly siteSlot: number;
  readonly slots: number;
  readonly facilityKind: string;
  readonly facilitySlots: number;
  readonly startedAt: number;
  readonly endsAt: number;
  readonly workMs: number;
  readonly source: FactoryBatchSource;
  readonly inputBatches: readonly MethodEvaluationBatch[];
  readonly tools: readonly FactoryToolFact[];
  readonly workerProficiency: number;
  readonly evaluation: FactoryEvaluation;
  readonly status: 'active' | 'completed' | 'interrupted';
  readonly completedAt?: number;
  readonly reason?: string;
  readonly outputBatchIds?: readonly string[];
  readonly byproductBatchIds?: readonly string[];
};

export type FactoryProjectionState = {
  readonly sessions: Readonly<Record<string, FactorySessionRecord>>;
};

export const emptyFactoryState = (): FactoryProjectionState => ({ sessions: {} });

export function activeFactorySessions(
  state: FactoryProjectionState | undefined,
): readonly FactorySessionRecord[] {
  return Object.values(state?.sessions ?? {}).filter((session) => session.status === 'active');
}

export const factoryIntervalOverlaps = (
  a: { readonly from: number; readonly to: number },
  b: { readonly from: number; readonly to: number },
): boolean => a.from < b.to && b.from < a.to;

export const factoryLanesOverlap = (
  aSlot: number,
  aSlots: number,
  bSlot: number,
  bSlots: number,
): boolean => aSlot < bSlot + bSlots && bSlot < aSlot + aSlots;

export const factoryRecipeSourceOf = (recipe: ProcessRecipeV2): FactoryRecipeSource => ({
  kind: 'recipe',
  recipeId: recipe.id,
  inputs: { ...recipe.inputs },
  ...(recipe.inputRequirements === undefined
    ? {}
    : { inputRequirements: structuredClone(recipe.inputRequirements) }),
  outputs: { ...recipe.outputs },
  byproducts: { ...(recipe.byproducts ?? {}) },
  workMs: recipe.skillRequirements[0]?.workMs ?? 1,
  siteCapacity: {
    semantics: 'time-slot',
    slots: recipe.siteCapacity.slots,
    msPerSlot: recipe.siteCapacity.msPerSlot,
  },
  tools: recipe.tools.map((tool) => ({ ...tool })),
  ...(recipe.shelfLifeMs === undefined ? {} : { shelfLifeMs: recipe.shelfLifeMs }),
  industryTag: recipe.industryTag,
});

export const factoryDefinitionSourceOf = (input: {
  readonly definitionId: string;
  readonly method: MethodSpec;
  readonly parameters: Readonly<Record<string, number>>;
  readonly displayName: string;
  readonly dimensions: readonly UseDimension[];
}): FactoryDefinitionSource => ({
  kind: 'definition',
  definitionId: input.definitionId,
  method: structuredClone(input.method),
  methodId: input.method.methodId,
  family: input.method.family,
  parameters: { ...input.parameters },
  displayName: input.displayName,
  dimensions: structuredClone(input.dimensions),
});

export const lineOfSource = (input: {
  readonly lineId: string;
  readonly sitePlaceId: string;
  readonly facilityKind: string;
  readonly active: boolean;
  readonly createdAt: number;
  readonly createdBy: string;
  readonly source: FactoryBatchSource;
}): EnterpriseProductionLine => ({
  lineId: input.lineId,
  source: input.source.kind === 'recipe' ? 'recipe' : 'definition',
  ...(input.source.kind === 'recipe'
    ? { recipeId: input.source.recipeId }
    : { definitionId: input.source.definitionId }),
  methodId: input.source.kind === 'recipe' ? input.source.recipeId : input.source.methodId,
  ...(input.source.kind === 'definition' ? { parameters: { ...input.source.parameters } } : {}),
  sitePlaceId: input.sitePlaceId,
  facilityKind: input.facilityKind,
  active: input.active,
  createdAt: input.createdAt,
  createdBy: input.createdBy as EnterpriseProductionLine['createdBy'],
});

export type FactoryBatchProfile = BatchProfile;
export type FactoryEvaluationInputTool = MethodEvaluationTool;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const table = (value: unknown): value is Inventory =>
  isRecord(value) &&
  Object.entries(value).every(([good, amount]) => isName(good) && isNonNegative(amount));

/** Throws `invalid-factory-session:<detail>`. */
export function assertFactorySessionRecord(session: FactorySessionRecord): void {
  if (!isRecord(session)) throw new Error('invalid-factory-session:shape');
  for (const [field, value] of [
    ['sessionId', session.sessionId],
    ['enterpriseId', session.enterpriseId],
    ['lineId', session.lineId],
    ['workerId', session.workerId],
    ['stationId', session.stationId],
    ['facilityKind', session.facilityKind],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-factory-session:${field}`);
  if (session.laborSessionId !== undefined && !isName(session.laborSessionId))
    throw new Error('invalid-factory-session:labor-session');
  if (!Number.isSafeInteger(session.siteSlot) || session.siteSlot < 0)
    throw new Error('invalid-factory-session:site-slot');
  if (!Number.isSafeInteger(session.slots) || session.slots < 1)
    throw new Error('invalid-factory-session:slots');
  if (!Number.isSafeInteger(session.facilitySlots) || session.facilitySlots < 1)
    throw new Error('invalid-factory-session:facility-slots');
  if (session.siteSlot + session.slots > session.facilitySlots)
    throw new Error('invalid-factory-session:slot-range');
  if (
    !Number.isSafeInteger(session.startedAt) ||
    session.startedAt < 0 ||
    !Number.isSafeInteger(session.endsAt) ||
    session.endsAt <= session.startedAt ||
    !Number.isSafeInteger(session.workMs) ||
    session.workMs < 1
  )
    throw new Error('invalid-factory-session:time');
  if (!['active', 'completed', 'interrupted'].includes(session.status))
    throw new Error('invalid-factory-session:status');
  if (!isRecord(session.source)) throw new Error('invalid-factory-session:source');
  if (session.source.kind === 'recipe') {
    if (
      !isName(session.source.recipeId) ||
      !table(session.source.inputs) ||
      !table(session.source.outputs) ||
      !table(session.source.byproducts)
    )
      throw new Error('invalid-factory-session:recipe-source');
    if (session.source.siteCapacity?.semantics !== 'time-slot')
      throw new Error('invalid-factory-session:recipe-capacity');
    if (
      !Number.isSafeInteger(session.source.siteCapacity.slots) ||
      session.source.siteCapacity.slots < 1 ||
      !Number.isSafeInteger(session.source.workMs) ||
      session.source.workMs < 1
    )
      throw new Error('invalid-factory-session:recipe-time');
    if (!Array.isArray(session.source.tools))
      throw new Error('invalid-factory-session:recipe-tools');
    for (const tool of session.source.tools)
      if (
        !isRecord(tool) ||
        !isName(tool.commodity) ||
        !isNonNegative(tool.wearPerSession) ||
        tool.wearPerSession <= 0
      )
        throw new Error('invalid-factory-session:recipe-tool');
  } else if (session.source.kind === 'definition') {
    if (
      !isName(session.source.definitionId) ||
      !isName(session.source.methodId) ||
      !isName(session.source.family) ||
      !isName(session.source.displayName)
    )
      throw new Error('invalid-factory-session:definition-source');
    if (
      !isRecord(session.source.method) ||
      !isRecord(session.source.parameters) ||
      !Array.isArray(session.source.dimensions)
    )
      throw new Error('invalid-factory-session:definition-method');
  } else throw new Error('invalid-factory-session:source-kind');
  if (
    typeof session.workerProficiency !== 'number' ||
    !Number.isFinite(session.workerProficiency) ||
    session.workerProficiency < 0 ||
    session.workerProficiency > 1
  )
    throw new Error('invalid-factory-session:proficiency');
  if (!Array.isArray(session.inputBatches)) throw new Error('invalid-factory-session:inputs');
  if (!Array.isArray(session.tools)) throw new Error('invalid-factory-session:tools');
  for (const tool of session.tools)
    if (
      !isRecord(tool) ||
      !isName(tool.batchId) ||
      !isName(tool.definitionId) ||
      !isRecord(tool.capabilities) ||
      !isNonNegative(tool.durability)
    )
      throw new Error('invalid-factory-session:tool');
  if (!isRecord(session.evaluation)) throw new Error('invalid-factory-session:evaluation');
  if (session.evaluation.kind === 'recipe') {
    if (
      !isName(session.evaluation.kind) ||
      !Number.isSafeInteger(session.evaluation.batches) ||
      session.evaluation.batches < 1
    )
      throw new Error('invalid-factory-session:recipe-evaluation');
    if (
      !table(session.evaluation.consumed) ||
      !table(session.evaluation.produced) ||
      !table(session.evaluation.byproducts)
    )
      throw new Error('invalid-factory-session:recipe-flows');
    if (
      !Number.isSafeInteger(session.evaluation.workMs) ||
      session.evaluation.workMs < 1 ||
      !Number.isSafeInteger(session.evaluation.durationMs) ||
      session.evaluation.durationMs < 1
    )
      throw new Error('invalid-factory-session:recipe-evaluation-time');
    if (!Array.isArray(session.evaluation.toolWear))
      throw new Error('invalid-factory-session:recipe-wear');
  } else if (session.evaluation.kind === 'definition') {
    if (!Number.isSafeInteger(session.evaluation.batches) || session.evaluation.batches < 1)
      throw new Error('invalid-factory-session:definition-batches');
    if (!isRecord(session.evaluation.evaluation) || session.evaluation.evaluation.ok !== true)
      throw new Error('invalid-factory-session:definition-evaluation');
  } else throw new Error('invalid-factory-session:evaluation-kind');
  if (
    session.completedAt !== undefined &&
    (!Number.isSafeInteger(session.completedAt) || session.completedAt < session.startedAt)
  )
    throw new Error('invalid-factory-session:completed-at');
}

/** Active factory sessions from a world projection, or empty when the town never ran one. */
export function factoryStateOf(projection: WorldProjection): FactoryProjectionState {
  const state = (
    projection as WorldProjection & {
      readonly industry?: { readonly factory?: FactoryProjectionState };
    }
  ).industry;
  return state?.factory ?? emptyFactoryState();
}

export function factorySessionsOf(projection: WorldProjection): readonly FactorySessionRecord[] {
  return Object.values(factoryStateOf(projection).sessions);
}

/** True when `actorId` controls the enterprise enough to change its lines. */
export function holdsLineAuthority(
  enterprise: { readonly ownerAgentId: string },
  actorId: string,
): boolean {
  return enterprise.ownerAgentId === actorId;
}

export type FactoryEnvironmentTerms = {
  readonly useSpace: UseSpaceConfig;
  readonly factory: IndustryFactoryPolicy;
};
