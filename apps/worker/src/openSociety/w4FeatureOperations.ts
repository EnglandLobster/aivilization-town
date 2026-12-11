/**
 * The W4 `feature.invoke` dispatch (W4 Wave 0, RFC W4 §6 S10).
 *
 * The runtime calls `runW4FeatureOperation` from its one W4 branch. A name belongs to exactly one
 * block (`w4Seams.test.ts` pins the union disjoint); a key the town did not enable is refused by
 * name (`feature-not-enabled`) before any state is read, so the world sequence never moves (R3).
 * Each block's runner lives in its own file (`w4BankingOperations.ts`, `w4MetroOperations.ts`);
 * this dispatch does not change during W4.
 */
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import { manifestEnabledFeatures } from './featureCommandTool';
import { w4OperationFeature } from './w4OperationCatalog';
import { isW4BankingFeatureOperation, runW4BankingFeatureOperation } from './w4BankingOperations';
import { isW4MetroFeatureOperation, runW4MetroFeatureOperation } from './w4MetroOperations';

export { W4_OPERATION_NAMES } from './w4OperationCatalog';

/** True when one of the two W4 blocks owns the operation name. */
export function isW4FeatureOperation(name: string): boolean {
  return isW4BankingFeatureOperation(name) || isW4MetroFeatureOperation(name);
}

/** Run one W4 operation through the block that owns it, or `undefined` for a name none owns. */
export function runW4FeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  const feature = w4OperationFeature(operation);
  if (feature === undefined) return undefined;
  if (!manifestEnabledFeatures(context.manifest).includes(feature))
    return { kind: 'refused', reason: 'feature-not-enabled' };
  return (
    runW4BankingFeatureOperation(operation, context) ??
    runW4MetroFeatureOperation(operation, context) ?? {
      kind: 'refused',
      reason: `feature-operation-not-wired:${operation}`,
    }
  );
}
