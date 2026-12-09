/**
 * `household-ledger-v1` feature directory (W1 Track B). The statement is a pure fold over one
 * household's committed entries; visibility is decided by the world handler and never widened
 * here. The feature adds no tool schema and no Skill page in W1 and is off by default.
 */
import {
  assertHouseholdLedgerEntry,
  foldHouseholdLedger,
  type HouseholdLedger,
  type HouseholdLedgerEntry,
  type HouseholdLedgerPeriod,
} from '@aivilization/society';
import type { TownDefinition } from '@aivilization/world';
import { w1Feature, type W1FeatureKey, type W1FeatureRegistration } from '../w1FeatureRegistry';

export const HOUSEHOLD_LEDGER_V1_KEY = 'household-ledger-v1' as const satisfies W1FeatureKey;

export const HOUSEHOLD_LEDGER_V1_REGISTRATION: W1FeatureRegistration =
  w1Feature(HOUSEHOLD_LEDGER_V1_KEY);

/** True only when the feature and every declared dependency are explicitly enabled. */
export function householdLedgerV1Active(enabled: readonly W1FeatureKey[]): boolean {
  const set = new Set(enabled);
  return (
    set.has(HOUSEHOLD_LEDGER_V1_KEY) &&
    HOUSEHOLD_LEDGER_V1_REGISTRATION.dependsOn.every((dependency) => set.has(dependency))
  );
}

/** W1 defines no separate household-report clause; enabling the feature is the whole switch. */
export function householdLedgerV1Enabled(
  definition: Pick<TownDefinition, 'w1'>,
  enabled: readonly W1FeatureKey[],
): boolean {
  return definition.w1 !== undefined && householdLedgerV1Active(enabled);
}

/** The deterministic statement the feature serves for one household and period. */
export function householdLedgerV1Statement(
  entries: readonly HouseholdLedgerEntry[],
  period: HouseholdLedgerPeriod,
): HouseholdLedger {
  for (const entry of entries) assertHouseholdLedgerEntry(entry);
  return foldHouseholdLedger(entries, period);
}

/** The feature adds no catalog entry in W1; the reserved fragment stays empty. */
export function householdLedgerV1CatalogFragment(): {
  readonly feature: typeof HOUSEHOLD_LEDGER_V1_KEY;
  readonly tools: readonly unknown[];
  readonly skillPages: readonly string[];
} {
  return { feature: HOUSEHOLD_LEDGER_V1_KEY, tools: [], skillPages: [] };
}
