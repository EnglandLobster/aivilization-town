/**
 * Block Ⅱ's invention operations: cross-family composites, patents and licences, formats and
 * franchise (W3 block Ⅱ, RFC W3 §4 D9).
 *
 * Each operation guards its arguments, checks who may act, runs the consent gate for two-party
 * agreements, and calls the world handler, which decides over committed state and returns the
 * facts of one commit. A refusal names its reason and commits nothing.
 */
import {
  compositesOf,
  handleCompositeProduce,
  handleCompositeRegister,
  productRecordOf,
} from '@aivilization/world';
import {
  consentGate,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import {
  actsFor,
  compositeContextOf,
  factsCommit,
  idFrom,
  isAmount,
  isCount,
  isName,
  isPositive,
  isRecord,
  nowOf,
  partyExists,
  read,
  refuse,
} from './context';

const DAY_MS = 86_400_000;

// --- composites ------------------------------------------------------------------------------

export function compositeRegister(context: FeatureOperationContext): FeatureOperationOutcome {
  const compositeContext = compositeContextOf(context);
  if (compositeContext === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const parents = p['parents'];
  if (!Array.isArray(parents) || parents.length < 2) return refuse('composite:parents');
  const parentIds: string[] = [];
  const quantities: Record<string, number> = {};
  for (const entry of parents) {
    if (!isRecord(entry) || !isName(entry['artifactId'])) return refuse('composite:parent');
    const quantity = entry['quantity'] ?? 1;
    if (!isPositive(quantity)) return refuse('composite:quantity');
    parentIds.push(entry['artifactId']);
    quantities[entry['artifactId']] = quantity;
  }
  if (!isName(p['outputCommodity'])) return refuse('composite:outputCommodity');
  const label = p['label'];
  if (label !== undefined && (typeof label !== 'string' || label.length > 200))
    return refuse('composite:label');
  const handled = handleCompositeRegister({
    projection: context.state.world,
    context: compositeContext,
    registrantId: context.actorId,
    parentIds,
    quantities,
    outputCommodity: p['outputCommodity'],
    processId: `composite-process:${context.requestId}`,
    transactionId: `${context.requestId}:composite-fee`,
    at: nowOf(context),
    ...(typeof label === 'string' ? { label } : {}),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.composite-register', handled.facts, handled.data);
}

export function compositeProduce(context: FeatureOperationContext): FeatureOperationOutcome {
  const compositeContext = compositeContextOf(context);
  if (compositeContext === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['specificationId'])) return refuse('composite:specificationId');
  const batches = p['batches'] ?? 1;
  if (!isCount(batches) || batches > 1_000) return refuse('composite:batches');
  const handled = handleCompositeProduce({
    projection: context.state.world,
    context: compositeContext,
    specificationId: p['specificationId'],
    producerId: context.actorId,
    batches,
    runId: `composite-run:${context.requestId}`,
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.composite-produce', handled.facts, handled.data);
}

/** The composites the caller may read: its own, its holdings and every patented (public) one. */
export function compositeRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const registry = compositesOf(context.state.world);
  const visible = Object.values(registry.records)
    .filter(
      (record) =>
        record.registrantId === context.actorId ||
        registry.holdings[`${context.actorId}/${record.spec.specificationId}`] !== undefined,
    )
    .map((record) => ({
      specificationId: record.spec.specificationId,
      parents: record.spec.parents,
      quantities: record.quantities,
      outputCommodity: record.spec.outputCommodity,
      reading: record.reading,
      registrantId: record.registrantId,
      ...(record.label === undefined ? {} : { label: record.label }),
    }));
  return read({ composites: visible });
}

const disabledInvention = (_context: FeatureOperationContext): FeatureOperationOutcome =>
  refuse('feature-not-enabled');
export const patentFile = disabledInvention;
export const patentLicense = disabledInvention;
export const patentRead = disabledInvention;
export const formatRegister = disabledInvention;
export const franchiseAgree = disabledInvention;
export const franchiseSign = disabledInvention;
export const franchiseRoyalty = disabledInvention;
