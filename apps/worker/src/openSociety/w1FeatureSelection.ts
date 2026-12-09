/**
 * Which W1 features a town definition explicitly carries. A pre-W1 definition has no `w1` part
 * and therefore selects nothing, so the default town's manifest, catalog and journal bytes are
 * unchanged. This module is the one mapping from definition clauses to registry keys; the runtime
 * never infers a feature from a good name or a tool call.
 */
import type { TownDefinition } from '@aivilization/world';
import { W1_FEATURE_KEYS, type W1FeatureKey } from './w1FeatureRegistry';

type W1Clauses = NonNullable<TownDefinition['w1']>;

const CLAUSE_KEYS: Readonly<
  Record<
    Exclude<keyof W1Clauses, 'dining' | 'openingBalanceSheet' | 'auditGate'>,
    readonly W1FeatureKey[]
  >
> = {
  production: ['production-process-v2'],
  capacity: ['premises-capacity-v2'],
  land: ['land-tenure-v1'],
  skills: ['skill-tiers-v1'],
  orders: ['standing-orders-v1'],
  credit: ['secured-credit-v1'],
  port: ['outside-port-v3'],
  transfers: ['enterprise-pnl-v1', 'household-ledger-v1'],
  sectorTax: ['sector-tax-v1'],
};

/** The registry keys a definition explicitly carries, in registry order. */
export function enabledW1FeaturesOfDefinition(
  definition: Pick<TownDefinition, 'w1'>,
): W1FeatureKey[] {
  if (definition.w1 === undefined) return [];
  const selected = new Set<W1FeatureKey>();
  for (const [clause, keys] of Object.entries(CLAUSE_KEYS))
    if (definition.w1[clause as keyof typeof CLAUSE_KEYS] !== undefined)
      for (const key of keys) selected.add(key);
  if (definition.w1.dining !== undefined) selected.add('standing-orders-v1');
  return W1_FEATURE_KEYS.filter((key) => selected.has(key));
}
