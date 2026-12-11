/**
 * W4 feature selection from a town definition (W4 Wave 0, RFC W4 §3).
 *
 * A definition that carries a `w4` clause enables exactly the mechanisms whose terms it states, and
 * only at founding: the keys are written to the manifest's `enabledW4Features`, and an existing
 * town is never upgraded implicitly. A definition without `w4` (v0, county v1/v2/v2b/v3 and every
 * historical town) selects nothing, so its manifest bytes and tool table are unchanged.
 */
import type { TownDefinition } from '@aivilization/world';
import { W4_FEATURE_KEYS, type W4FeatureKey } from './featureRegistry';

/** The keys a definition's `w4` clauses enable, in registry order. */
export function enabledW4FeaturesOfDefinition(
  definition: Pick<TownDefinition, 'w4'> | undefined,
): readonly W4FeatureKey[] {
  const w4 = definition?.w4;
  if (w4 === undefined) return [];
  const on = new Set<W4FeatureKey>();
  const banking = w4.banking;
  if (banking?.bank !== undefined) on.add('local-commercial-bank-v1');
  if (banking?.liquidity !== undefined) on.add('bank-liquidity-v1');
  if (banking?.depositInsurance !== undefined) on.add('deposit-insurance-v1');
  if (banking?.bankResolution !== undefined) on.add('bank-resolution-v1');
  if (banking?.pledgeEnforcement !== undefined) on.add('pledge-enforcement-v1');
  if (banking?.insolvencyV2 !== undefined) on.add('insolvency-procedure-v2');
  const metro = w4.metro;
  if (metro?.tax !== undefined) on.add('tax-collection-v1');
  if (metro?.publicServices !== undefined) on.add('tiered-public-services-v1');
  if (metro?.branches !== undefined) on.add('multi-branch-enterprise-v1');
  if (metro?.districtAdmin !== undefined) on.add('district-administration-v1');
  const brain = w4.brain;
  if (brain?.brainTiers !== undefined) on.add('heterogeneous-brain-v1');
  if (brain?.scaleEngine !== undefined) on.add('scale-engine-v2');
  return W4_FEATURE_KEYS.filter((key) => on.has(key));
}
