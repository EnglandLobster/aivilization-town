/**
 * Industry S3 operations: manage a firm's production lines (`industry.line`). The line's batch
 * sessions themselves run through the ordinary work command at the firm; this operation only
 * records which adopted definitions/recipes the firm runs and can be called from the 组织 menu.
 */
import { type RefusalReason } from '@aivilization/sim-core';
import { factoryStateOf, handleFactoryLineOperation, industryStateOf } from '@aivilization/world';
import {
  INDUSTRY_FACTORY_FEATURE_OPERATION_KEYS,
  type IndustryFactoryFeatureOperation,
} from './industryFactoryOperationCatalog';
import {
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function isIndustryFactoryFeatureOperation(
  name: string,
): name is IndustryFactoryFeatureOperation {
  return Object.hasOwn(INDUSTRY_FACTORY_FEATURE_OPERATION_KEYS, name);
}

function parametersOf(value: unknown): Readonly<Record<string, number>> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return undefined;
  const result: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'number' || !Number.isFinite(entry)) return undefined;
    result[key] = entry;
  }
  return result;
}

export function runIndustryFactoryFeatureOperation(
  name: IndustryFactoryFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  if (name !== 'industry.line') return refuse('feature-operation-not-wired');
  const p = context.payload;
  const action = p['action'] ?? 'list';
  if (action === 'list') {
    const enterpriseId = p['enterpriseId'];
    if (enterpriseId !== undefined && !isName(enterpriseId)) return refuse('factory:enterprise-id');
    const enterprises =
      enterpriseId === undefined
        ? Object.values(context.state.world.enterprises)
            .filter((e) => e.ownerAgentId === context.actorId)
            .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
        : [context.state.world.enterprises[enterpriseId]].filter(
            (e): e is NonNullable<typeof e> => e !== undefined,
          );
    return read({
      enterprises: enterprises.map((e) => ({
        enterpriseId: e.enterpriseId,
        name: e.name,
        lines: [...(e.productionLines ?? [])].sort((a, b) =>
          a.lineId.localeCompare(b.lineId, 'en'),
        ),
      })),
      sessions: Object.values(factoryStateOf(context.state.world).sessions)
        .filter((session) => enterprises.some((e) => e.enterpriseId === session.enterpriseId))
        .sort((a, b) => b.startedAt - a.startedAt || a.sessionId.localeCompare(b.sessionId, 'en')),
      batches: Object.values(industryStateOf(context.state.world).batches)
        .filter((batch) => enterprises.some((e) => e.enterpriseId === batch.ownerId))
        .sort((a, b) => b.producedAt - a.producedAt || a.batchId.localeCompare(b.batchId, 'en')),
    });
  }
  if (action !== 'add' && action !== 'set-active' && action !== 'remove')
    return refuse('factory:action');
  const enterpriseId = p['enterpriseId'];
  if (!isName(enterpriseId)) return refuse('factory:enterprise-id');
  const parameters = parametersOf(p['parameters']);
  if (p['parameters'] !== undefined && parameters === undefined)
    return refuse('factory:parameters');
  const handled = handleFactoryLineOperation({
    action,
    projection: context.state.world,
    actorId: context.actorId,
    enterpriseId,
    ...(typeof p['definitionId'] === 'string' ? { definitionId: p['definitionId'] } : {}),
    ...(typeof p['recipeId'] === 'string' ? { recipeId: p['recipeId'] } : {}),
    ...(typeof p['lineId'] === 'string' ? { lineId: p['lineId'] } : {}),
    ...(typeof p['active'] === 'boolean' ? { active: p['active'] } : {}),
    ...(typeof p['sitePlaceId'] === 'string' ? {} : {}),
    ...(typeof p['facilityKind'] === 'string' ? { facilityKind: p['facilityKind'] } : {}),
    ...(parameters === undefined ? {} : { parameters }),
    requestId: context.requestId,
    simulationId: context.manifest.simulationId,
    at: context.state.world.clock.now,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status === 'rejected') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.industry-line',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: handled.data,
  };
}
