/**
 * W2b feature selection from a town definition (W2b integration, RFC W2b §5).
 *
 * As with W1 and W2a, a definition that carries a `w2b` clause enables exactly the mechanisms whose
 * terms it states: the world-side clauses by key, the information-side and read-side keys by the
 * clauses in `w2b.information`, and the two commercial-freedom keys by `w2b.commerce`. A definition
 * without `w2b` (v0, county v1/v2, every historical town) selects nothing, so its manifest bytes
 * are unchanged.
 */
import { W2B_INFORMATION_CLAUSE_KEYS, type TownDefinition } from '@aivilization/world';
import { W2B_FEATURE_KEYS, type W2bFeatureKey } from './featureRegistry';

/** The two commercial-freedom keys (owner decision); they are not registry rows of the 19. */
export const W2B_COMMERCE_FEATURE_KEYS = ['custom-venue-v1', 'bundles-v1'] as const;
export type W2bCommerceFeatureKey = (typeof W2B_COMMERCE_FEATURE_KEYS)[number];
export type W2bEnabledFeature = W2bFeatureKey | W2bCommerceFeatureKey;

/** The features whose state the worker folds (`w2bStateAppliers.ts`): information side, insurance. */
export const W2B_STATE_FEATURE_KEYS: readonly W2bFeatureKey[] = [
  'attestations-v1',
  'scoped-visibility-v1',
  'contact-book-v1',
  'introductions-v1',
  'place-notices-v1',
  'encounter-recall-v1',
  'outside-insurance-v1',
];

/** The keys a definition's `w2b` clauses enable: registry order, then the commerce keys. */
export function enabledW2bFeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly W2bEnabledFeature[] {
  const w2b = definition?.w2b;
  if (w2b === undefined) return [];
  const on = new Set<string>();
  if (w2b.statistics !== undefined) on.add('public-statistics-v1');
  if (w2b.hazard !== undefined) on.add('hazard-physics-v1');
  if (w2b.loss !== undefined) on.add('loss-facts-v1');
  if (w2b.insurance !== undefined) on.add('outside-insurance-v1');
  if (w2b.adjudication !== undefined) on.add('escrow-adjudicator-v1');
  if (w2b.researchTrials !== undefined) on.add('research-trials-v1');
  if (w2b.craftMastery !== undefined) on.add('craft-mastery-v1');
  if (w2b.knowledgeTransfer !== undefined) on.add('knowledge-transfer-v1');
  if (w2b.regeneratingStock !== undefined && w2b.naturalStock !== undefined)
    on.add('regenerating-stock-v1');
  if (w2b.meteredAccess !== undefined) on.add('metered-access-v1');
  for (const key of W2B_INFORMATION_CLAUSE_KEYS)
    if (w2b.information?.[key] !== undefined) on.add(key);
  const keys: W2bEnabledFeature[] = W2B_FEATURE_KEYS.filter((key) => on.has(key));
  if (w2b.commerce?.customVenue !== undefined) keys.push('custom-venue-v1');
  if (w2b.commerce?.bundles !== undefined) keys.push('bundles-v1');
  return keys;
}
