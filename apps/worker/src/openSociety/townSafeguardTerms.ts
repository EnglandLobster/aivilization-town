import type { TownDefinition } from '@aivilization/world';
import type { PriceIndexWinsorPolicy, TwapPolicy } from '@aivilization/economy';

const HOUR = 3_600_000;
/** Freezes a calibration table in place, all the way down. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
type OfficeChecks = NonNullable<NonNullable<TownDefinition['scale']>['officeChecks']>;

/**
 * Baseline calibration of the phase A safeguards, used by a town that enables one when its
 * definition gives no terms of its own (`economy.twap`, `economy.priceIndexWinsor`,
 * `scale.officeChecks`). Repository choices, not measurements; what founding uses is recorded in
 * the world, so a later change here never alters an existing town. Not part of v0 (the
 * content package's pinned tables): no v0 table names them, and v0 towns that never enable a
 * safeguard never read them.
 */
export const TOWN_SAFEGUARD_TERMS = deepFreeze({
  /** One checkpoint per quarter hour, 200 kept (about two days), a one-day default window. */
  twap: {
    policyVersion: 'amm-twap-v1',
    observationIntervalMs: HOUR / 4,
    capacity: 200,
    windowMs: 24 * HOUR,
  } satisfies TwapPolicy,
  /** A commodity moves the index as if its price had at most quadrupled or fallen to a quarter. */
  priceIndexWinsor: {
    policyVersion: 'price-index-winsorized-v1',
    minRatio: 0.25,
    maxRatio: 4,
  } satisfies PriceIndexWinsorPolicy,
  /** A tenth of the treasury a day per office; one act moves a setting at most 2× either way. */
  officeChecks: { maxDailyPayShare: 0.1, maxParameterStep: 2 } satisfies OfficeChecks,
  source:
    'repository baseline for town-v2 (phase A safeguards, 2026-12): bounds chosen to cap the exploits found in review, not calibrated against a real town',
});
