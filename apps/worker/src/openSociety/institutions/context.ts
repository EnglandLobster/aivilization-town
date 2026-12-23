/**
 * Shared adapter helpers for W3 block Ⅰ's `feature.invoke` operations.
 *
 * An operation reads committed state, calls the owning `world` handler and returns a refusal, a
 * read or one commit's effects. These helpers only translate: the command base a handler needs,
 * payload parsing, the town's charter grants and the verification of the default facts an
 * insolvency filing cites. They decide nothing a handler or domain package owns.
 */
import { type RefusalReason } from '@aivilization/sim-core';
import type { CharterGrant } from '@aivilization/authority';
import {
  charterKernelWithCommitted,
  charterProjectionOf,
  type W3Command,
  type W3HandlerResult,
  type W3Terms,
} from '@aivilization/world';
import {
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';

const DAY_MS = 86_400_000;

export const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({
  kind: 'refused',
  reason,
});
export const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });

export const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
export const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
export const names = (value: unknown): readonly string[] | undefined =>
  value === undefined ? [] : Array.isArray(value) && value.every(isName) ? value : undefined;

/** The W3 clauses of the town's definition. */
export function w3Of(context: FeatureOperationContext): W3Terms | undefined {
  return context.definition.w3;
}

/** The command base a block Ⅰ handler takes, numbered after the committed sequence. */
export function w3Command(context: FeatureOperationContext): W3Command {
  return {
    id: context.requestId,
    simulationId: context.manifest.simulationId,
    issuedAt: context.state.world.clock.now,
    actorId: context.actorId,
    nextSequence: context.state.worldSequence + 1,
  };
}

/** One handler result as an operation outcome: a refusal or the commit of its facts. */
export function outcomeOf(
  context: FeatureOperationContext,
  capability: string,
  result: W3HandlerResult,
): FeatureOperationOutcome {
  if (result.status === 'rejected') return refuse(result.reason);
  return {
    kind: 'commit',
    capability,
    effects: { worldEvents: sequenced(context, result.events) },
    data: result.data,
  };
}
