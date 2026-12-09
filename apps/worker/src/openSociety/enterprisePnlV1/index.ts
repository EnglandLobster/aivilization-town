/**
 * `enterprise-pnl-v1` feature directory (W1 Track B). The statement is a pure fold over an
 * enterprise's committed entries; the feature owns no tool schema and no Skill page in W1. It is
 * off unless the town explicitly enables it.
 */
import type { EnterpriseLedgerEntry, EnterprisePnlPeriod } from '@aivilization/enterprise';
import { assertEnterpriseLedgerEntry, foldEnterprisePnl } from '@aivilization/enterprise';
import type { EnterprisePnl } from '@aivilization/enterprise';
import type { TownDefinition } from '@aivilization/world';
import { w1Feature, type W1FeatureKey, type W1FeatureRegistration } from '../w1FeatureRegistry';

export const ENTERPRISE_PNL_V1_KEY = 'enterprise-pnl-v1' as const satisfies W1FeatureKey;

export const ENTERPRISE_PNL_V1_REGISTRATION: W1FeatureRegistration =
  w1Feature(ENTERPRISE_PNL_V1_KEY);

/** True only when the feature and every declared dependency are explicitly enabled. */
export function enterprisePnlV1Active(enabled: readonly W1FeatureKey[]): boolean {
  const set = new Set(enabled);
  return (
    set.has(ENTERPRISE_PNL_V1_KEY) &&
    ENTERPRISE_PNL_V1_REGISTRATION.dependsOn.every((dependency) => set.has(dependency))
  );
}

/** W1 defines no separate enterprise-report clause; enabling the feature is the whole switch. */
export function enterprisePnlV1Enabled(
  definition: Pick<TownDefinition, 'w1'>,
  enabled: readonly W1FeatureKey[],
): boolean {
  return definition.w1 !== undefined && enterprisePnlV1Active(enabled);
}

/** The deterministic statement the feature serves for one enterprise and period. */
export function enterprisePnlV1Statement(
  entries: readonly EnterpriseLedgerEntry[],
  period: EnterprisePnlPeriod,
): EnterprisePnl {
  for (const entry of entries) assertEnterpriseLedgerEntry(entry);
  return foldEnterprisePnl(entries, period);
}

/** The feature adds no catalog entry in W1; the reserved fragment stays empty. */
export function enterprisePnlV1CatalogFragment(): {
  readonly feature: typeof ENTERPRISE_PNL_V1_KEY;
  readonly tools: readonly unknown[];
  readonly skillPages: readonly string[];
} {
  return { feature: ENTERPRISE_PNL_V1_KEY, tools: [], skillPages: [] };
}
