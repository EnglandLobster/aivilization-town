/**
 * W3 block Ⅲ's `feature.invoke` operations (empty Wave 0 table).
 *
 * Districts, cross-district transit, diffusion, private carriage, migrant labour, naturalization
 * and subscriptions are one block's operations. Wave 0 exports an empty map.
 */
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';

export const W3_CITY_FEATURE_OPERATION_KEYS = {} as const;
export type W3CityFeatureOperation = keyof typeof W3_CITY_FEATURE_OPERATION_KEYS;

export const W3_CITY_OPERATION_NAMES: readonly string[] = [];

export function isW3CityFeatureOperation(name: string): name is W3CityFeatureOperation {
  void name;
  return false;
}

export function runW3CityFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  void operation;
  void context;
  return undefined;
}
