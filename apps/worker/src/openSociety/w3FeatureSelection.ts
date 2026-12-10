/**
 * W3 feature selection from a town definition (W3 integration, RFC W3 §5).
 *
 * A definition that carries a `w3` clause enables exactly the mechanisms whose terms it states. A
 * definition without `w3` (v0, county v1/v2/v2b, every historical town) selects nothing, so its
 * manifest bytes and tool table are unchanged.
 */
import type { TownDefinition } from '@aivilization/world';
import { W3_FEATURE_KEYS, type W3FeatureKey } from './featureRegistry';

/** The information-side keys the worker folds in `w3StateAppliers.ts`. */
export const W3_STATE_FEATURE_KEYS: readonly W3FeatureKey[] = [
  'subscriptions-v1',
  'functional-districts-v1',
];

/** The keys a definition's `w3` clauses enable, in registry order. */
export function enabledW3FeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly W3FeatureKey[] {
  const w3 = definition?.w3;
  if (w3 === undefined) return [];
  const on = new Set<string>();
  if (w3.custody !== undefined) on.add('court-custody-v1');
  if (w3.insolvency !== undefined) on.add('insolvency-procedure-v1');
  if (w3.claims !== undefined) on.add('transferable-claims-v1');
  if (w3.covenants !== undefined) on.add('restrictive-covenants-v1');
  if (w3.constitution !== undefined) on.add('constitution-grammar-v1');
  if (w3.publicDebt !== undefined) on.add('public-debt-v1');
  if (w3.composite !== undefined) on.add('composite-invention-v1');
  if (w3.patents !== undefined) on.add('patents-v1');
  if (w3.franchise !== undefined) on.add('franchise-v1');
  if (w3.permits !== undefined) on.add('development-permit-v1');
  if (w3.property !== undefined) on.add('property-transfer-v1');
  if (w3.mortgage !== undefined) on.add('mortgage-v1');
  if (w3.districts !== undefined) on.add('functional-districts-v1');
  if (w3.transit !== undefined) on.add('cross-district-transit-v1');
  if (w3.diffusion !== undefined) on.add('field-diffusion-v1');
  if (w3.carriage !== undefined) on.add('private-carriage-v1');
  if (w3.migrantLabor !== undefined) on.add('migrant-labor-v1');
  if (w3.naturalization !== undefined) on.add('naturalization-v1');
  if (w3.subscriptions !== undefined) on.add('subscriptions-v1');
  // The v3 definition opens the live-cadence scheduler by default (RFC W3 §4 D3). A definition
  // with an empty `w3` part enables nothing, so the skeleton stays inert.
  if (Object.keys(w3).length > 0) on.add('live-cadences-v1');
  return W3_FEATURE_KEYS.filter((key) => on.has(key));
}
