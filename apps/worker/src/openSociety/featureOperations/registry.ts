/**
 * The domain-grouped feature-operation registry (W5 Wave 0, RFC W5 §6 S9, §7.4 H1).
 *
 * Operation name → `{ key, run }`, concatenated from one file per domain (`trade/operations.ts`,
 * `migration/operations.ts`). The runtime's one registry branch calls `runRegisteredFeatureOperation`
 * through `featureOutcome`, so fingerprints and retries are those of every other branch. A key the
 * town did not enable is refused by name before any state is read (R3). Block Ⅲ and W5.F move the
 * W2b/W3/W4 tables into this registry by domain; this dispatcher does not change during W5.
 */
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { manifestEnabledFeatures } from '../featureCommandTool';
import type { RegisteredFeatureOperation } from './catalog';
import { TRADE_FEATURE_OPERATIONS } from '../trade/operations';
import { TRADE_V2_FEATURE_OPERATIONS } from '../trade/landedOperations';
import { MIGRATION_FEATURE_OPERATIONS } from '../migration/operations';

export const FEATURE_OPERATION_REGISTRY: Readonly<Record<string, RegisteredFeatureOperation>> = {
  ...TRADE_FEATURE_OPERATIONS,
  ...TRADE_V2_FEATURE_OPERATIONS,
  ...MIGRATION_FEATURE_OPERATIONS,
};

export function isRegisteredFeatureOperation(name: string): boolean {
  return Object.hasOwn(FEATURE_OPERATION_REGISTRY, name);
}

/** Run one registered operation, or `undefined` for a name the registry does not hold. */
export function runRegisteredFeatureOperation(
  name: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isRegisteredFeatureOperation(name)) return undefined;
  const entry = FEATURE_OPERATION_REGISTRY[name]!;
  if (!manifestEnabledFeatures(context.manifest).includes(entry.key))
    return { kind: 'refused', reason: 'feature-not-enabled' };
  return entry.run(context);
}
