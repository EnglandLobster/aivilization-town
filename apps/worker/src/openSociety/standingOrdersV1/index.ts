/**
 * `standing-orders-v1` feature directory (W1 Track B). One feature = one policy key + one
 * directory + one registry row. The town's `w1.orders` clause carries the mechanism calibration;
 * per-order terms live on the order the resident wrote. With the feature off the directory is
 * unreachable from the default town and adds no tool, Skill page or reducer.
 */
import { assertDueSchedule } from '@aivilization/authority';
import { assertStandingOrderLedger } from '@aivilization/commerce';
import type { StandingOrderLedger } from '@aivilization/commerce';
import type { TownDefinition, W1Terms } from '@aivilization/world';
import { w1Feature, type W1FeatureKey, type W1FeatureRegistration } from '../w1FeatureRegistry';

export const STANDING_ORDERS_V1_KEY = 'standing-orders-v1' as const satisfies W1FeatureKey;

export const STANDING_ORDERS_V1_REGISTRATION: W1FeatureRegistration =
  w1Feature(STANDING_ORDERS_V1_KEY);

export type StandingOrdersV1Terms = W1Terms['orders'];

/** True only when the feature and every declared dependency are explicitly enabled. */
export function standingOrdersV1Active(enabled: readonly W1FeatureKey[]): boolean {
  const set = new Set(enabled);
  return (
    set.has(STANDING_ORDERS_V1_KEY) &&
    STANDING_ORDERS_V1_REGISTRATION.dependsOn.every((dependency) => set.has(dependency))
  );
}

/** The definition's standing-order calibration, or undefined when the town carries no W1 part. */
export function standingOrdersV1Terms(
  definition: TownDefinition,
): StandingOrdersV1Terms | undefined {
  return definition.w1?.orders;
}

/** Throws `invalid-standing-orders-v1-terms:<detail>`. */
export function assertStandingOrdersV1Terms(terms: StandingOrdersV1Terms): void {
  if (terms.version !== 'standing-orders-v1')
    throw new Error('invalid-standing-orders-v1-terms:version');
  if (!Number.isSafeInteger(terms.maxOpenPerResident) || terms.maxOpenPerResident < 1)
    throw new Error('invalid-standing-orders-v1-terms:max-open');
  if (!Number.isSafeInteger(terms.executionCadenceMs) || terms.executionCadenceMs < 1)
    throw new Error('invalid-standing-orders-v1-terms:cadence');
  assertDueSchedule(terms.defaultDue);
}

/** A town's founding ledger must already be a valid order ledger. */
export function assertStandingOrdersV1Ledger(ledger: StandingOrderLedger): void {
  assertStandingOrderLedger(ledger);
}

/** The feature adds no catalog entry in W1; the reserved fragment stays empty. */
export function standingOrdersV1CatalogFragment(): {
  readonly feature: typeof STANDING_ORDERS_V1_KEY;
  readonly tools: readonly unknown[];
  readonly skillPages: readonly string[];
} {
  return { feature: STANDING_ORDERS_V1_KEY, tools: [], skillPages: [] };
}
