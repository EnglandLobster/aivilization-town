/**
 * Block Ⅱ's `metro-town-2024-v4` clause: multi-branch enterprises (stock held by location from the
 * second branch; RFC W4 D12) with the opening chains of the scale table.
 *
 * Owned by block Ⅱ. `METRO_V4_BRANCHES` stays `undefined` while the Wave 0 skeleton seam pins the
 * metro profile with every W4 key off; the filled clause is `metroV4BranchesClause`.
 */
import type { W4MetroTerms } from '@aivilization/world';
import type { MetroV4OpeningSector } from '../calibration/openingSector';

export const METRO_V4_BRANCHES: Pick<W4MetroTerms, 'branches'> | undefined = undefined;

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
