/**
 * The W3 `feature.invoke` operation index (W3.2 seam, wired at W3.F).
 *
 * One index over the three block tables. Each block owns exactly one table file; this index lists
 * them and gives the runtime one dispatch: a name belongs to exactly one block (a seam test pins
 * the union disjoint), and each block refuses a key its town did not enable by name before any
 * state is read.
 */
export * from './w3InstitutionOperations';
export * from './w3PropertyOperations';
export * from './w3CityOperations';

import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import {
  isW3CityFeatureOperation,
  runW3CityFeatureOperation,
  W3_CITY_OPERATION_NAMES,
} from './w3CityOperations';
import {
  isW3InstitutionFeatureOperation,
  runW3InstitutionFeatureOperation,
  W3_INSTITUTION_OPERATION_NAMES,
} from './w3InstitutionOperations';
import {
  isW3PropertyFeatureOperation,
  runW3PropertyFeatureOperation,
  W3_PROPERTY_OPERATION_NAMES,
} from './w3PropertyOperations';

/** Every W3 operation name, in block order. */
export const W3_OPERATION_NAMES: readonly string[] = [
  ...W3_INSTITUTION_OPERATION_NAMES,
  ...W3_PROPERTY_OPERATION_NAMES,
  ...W3_CITY_OPERATION_NAMES,
];

/** True when one of the three W3 blocks owns the operation name. */
export function isW3FeatureOperation(name: string): boolean {
  return (
    isW3InstitutionFeatureOperation(name) ||
    isW3PropertyFeatureOperation(name) ||
    isW3CityFeatureOperation(name)
  );
}

/** Run one W3 operation through the block that owns it, or `undefined` for a name none owns. */
export function runW3FeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  return (
    runW3InstitutionFeatureOperation(operation, context) ??
    runW3PropertyFeatureOperation(operation, context) ??
    runW3CityFeatureOperation(operation, context)
  );
}

/**
 * The operations a migrant (an in-town non-resident on a light session) may call through the
 * runtime's migrant entry: the migrant's own side of every migrant-labor and naturalization act.
 * Everything else a non-resident asks for is refused by name.
 */
export const W3_MIGRANT_SESSION_OPERATIONS: readonly string[] = [
  'migrant.brief',
  'migrant.consider',
  'migrant.hire',
  'migrant.rent',
  'migrant.remit',
  'naturalization.claim',
];
