/**
 * W5 block Ⅱ's operations in the domain registry (RFC W5 §6 S9). Block Ⅱ owns this file and
 * replaces each Wave 0 stand-in (a named `feature-operation-not-wired` refusal) with its runner.
 */
import {
  MIGRATION_OPERATION_KEYS,
  MIGRATION_OPERATION_NAMES,
  notWiredOperation,
  type RegisteredFeatureOperation,
} from '../featureOperations/catalog';

export const MIGRATION_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    MIGRATION_OPERATION_NAMES.map((name) => [
      name,
      { key: MIGRATION_OPERATION_KEYS[name], run: notWiredOperation(name) },
    ]),
  );
