/**
 * The features part of a town definition: the calibration of each opt-in experimental feature
 * (rates, thresholds, cadences, caps a village and a city would set differently), keyed by the
 * feature's key in the application's feature registry. Each entry's type and validator belong to
 * the context that owns the feature's mechanism (weather, bulletin, matters and conflict to world;
 * renewable stocks to economy; the rest to society); this file composes them.
 *
 * Every entry is optional and names the policy version it parameterizes. A definition without a
 * feature's terms cannot enable the feature, and terms naming a version the code does not run are
 * refused: the registry reads them and fails closed
 * (`town-definition-lacks-terms:features.<key>`, `town-definition-feature-version-unsupported`).
 * The version and the mechanism stay code.
 */
import {
  assertValidCollectiveActionPolicy,
  assertValidTownGovernancePolicy,
  type CollectiveActionPolicy,
  type TownGovernancePolicy,
} from '@aivilization/society';
import type { TownBulletinPolicy } from './bulletin';
import type { SocialMattersPolicy } from './matters';

/** Where a calibrated value comes from (a benchmark, a statistic, a repository choice). */
type Sourced = { readonly source: string };

export type FeatureTerms = {
  readonly townBulletin?: TownBulletinPolicy & Sourced;
  readonly socialMatters?: SocialMattersPolicy & Sourced;
  readonly townCollectiveAction?: CollectiveActionPolicy & Sourced;
  readonly townGovernance?: TownGovernancePolicy & Sourced;
};
export type FeatureKey = keyof FeatureTerms;

const VALIDATORS: { readonly [K in FeatureKey]-?: (terms: NonNullable<FeatureTerms[K]>) => void } =
  {
    townBulletin: (t) => {
      if (
        !Number.isFinite(t.highPriorityIntentionPriority) ||
        !Number.isSafeInteger(t.highPriorityReactionWindowMs) ||
        t.highPriorityReactionWindowMs < 0
      )
        throw Error('invalid-town-bulletin-policy');
    },
    socialMatters: (t) => {
      if (!Number.isSafeInteger(t.defaultExpiryMs) || t.defaultExpiryMs <= 0)
        throw Error('invalid-social-matters-policy');
    },
    townCollectiveAction: assertValidCollectiveActionPolicy,
    townGovernance: assertValidTownGovernancePolicy,
  };
export const FEATURE_KEYS = Object.keys(VALIDATORS) as readonly FeatureKey[];

/**
 * Each present entry by its owner's validator, with a policy version and a source; no other keys.
 * Throws `<key>:<detail>`.
 */
export function assertFeatureTerms(terms: FeatureTerms): void {
  if (typeof terms !== 'object' || terms === null || Array.isArray(terms)) throw Error('shape');
  for (const key of Object.keys(terms))
    if (!(FEATURE_KEYS as readonly string[]).includes(key)) throw Error(`unknown:${key}`);
  for (const key of FEATURE_KEYS) {
    const entry = terms[key];
    if (entry === undefined) continue;
    try {
      if (typeof entry !== 'object' || entry === null) throw Error('shape');
      if (typeof entry.policyVersion !== 'string' || entry.policyVersion.trim() === '')
        throw Error('policy-version');
      if (typeof entry.source !== 'string') throw Error('source');
      (VALIDATORS[key] as (terms: unknown) => void)(entry);
    } catch (error) {
      throw Error(`${key}:${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
