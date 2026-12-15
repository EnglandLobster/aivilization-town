/**
 * W5 block Ⅰ's founding slice (RFC W5 §6 S8). `foundCivWorldSlices` calls this once for a
 * federated town. A town that also trades (`inter-town-trade-v1`) is founded with an empty
 * `interTownTrade` sidecar: no offer, no contract, no receipt, no freight used. A federated town that
 * does not trade, and every unfederated town, keeps the same world object.
 */
import {
  foundInterTownTradeState,
  writeInterTownTradeState,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import type { W5FeatureKey } from '../featureRegistry';

export function foundFederationWorldSlice(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W5FeatureKey[],
): WorldProjection {
  const federation = definition.civ?.trade?.federation;
  if (federation === undefined) return world;
  if (enabled.includes('inter-town-trade-v2'))
    return writeInterTownTradeState(
      world,
      foundInterTownTradeState(federation, 'inter-town-trade-state-v2'),
    );
  if (!enabled.includes('inter-town-trade-v1')) return world;
  return writeInterTownTradeState(world, foundInterTownTradeState(federation));
}
