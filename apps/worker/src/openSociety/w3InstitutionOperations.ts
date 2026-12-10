/**
 * W3 block Ⅰ's `feature.invoke` operations (empty Wave 0 table).
 *
 * Custody, insolvency, assignments, covenants, the constitution and public debt are one block's
 * operations. The table is split from the other two so the blocks never edit the same file. Wave 0
 * exports an empty map: no operation, no direct function and no tool is added, so the resident tool
 * table and every v0/v1/v2/v2b byte stay unchanged.
 */
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';

/** Every operation this block knows, with the feature key that enables it. */
export const W3_INSTITUTION_FEATURE_OPERATION_KEYS = {} as const;
export type W3InstitutionFeatureOperation = keyof typeof W3_INSTITUTION_FEATURE_OPERATION_KEYS;

/** The enabled operation names, in registry order (empty in Wave 0). */
export const W3_INSTITUTION_OPERATION_NAMES: readonly string[] = [];

export function isW3InstitutionFeatureOperation(
  name: string,
): name is W3InstitutionFeatureOperation {
  void name;
  return false;
}

/** Runs one block-Ⅰ operation; the block fills this dispatch, Wave 0 refuses nothing. */
export function runW3InstitutionFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  void operation;
  void context;
  return undefined;
}
