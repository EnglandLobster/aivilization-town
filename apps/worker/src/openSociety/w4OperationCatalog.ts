/**
 * The W4 operation catalog (W4 Wave 0, RFC W4 §6 S10): 37 frozen names, every one reached only
 * through `feature.invoke` / `town feature` (zero new direct functions).
 *
 * A leaf module: it imports the two block catalogs (types only), so the shared entry
 * (`featureCommandTool.ts`) lists the W4 operations without importing any block's handlers. Block Ⅲ
 * has no operation: residents never see a tier. This file does not change during W4.
 */
import type { FeatureOperation } from './featureCommandTool';
import { W4_BANKING_FEATURE_OPERATION_KEYS, W4_BANKING_OPERATION_HELP } from './w4BankingCatalog';
import { W4_METRO_FEATURE_OPERATION_KEYS, W4_METRO_OPERATION_HELP } from './w4MetroCatalog';

export * from './w4BankingCatalog';
export * from './w4MetroCatalog';

/** Block Ⅰ's names, then block Ⅱ's (22 + 15 = 37). */
export const W4_BANKING_OPERATION_NAMES: readonly string[] = Object.keys(
  W4_BANKING_FEATURE_OPERATION_KEYS,
);
export const W4_METRO_OPERATION_NAMES: readonly string[] = Object.keys(
  W4_METRO_FEATURE_OPERATION_KEYS,
);
export const W4_OPERATION_NAMES: readonly string[] = [
  ...W4_BANKING_OPERATION_NAMES,
  ...W4_METRO_OPERATION_NAMES,
];

/** The key that enables a W4 operation, or `undefined` for a name no block owns. */
export function w4OperationFeature(name: string): string | undefined {
  return (
    (W4_BANKING_FEATURE_OPERATION_KEYS as Readonly<Record<string, string>>)[name] ??
    (W4_METRO_FEATURE_OPERATION_KEYS as Readonly<Record<string, string>>)[name]
  );
}

/**
 * Every W4 operation as a shared-entry row, in block order. `featureCommandTool.ts` appends these
 * after the W3 rows, so a town lists exactly the W4 operations its manifest enabled and every older
 * town lists none of them.
 */
export const W4_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  ...Object.entries(W4_BANKING_FEATURE_OPERATION_KEYS).map(([name, feature]) => {
    const [description, payload] =
      W4_BANKING_OPERATION_HELP[name as keyof typeof W4_BANKING_OPERATION_HELP];
    return { name, feature, description, payload };
  }),
  ...Object.entries(W4_METRO_FEATURE_OPERATION_KEYS).map(([name, feature]) => {
    const [description, payload] =
      W4_METRO_OPERATION_HELP[name as keyof typeof W4_METRO_OPERATION_HELP];
    return { name, feature, description, payload };
  }),
];
