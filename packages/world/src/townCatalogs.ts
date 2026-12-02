import type { GoodsCatalog } from '@aivilization/economy';
import type { OccupationCatalog, PublicTermsCatalogs } from '@aivilization/society';
import type { WorldCommandPolicies } from './agentActions';

/**
 * The town's catalogs travel on `WorldCommandPolicies`. A decision that needs one and finds it
 * absent fails closed: no code catalog (v0 or empty) stands in for the town's own. Event appliers
 * never call these.
 */
export function requireOccupationCatalog(
  policies: Pick<WorldCommandPolicies, 'occupations'>,
): OccupationCatalog {
  if (!policies.occupations) throw Error('occupation-catalog-required');
  return policies.occupations;
}
export function requireGoodsCatalog(policies: Pick<WorldCommandPolicies, 'goods'>): GoodsCatalog {
  if (!policies.goods) throw Error('goods-catalog-required');
  return policies.goods;
}
export function requirePublicTermsCatalogs(
  policies: Pick<WorldCommandPolicies, 'occupations' | 'goods'>,
): PublicTermsCatalogs {
  return { occupations: requireOccupationCatalog(policies), goods: requireGoodsCatalog(policies) };
}
/** Both catalogs a decision about public terms needs, when the policies carry them. */
export function publicTermsCatalogsOf(
  policies: Pick<WorldCommandPolicies, 'occupations' | 'goods'>,
): PublicTermsCatalogs | undefined {
  return policies.occupations && policies.goods
    ? { occupations: policies.occupations, goods: policies.goods }
    : undefined;
}
