import { validateExternalTradePolicy, type ExternalTradePolicy } from './externalTrade';
import { assertGoodsCatalog, type GoodsCatalog } from './goods';
import {
  assertValidExternalMarketLiquidityPolicy,
  type ExternalMarketLiquidityPolicy,
} from './liquidity';
import { validatePriceIndexWinsorPolicy, type PriceIndexWinsorPolicy } from './priceIndex';
import { validateTwapPolicy, type TwapPolicy } from './twap';

/**
 * The economy part of a town definition: what goods the town has and how they are made, and how the
 * town trades with the outside.
 */
export type EconomyTerms = {
  readonly goods: GoodsCatalog;
  /** Import/export pricing against the outside (anchored, path-priced). */
  readonly externalTrade: ExternalTradePolicy;
  /** Reserve floors and ceilings the outside keeps in the town's market pools. */
  readonly externalMarket: ExternalMarketLiquidityPolicy;
  /**
   * The market's time-weighted price observer (amm-twap-v1): checkpoint spacing, ring size and the
   * default window. Used only by a town that enables the observer; absent there, the repository
   * baseline applies.
   */
  readonly twap?: TwapPolicy;
  /** The price index's bounds per commodity (price-index-winsorized-v1); as for `twap`. */
  readonly priceIndexWinsor?: PriceIndexWinsorPolicy;
};

/** Throws `invalid-economy-terms:<detail>` (or the goods catalog's own error). */
export function assertEconomyTerms(terms: EconomyTerms): void {
  if (terms.twap !== undefined) {
    try {
      validateTwapPolicy(terms.twap);
    } catch {
      throw new Error('invalid-economy-terms:twap');
    }
  }
  if (terms.priceIndexWinsor !== undefined) {
    try {
      validatePriceIndexWinsorPolicy(terms.priceIndexWinsor);
    } catch {
      throw new Error('invalid-economy-terms:price-index-winsor');
    }
  }
  assertGoodsCatalog(terms.goods);
  validateExternalTradePolicy(terms.externalTrade);
  assertValidExternalMarketLiquidityPolicy(terms.externalMarket);
}
