/**
 * W4 block Ⅰ's `feature.invoke` runner (RFC W4 §6 S10).
 *
 * `w4FeatureOperations.ts` dispatches here only after the town's manifest enabled the operation's
 * key. Each of the 22 names runs its operation in `banking/operations.ts`; a refusal commits
 * nothing. A name outside this block's catalog returns `undefined`.
 */
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import { W4_BANKING_FEATURE_OPERATION_KEYS } from './w4BankingCatalog';
import { W4_BANKING_OPERATION_TABLE } from './banking/operations';

export function isW4BankingFeatureOperation(name: string): boolean {
  return Object.hasOwn(W4_BANKING_FEATURE_OPERATION_KEYS, name);
}

export function runW4BankingFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isW4BankingFeatureOperation(operation)) return undefined;
  const run = W4_BANKING_OPERATION_TABLE[operation];
  if (run === undefined)
    return { kind: 'refused', reason: `feature-operation-not-wired:${operation}` };
  return run(context);
}
