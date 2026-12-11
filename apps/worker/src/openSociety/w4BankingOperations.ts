/**
 * W4 block Ⅰ's `feature.invoke` runner (W4 Wave 0 double, RFC W4 §6 S10).
 *
 * `w4FeatureOperations.ts` dispatches here only after the town's manifest enabled the operation's
 * key. Wave 0 refuses every name it owns with `feature-operation-not-wired:<name>` and commits
 * nothing; block Ⅰ replaces the body with its handlers. A name outside this block's catalog
 * returns `undefined`.
 */
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import { W4_BANKING_FEATURE_OPERATION_KEYS } from './w4BankingCatalog';

export function isW4BankingFeatureOperation(name: string): boolean {
  return Object.hasOwn(W4_BANKING_FEATURE_OPERATION_KEYS, name);
}

export function runW4BankingFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  void context;
  if (!isW4BankingFeatureOperation(operation)) return undefined;
  return { kind: 'refused', reason: `feature-operation-not-wired:${operation}` };
}
