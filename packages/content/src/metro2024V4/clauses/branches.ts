/**
 * Block Ⅱ's `metro-town-2024-v4` clause: multi-branch enterprises (stock held by location from the
 * second branch; RFC W4 D12) with the opening chains of the scale table.
 *
 * Owned by block Ⅱ; W4.F mounted `metroV4BranchesClause` in the canonical definition.
 */
import type { W4MetroTerms } from '@aivilization/world';
import type { MetroV4OpeningSector } from '../calibration/openingSector';

export function metroV4BranchesClause(
  sector: MetroV4OpeningSector,
): Pick<W4MetroTerms, 'branches'> {
  return {
    branches: {
      version: 'multi-branch-enterprise-v1',
      locatedStockFromBranches: 2,
      // An engineering bound on one network's index, not a business limit: no format whitelist.
      maximumBranches: 64,
      openingNetworks: sector.networks,
    },
  };
}
