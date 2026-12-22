/**
 * World handlers for industry S2: real transformation trials and product definition registration.
 *
 * The handler orchestrates the pure evaluator and registry over committed state. It returns world
 * events of one ordinary commit; a hard precondition failure is rejected (nothing moves), while a
 * physical trial failure still commits its fact and consumes its real inputs and work time.
 * Registration is audited by conservation/boundedness/depth/lineage, never by an external price
 * threshold.
 */
import {
  createEventEnvelope,
  createSeededRandom,
  reasonOfError,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  auditProductDefinition,
  createProductDefinition,
  decideProductRegistration,
  evaluateTransformation,
  productDefinitionIdFor,
  type MethodEvaluationBatch,
  type MethodEvaluationEnvironment,
  type MethodEvaluationTool,
  type MethodSpec,
  type ProductDefinition,
  type UseDimension,
  type UseSpaceTerms,
} from '@aivilization/industry';
import type { INDUSTRY_EVENT_TYPES } from '../industryEvents';
import {
  PRODUCT_DEFINITION_EVENT_VERSION,
  TRANSFORMATION_TRIAL_VERSION,
  type IndustryEventPayloadByType,
  type ProductDefinitionLabelChangedPayload,
  type ProductDefinitionRegisteredPayload,
  type ProductDefinitionRegistrationRefusedPayload,
  type TransformationTrialCommittedPayload,
} from '../industryEvents';
import { industryStateOf } from '../industryProjection';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';

export type IndustryCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly actorId?: string;
  readonly issuedAt: number;
  readonly payload: TPayload;
};

export type IndustryHandlerResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[]; readonly data?: unknown }
  | { readonly status: 'rejected'; readonly reason: RefusalReason };

const rejected = (reason: RefusalReason): IndustryHandlerResult => ({ status: 'rejected', reason });

function industryEvent<TType extends (typeof INDUSTRY_EVENT_TYPES)[number]>(
  command: IndustryCommand<unknown>,
  offset: number,
  nextSequence: number,
  type: TType,
  payload: IndustryEventPayloadByType[TType],
): Extract<WorldEvent, { readonly type: TType }> {
  // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: type and payload are tied by IndustryEventPayloadByType.
  return createEventEnvelope({
    id: `${command.id}:event:${offset}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    payload,
    occurredAt: command.issuedAt,
    sequence: nextSequence + offset,
  }) as unknown as Extract<WorldEvent, { readonly type: TType }>;
}

/** The deterministic hidden parameter of one trial, from the town seed and the trial fact id. */
export function industryTrialHiddenParameter(seed: string, trialId: string): number {
  const random = createSeededRandom(`${seed}:${trialId}:hidden-parameter`);
  return random.nextFloat() * 2 - 1;
}

function ownerInventory(
  projection: WorldProjection,
  ownerId: string,
  ownerKind: 'agent' | 'enterprise',
) {
  return ownerKind === 'agent'
    ? projection.agents[ownerId]?.inventory
    : projection.enterprises[ownerId]?.inventory;
}

function ownerExists(
  projection: WorldProjection,
  actorId: string,
  ownerId: string,
  ownerKind: 'agent' | 'enterprise',
): string | undefined {
  if (ownerKind === 'agent') {
    if (ownerId !== actorId) return 'industry:owner-not-actor';
    return projection.agents[ownerId] === undefined ? 'industry:unknown-actor' : undefined;
  }
  const enterprise = projection.enterprises[ownerId];
  if (enterprise === undefined) return 'industry:unknown-enterprise';
  if (enterprise.status !== 'active') return 'industry:enterprise-inactive';
  if (enterprise.ownerAgentId !== actorId) return 'industry:not-enterprise-owner';
  return undefined;
}

export type TransformationTrialHandlerInput = {
  readonly command: IndustryCommand<{
    readonly ownerId: string;
    readonly ownerKind: 'agent' | 'enterprise';
    readonly displayName: string;
    readonly description?: string;
    readonly method: MethodSpec;
    readonly parameters: Readonly<Record<string, number>>;
    readonly inputBatches: readonly MethodEvaluationBatch[];
    readonly tools: readonly MethodEvaluationTool[];
    readonly batchesToMake: number;
    readonly workerProficiency: number;
    readonly environment?: Omit<MethodEvaluationEnvironment, 'hiddenParameter'>;
    readonly dimensions: readonly UseDimension[];
  }>;
  readonly projection: WorldProjection;
  readonly space: UseSpaceTerms;
  readonly policy: { readonly maxDepth: number };
  readonly seed: string;
  readonly nextSequence: number;
};

export function handleTransformationTrial(
  input: TransformationTrialHandlerInput,
): IndustryHandlerResult {
  const payload = input.command.payload;
  const actorId = input.command.actorId;
  if (actorId === undefined) return rejected('industry:no-actor');
  if (!input.projection.agents[actorId]) return rejected('industry:unknown-actor');
  const active = input.projection.activityTimeByAgent[actorId];
  if (active !== undefined && active.availableAt > input.command.issuedAt)
    return rejected('industry:actor-busy');
  const ownerError = ownerExists(input.projection, actorId, payload.ownerId, payload.ownerKind);
  if (ownerError !== undefined) return rejected(ownerError);
  const inventory = ownerInventory(input.projection, payload.ownerId, payload.ownerKind);
  if (inventory === undefined) return rejected('industry:owner-inventory-missing');
  for (const consumed of payload.inputBatches) {
    if ((inventory[consumed.batch.definitionId] ?? 0) + 1e-9 < consumed.quantity) {
      const batch = industryStateOf(input.projection).batches[consumed.batch.batchId];
      if (batch === undefined || batch.quantity + 1e-9 < consumed.quantity)
        return rejected(`industry:missing-input:${consumed.batch.definitionId}`);
    }
  }
  const maxInputDepth = payload.inputBatches.reduce(
    (max, entry) => Math.max(max, entry.batch.provenanceDepth),
    0,
  );
  if (maxInputDepth < 1) return rejected('industry:no-inputs');
  if (maxInputDepth > input.policy.maxDepth)
    return rejected(`industry:depth-exceeded:${maxInputDepth}`);
  const depth = maxInputDepth + 1;
  if (depth > input.policy.maxDepth) return rejected(`industry:depth-exceeded:${depth}`);
  const parentDefinitionIds = [
    ...new Set(payload.inputBatches.map((entry) => entry.batch.definitionId)),
  ].sort();
  const lineage = { parentDefinitionIds };
  const definitionId = productDefinitionIdFor({
    version: 'product-definition-v1',
    method: payload.method,
    family: payload.method.family,
    parameters: payload.parameters,
    depth,
    lineage,
  });
  if (!Number.isFinite(payload.batchesToMake) || payload.batchesToMake <= 0)
    return rejected('industry:batches');
  const hiddenParameter = industryTrialHiddenParameter(input.seed, input.command.id);
  const environment: MethodEvaluationEnvironment = {
    ...(payload.environment ?? {}),
    hiddenParameter,
  };
  const evaluation = evaluateTransformation({
    spec: payload.method,
    space: { ...input.space, points: [] },
    batches: payload.inputBatches,
    parameters: payload.parameters,
    workerProficiency: payload.workerProficiency,
    tools: payload.tools,
    batchesToMake: payload.batchesToMake,
    environment,
  });
  if (!evaluation.ok) return rejected(evaluation.reason);
  const outputWithDefinitionId = {
    ...evaluation.output,
    definitionId,
  };
  const rankedEvaluation = { ...evaluation, output: outputWithDefinitionId };
  const dimensions = input.space.dimensions;
  const trialPayload: TransformationTrialCommittedPayload = {
    version: TRANSFORMATION_TRIAL_VERSION,
    trialId: input.command.id,
    actorId,
    ownerId: payload.ownerId,
    ownerKind: payload.ownerKind,
    method: payload.method,
    methodId: payload.method.methodId,
    family: payload.method.family,
    parameters: payload.parameters,
    definitionId,
    displayName: payload.displayName,
    ...(payload.description === undefined ? {} : { description: payload.description }),
    depth,
    lineage,
    workerProficiency: payload.workerProficiency,
    batchesToMake: payload.batchesToMake,
    inputBatches: payload.inputBatches.map((entry) => ({
      slotId: entry.slotId,
      batch: structuredClone(entry.batch),
      quantity: entry.quantity,
    })),
    tools: payload.tools.map((tool) => ({
      batchId: tool.batchId,
      capabilities: { ...tool.capabilities },
      durability: tool.durability,
    })),
    environment,
    dimensions,
    evaluation: rankedEvaluation,
    at: input.command.issuedAt,
  };
  const events: WorldEvent[] = [
    industryEvent(
      input.command,
      0,
      input.nextSequence,
      'TransformationTrialCommitted',
      trialPayload,
    ),
  ];
  const durationMs = Math.max(1, Math.round(evaluation.durationMs));
  // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: the existing AgentActivityTimeCommitted payload shape.
  const activity = createEventEnvelope({
    id: `${input.command.id}:event:1`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'AgentActivityTimeCommitted',
    payload: {
      agentId: actorId,
      activity: 'production',
      commandType: 'AgentProduce',
      policyVersion: 'exclusive-agent-activity-time-v2',
      settlementTiming: 'effects-at-commit',
      startedAt: input.command.issuedAt,
      durationSeconds: durationMs / 1000,
      availableAt: input.command.issuedAt + durationMs,
    },
    occurredAt: input.command.issuedAt,
    sequence: input.nextSequence + 1,
  }) as unknown as WorldEvent;
  events.push(activity);
  return {
    status: 'accepted',
    events,
    data: {
      trialId: input.command.id,
      definitionId,
      outcome: evaluation.outcome ?? 'success',
      quantity: evaluation.output.quantity,
      workMs: evaluation.workMs,
      durationMs: evaluation.durationMs,
      byproducts: evaluation.byproducts.map((entry) => entry.byproductId),
      ...(evaluation.failureReason === undefined
        ? {}
        : { failureReason: evaluation.failureReason }),
    },
  };
}

export type ProductRegistrationHandlerInput = {
  readonly command: IndustryCommand<{
    readonly trialId: string;
    readonly displayName?: string;
    readonly description?: string;
  }>;
  readonly projection: WorldProjection;
  readonly space: UseSpaceTerms;
  readonly policy: { readonly maxDepth: number };
  readonly nextSequence: number;
};

export function handleProductDefinitionRegistration(
  input: ProductRegistrationHandlerInput,
): IndustryHandlerResult {
  const actorId = input.command.actorId;
  if (actorId === undefined) return rejected('industry:no-actor');
  if (!input.projection.agents[actorId]) return rejected('industry:unknown-actor');
  const payload = input.command.payload;
  const state = industryStateOf(input.projection);
  const trial = state.trials[payload.trialId];
  if (trial === undefined) return rejected(`product:unknown-trial:${String(payload.trialId)}`);
  if (trial.actorId !== actorId) return rejected('product:not-trial-owner');
  if (trial.registeredDefinitionId !== undefined) return rejected('product:already-registered');
  if (trial.evaluation.outcome === 'failed') return rejected('product:trial-failed');
  if (trial.evaluation.output.quantity <= 0) return rejected('product:trial-no-output');
  const displayName =
    typeof payload.displayName === 'string' && payload.displayName.trim() !== ''
      ? payload.displayName
      : trial.displayName;
  const description =
    payload.description === undefined ? (trial.description ?? '') : payload.description;
  let definition: ProductDefinition;
  try {
    definition = createProductDefinition({
      draft: {
        displayName,
        description,
        method: trial.method,
        family: trial.family,
        parameters: trial.parameters,
        depth: trial.depth,
        lineage: trial.lineage,
      },
      authorId: actorId,
      createdAt: input.command.issuedAt,
      sourceTrialFactId: trial.trialId,
      policyVersion: 'transformation-laws-v1',
    });
  } catch (error) {
    return rejected(reasonOfError(error));
  }
  if (definition.definitionId !== trial.definitionId)
    return rejected('product:trial-definition-mismatch');
  const parentDefinitions: Record<string, ProductDefinition> = Object.fromEntries(
    Object.entries(state.products.definitions).map(([id, record]) => [
      id,
      {
        ...record.definition,
        displayName: record.displayName,
        description: record.description,
      },
    ]),
  );
  const audit = auditProductDefinition(definition, input.space, {
    maxDepth: input.policy.maxDepth,
    parents: parentDefinitions,
  });
  const decision = decideProductRegistration(state.products, {
    definition,
    registrantId: actorId,
    registeredAt: input.command.issuedAt,
    audit: audit.ok
      ? { ok: true }
      : {
          ok: false,
          reason: audit.findings.map((finding) => `${finding.code}:${finding.detail}`).join(','),
        },
  });
  if (decision.status === 'refused') return rejected(decision.reason);
  if (decision.status === 'duplicate' || decision.status === 'audit-refused') {
    const refusal: ProductDefinitionRegistrationRefusedPayload = {
      version: PRODUCT_DEFINITION_EVENT_VERSION,
      definitionId: definition.definitionId,
      registrantId: actorId,
      reason:
        decision.status === 'duplicate' ? 'product:duplicate' : `product:audit:${decision.reason}`,
      at: input.command.issuedAt,
    };
    return {
      status: 'accepted',
      events: [
        industryEvent(
          input.command,
          0,
          input.nextSequence,
          'ProductDefinitionRegistrationRefused',
          refusal,
        ),
      ],
      data: { status: 'refused', reason: refusal.reason, definitionId: definition.definitionId },
    };
  }
  const registeredPayload: ProductDefinitionRegisteredPayload = {
    version: PRODUCT_DEFINITION_EVENT_VERSION,
    record: decision.record,
    at: input.command.issuedAt,
  };
  return {
    status: 'accepted',
    events: [
      industryEvent(
        input.command,
        0,
        input.nextSequence,
        'ProductDefinitionRegistered',
        registeredPayload,
      ),
    ],
    data: {
      status: 'registered',
      definitionId: decision.record.definitionId,
      displayName: decision.record.displayName,
    },
  };
}

export type ProductLabelHandlerInput = {
  readonly command: IndustryCommand<{
    readonly definitionId: string;
    readonly displayName: string;
    readonly description?: string;
  }>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
};

export function handleProductDefinitionLabelChange(
  input: ProductLabelHandlerInput,
): IndustryHandlerResult {
  const actorId = input.command.actorId;
  if (actorId === undefined) return rejected('industry:no-actor');
  if (!input.projection.agents[actorId]) return rejected('industry:unknown-actor');
  const payload = input.command.payload;
  const record = industryStateOf(input.projection).products.definitions[payload.definitionId];
  if (record === undefined) return rejected('product:unknown-definition');
  if (record.registrantId !== actorId) return rejected('product:not-registrant');
  if (typeof payload.displayName !== 'string' || payload.displayName.trim() === '')
    return rejected('product:display-name');
  const labelPayload: ProductDefinitionLabelChangedPayload = {
    version: PRODUCT_DEFINITION_EVENT_VERSION,
    definitionId: payload.definitionId,
    displayName: payload.displayName,
    ...(payload.description === undefined ? {} : { description: payload.description }),
    by: actorId,
    at: input.command.issuedAt,
  };
  return {
    status: 'accepted',
    events: [
      industryEvent(
        input.command,
        0,
        input.nextSequence,
        'ProductDefinitionLabelChanged',
        labelPayload,
      ),
    ],
    data: {
      definitionId: payload.definitionId,
      displayName: payload.displayName,
    },
  };
}
