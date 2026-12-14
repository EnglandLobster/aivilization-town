/**
 * W2a feature selection from a town definition (integration wiring, RFC §5).
 *
 * W1 features are enabled by the `w1` part of a definition (`w1FeatureSelection.ts`). W2a has the
 * same shape: a definition that carries a `w2` clause enables exactly the mechanisms whose terms it
 * states, so `county-town-2024-v2` founds with its charter, built stock, life course, skills,
 * partnerships, guarantees, presence services, durables, visitors, utilities, waste, fields, tax,
 * interrupt filter and attribute space on, without the operator assembling the flags by hand.
 *
 * Definitions without `w2` (v0, `county-town-2024-v1`, every historical town) select nothing, so
 * their manifests stay byte-identical. The journal group commit is an engine key, not definition
 * data, and stays an explicit operator switch.
 */
import type { TownDefinition } from '@aivilization/world';
import type { W2aFeatureKey } from './featureRegistry';

/** The keys a definition's `w2` clauses enable, in registry order. */
export function enabledW2aFeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly W2aFeatureKey[] {
  const w2 = definition?.w2;
  if (w2 === undefined) return [];
  const keys: W2aFeatureKey[] = [];
  const add = (key: W2aFeatureKey) => {
    if (!keys.includes(key)) keys.push(key);
  };
  add('attribute-space-v1');
  add('definition-audit-v3');
  add('charter-kernel-v1');
  add('built-stock-v1');
  add('life-course-v2');
  // By ROI, a g2 town's skill is work-proficiency-v1 (practice raises output and wage): no tiers,
  // exams or apprenticeships.
  if (w2.skillTiers !== undefined && definition?.gen2 === undefined) add('skill-tiers-v2');
  if (w2.partnership !== undefined) add('partnership-v1');
  if (w2.presenceService !== undefined) add('presence-service-v2');
  // Durables wear only a coordinate the attribute space defines; the two ship together.
  // living-needs-v2 (g2): durables wear through the final-consumption durable lots each resident
  // puts into use (one ledger of things in use); the parallel household-durables-v1 ledger is off.
  if (definition?.gen2?.needs === undefined) add('household-durables-v1');
  if (w2.visitors !== undefined && w2.visitors.length > 0) add('visitors-v1');
  if (w2.utilityNetwork !== undefined) add('utility-network-v1');
  if (w2.wasteStock !== undefined) add('waste-stock-v1');
  if (w2.environmentField !== undefined) add('environment-field-v1');
  if (w2.sectorTax !== undefined) add('sector-tax-v2');
  if (w2.interruptFilter !== undefined) add('interrupt-filter-v1');
  return keys;
}
