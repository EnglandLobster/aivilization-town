/**
 * Industry S2 operations: try a menu suggestion, register the result as a product definition,
 * relabel it, or read definitions/trials. All go through the world handlers and emit ordinary
 * world events; money and inventory move only through what those facts state.
 */
import { reasonOfError, type RefusalReason, refusal } from '@aivilization/sim-core';
import {
  type MethodEvaluationBatch,
  type MethodEvaluationEnvironment,
  type MethodEvaluationTool,
  type MethodSpec,
  type TrialSuggestion,
} from '@aivilization/industry';
import { suggestTrials } from '@aivilization/industry';
import {
  handleProductDefinitionLabelChange,
  handleProductDefinitionRegistration,
  handleTransformationTrial,
  industryStateOf,
} from '@aivilization/world';
import { manifestEnabledFeatures } from './featureCommandTool';
import {
  INDUSTRY_FEATURE_OPERATION_KEYS,
  type IndustryFeatureOperation,
} from './industryOperationCatalog';
import {
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import { industryOwnerContexts } from './industry/query';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function isIndustryFeatureOperation(name: string): name is IndustryFeatureOperation {
  return Object.hasOwn(INDUSTRY_FEATURE_OPERATION_KEYS, name);
}

function nextSequence(context: FeatureOperationContext): number {
  return context.state.worldSequence + 1;
}

function parametersOf(
  suggestion: TrialSuggestion,
  supplied: unknown,
): Readonly<Record<string, number>> | undefined {
  if (supplied === undefined) return suggestion.defaultParameters;
  if (!isRecord(supplied)) return undefined;
  const merged: Record<string, number> = { ...suggestion.defaultParameters };
  for (const [id, value] of Object.entries(supplied)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    merged[id] = value;
  }
  return merged;
}

function industryTrial(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.industry;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['suggestionId'])) return refuse('industry:suggestion-id');
  if (!isName(p['displayName'])) return refuse('industry:display-name');
  if (typeof p['displayName'] === 'string' && p['displayName'].length > 60)
    return refuse('industry:display-name-too-long');
  if (p['description'] !== undefined && typeof p['description'] !== 'string')
    return refuse('industry:description');
  const contexts = industryOwnerContexts({
    state: context.state,
    manifest: context.manifest,
    definition: context.definition,
    actorId: context.actorId,
  });
  let matched:
    | {
        readonly context: (typeof contexts)[number];
        readonly suggestion: TrialSuggestion;
      }
    | undefined;
  for (const owner of contexts) {
    const suggestion = suggestTrials(owner.query).find(
      (candidate) => candidate.suggestionId === p['suggestionId'],
    );
    if (suggestion !== undefined) {
      matched = { context: owner, suggestion };
      break;
    }
  }
  if (matched === undefined) return refuse('industry:suggestion-unavailable');
  const method: MethodSpec | undefined = terms.methods.find(
    (candidate) => candidate.methodId === matched.suggestion.methodId,
  );
  if (method === undefined) return refuse('industry:method-missing');
  const parameters = parametersOf(matched.suggestion, p['parameters']);
  if (parameters === undefined) return refuse('industry:parameters');
  const profiles = new Map(
    matched.context.query.inventories.flatMap((inventory) =>
      inventory.batches.map((batch) => [batch.batchId, batch] as const),
    ),
  );
  const inputBatches: MethodEvaluationBatch[] = [];
  for (const input of matched.suggestion.inputs) {
    for (const chosen of input.batches) {
      const profile = profiles.get(chosen.batchId);
      if (profile === undefined) return refuse(`industry:batch-missing:${chosen.batchId}`);
      inputBatches.push({
        slotId: input.slotId,
        batch: profile,
        quantity: chosen.quantity,
      });
    }
  }
  const toolFacts = new Map(
    matched.context.query.tools.map((tool) => [tool.batchId, tool] as const),
  );
  const tools: MethodEvaluationTool[] = [];
  const seenTools = new Set<string>();
  for (const rule of matched.suggestion.tools) {
    for (const candidate of rule.candidates) {
      if (seenTools.has(candidate.batchId)) continue;
      const fact = toolFacts.get(candidate.batchId);
      if (fact === undefined) continue;
      seenTools.add(candidate.batchId);
      tools.push({
        batchId: fact.batchId,
        capabilities: { ...fact.capabilities },
        durability: fact.durability,
      });
    }
  }
  const site = matched.context.query.sites.find(
    (candidate) => candidate.siteId === matched.suggestion.siteId,
  );
  const environment: Omit<MethodEvaluationEnvironment, 'hiddenParameter'> = {
    ...(site?.areaSqm === undefined ? {} : { areaUnits: site.areaSqm }),
    ...(site?.seasons === undefined ? {} : { seasons: [...site.seasons] }),
    ...(site?.naturalStockAvailable === undefined
      ? {}
      : { naturalStockAvailable: site.naturalStockAvailable }),
  };
  const handled = handleTransformationTrial({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: context.state.world.clock.now,
      payload: {
        ownerId: matched.context.ownerId,
        ownerKind: matched.context.ownerKind,
        displayName: p['displayName'],
        ...(typeof p['description'] === 'string' ? { description: p['description'] } : {}),
        method,
        parameters,
        inputBatches,
        tools,
        batchesToMake: 1,
        workerProficiency: matched.context.query.workerProficiency ?? 0.5,
        ...(Object.keys(environment).length === 0 ? {} : { environment }),
        dimensions: matched.context.query.space.dimensions,
      },
    },
    projection: context.state.world,
    space: matched.context.query.space,
    policy: terms.policy,
    seed: context.manifest.seed,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.industry-trial',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: handled.data,
  };
}

function industryRegister(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.industry;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['trialId'])) return refuse('product:trial-id');
  if (p['displayName'] !== undefined && !isName(p['displayName']))
    return refuse('product:display-name');
  if (p['description'] !== undefined && typeof p['description'] !== 'string')
    return refuse('product:description');
  const handled = handleProductDefinitionRegistration({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: context.state.world.clock.now,
      payload: {
        trialId: p['trialId'],
        ...(typeof p['displayName'] === 'string' ? { displayName: p['displayName'] } : {}),
        ...(typeof p['description'] === 'string' ? { description: p['description'] } : {}),
      },
    },
    projection: context.state.world,
    space: terms.useSpace,
    policy: terms.policy,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.product-register',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: handled.data,
  };
}

function industryRename(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.industry === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['definitionId'])) return refuse('product:definition-id');
  if (!isName(p['displayName'])) return refuse('product:display-name');
  if (p['description'] !== undefined && typeof p['description'] !== 'string')
    return refuse('product:description');
  const handled = handleProductDefinitionLabelChange({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: context.state.world.clock.now,
      payload: {
        definitionId: p['definitionId'],
        displayName: p['displayName'],
        ...(typeof p['description'] === 'string' ? { description: p['description'] } : {}),
      },
    },
    projection: context.state.world,
    nextSequence: nextSequence(context),
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.product-rename',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: handled.data,
  };
}

function industryRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const state = industryStateOf(context.state.world);
  const p = context.payload;
  const definitionId = typeof p['definitionId'] === 'string' ? p['definitionId'] : undefined;
  const trialId = typeof p['trialId'] === 'string' ? p['trialId'] : undefined;
  const definitions = Object.values(state.products.definitions)
    .filter((record) => definitionId === undefined || record.definitionId === definitionId)
    .sort((left, right) => left.definitionId.localeCompare(right.definitionId, 'en'))
    .map((record) => ({
      definitionId: record.definitionId,
      displayName: record.displayName,
      description: record.description,
      registrantId: record.registrantId,
      registeredAt: record.registeredAt,
      family: record.definition.family,
      methodId: record.definition.method.methodId,
      depth: record.definition.depth,
      parameters: record.definition.parameters,
      sourceTrialFactId: record.definition.sourceTrialFactId,
      held:
        record.registrantId === context.actorId ||
        state.products.holdings[`${context.actorId}/${record.definitionId}`] !== undefined,
    }));
  const trials = Object.values(state.trials)
    .filter((trial) => trial.actorId === context.actorId)
    .filter((trial) => trialId === undefined || trial.trialId === trialId)
    .sort((left, right) => left.trialId.localeCompare(right.trialId, 'en'))
    .map((trial) => ({
      trialId: trial.trialId,
      methodId: trial.methodId,
      family: trial.family,
      displayName: trial.displayName,
      definitionId: trial.definitionId,
      outcome: trial.evaluation.outcome ?? 'success',
      quantity: trial.evaluation.output.quantity,
      workMs: trial.evaluation.workMs,
      durationMs: trial.evaluation.durationMs,
      outputBatchIds: trial.outputBatchIds,
      byproductBatchIds: trial.byproductBatchIds,
      registeredDefinitionId: trial.registeredDefinitionId,
      at: trial.at,
    }));
  const batches = Object.values(state.batches)
    .filter(
      (batch) =>
        batch.ownerId === context.actorId ||
        (batch.ownerKind === 'enterprise' &&
          context.state.world.enterprises[batch.ownerId]?.ownerAgentId === context.actorId),
    )
    .sort((left, right) => left.batchId.localeCompare(right.batchId, 'en'))
    .map((batch) => ({
      batchId: batch.batchId,
      definitionId: batch.definitionId,
      ownerId: batch.ownerId,
      quantity: batch.quantity,
      coordinates: batch.coordinates,
      provenanceDepth: batch.provenanceDepth,
      displayName: batch.displayName,
      byproductId: batch.byproductId,
      producedAt: batch.producedAt,
    }));
  return read({ definitions, trials, batches });
}

const OPERATIONS: Readonly<
  Record<IndustryFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'industry.trial': industryTrial,
  'industry.register': industryRegister,
  'industry.rename': industryRename,
  'industry.read': industryRead,
};

export function runIndustryFeatureOperation(
  operation: IndustryFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  const enabled = manifestEnabledFeatures(context.manifest);
  if (!enabled.includes(INDUSTRY_FEATURE_OPERATION_KEYS[operation]))
    return refuse(refusal('feature-not-enabled'));
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return refuse(reasonOfError(error));
  }
}
