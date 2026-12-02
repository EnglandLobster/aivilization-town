import { validateExternalTradePolicy, type ExternalTradePolicy } from './externalTrade';
import { assertGoodsCatalog, type GoodsCatalog } from './goods';
import {
  assertValidExternalMarketLiquidityPolicy,
  type ExternalMarketLiquidityPolicy,
} from './liquidity';
import { productionEfficiencyPolicyError, type ProductionEfficiencyPolicy } from './production';

/** Production-efficiency terms as a town states them: every factor given, with its provenance. */
export type ProductionEfficiencyTerms = Required<ProductionEfficiencyPolicy> & {
  readonly source: string;
};

/**
 * The economy part of a town definition: what goods the town has and how they are made, how
 * production efficiency is calibrated, and how the town trades with the outside.
 */
export type EconomyTerms = {
  readonly goods: GoodsCatalog;
  readonly productionEfficiency: ProductionEfficiencyTerms;
  /** Import/export pricing against the outside (rolling net-export balance). */
  readonly externalTrade: ExternalTradePolicy;
  /** Reserve floors and ceilings the outside keeps in the town's market pools. */
  readonly externalMarket: ExternalMarketLiquidityPolicy;
};

/** Throws `invalid-economy-terms:<detail>` (or the goods catalog's own error). */
export function assertEconomyTerms(terms: EconomyTerms): void {
  assertGoodsCatalog(terms.goods);
  const efficiencyError = productionEfficiencyPolicyError(terms.productionEfficiency);
  if (efficiencyError !== undefined)
    throw new Error(`invalid-economy-terms:production-efficiency:${efficiencyError}`);
  if (typeof terms.productionEfficiency.source !== 'string')
    throw new Error('invalid-economy-terms:production-efficiency:source');
  validateExternalTradePolicy(terms.externalTrade);
  assertValidExternalMarketLiquidityPolicy(terms.externalMarket);
}
