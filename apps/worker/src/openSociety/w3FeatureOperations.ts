/**
 * The W3 `feature.invoke` operation index (W3.2 seam, wired at W3.F).
 *
 * One index over the two block tables. Each block owns exactly one table file; this index lists
 * them and gives the runtime one dispatch: a name belongs to exactly one block (a seam test pins
 * the union disjoint), and each block refuses a key its town did not enable by name before any
 * state is read.
 */
export * from './w3PropertyOperations';
export * from './w3CityOperations';

import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import { isW3CityFeatureOperation, runW3CityFeatureOperation } from './w3CityOperations';
import {
  isW3PropertyFeatureOperation,
  runW3PropertyFeatureOperation,
} from './w3PropertyOperations';

/** True when one of the two W3 blocks owns the operation name. */
export function isW3FeatureOperation(name: string): boolean {
  return isW3PropertyFeatureOperation(name) || isW3CityFeatureOperation(name);
}

/** Run one W3 operation through the block that owns it, or `undefined` for a name none owns. */
export function runW3FeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  return (
    runW3PropertyFeatureOperation(operation, context) ??
    runW3CityFeatureOperation(operation, context)
  );
}
