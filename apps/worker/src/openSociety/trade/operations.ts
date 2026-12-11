/**
 * W5 block Ⅰ's operations in the domain registry (RFC W5 §6 S9). Block Ⅰ owns this file and
 * replaces each Wave 0 stand-in (a named `feature-operation-not-wired` refusal) with its runner.
 */
import {
  TRADE_OPERATION_KEYS,
  TRADE_OPERATION_NAMES,
  notWiredOperation,
  type RegisteredFeatureOperation,
} from '../featureOperations/catalog';

export const TRADE_FEATURE_OPERATIONS: Readonly<Record<string, RegisteredFeatureOperation>> =
  Object.fromEntries(
    TRADE_OPERATION_NAMES.map((name) => [
      name,
      { key: TRADE_OPERATION_KEYS[name], run: notWiredOperation(name) },
    ]),
  );
