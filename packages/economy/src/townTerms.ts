import {
  isExternalTradePolicyV2,
  validateExternalTradePolicy,
  validateExternalTradePolicyV2,
  type ExternalTradePolicy,
  type ExternalTradePolicyV2,
} from './externalTrade';
import { assertGoodsCatalog, type GoodsCatalog } from './goods';
import {
  assertValidExternalMarketLiquidityPolicy,
  type ExternalMarketLiquidityPolicy,
} from './liquidity';
import { assertOutsideTraderPolicy, type OutsideTraderPolicy } from './outsideTrader';
import { assertOutsideDirectionalFeePolicy, type OutsideDirectionalFeePolicy } from './outsideFees';
import { productionEfficiencyPolicyError, type ProductionEfficiencyPolicy } from './production';
import { validatePriceIndexWinsorPolicy, type PriceIndexWinsorPolicy } from './priceIndex';
import { validateTwapPolicy, type TwapPolicy } from './twap';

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
  /** v1 by default; a definition may name external-trade-v2 (anchored, path-priced). */
  readonly externalTrade: ExternalTradePolicy | ExternalTradePolicyV2;
  /** Reserve floors and ceilings the outside keeps in the town's market pools. */
  readonly externalMarket: ExternalMarketLiquidityPolicy;
  /**
   * The outside as a costly trader that moves on its own (outside-market-trader-v1): its spread,
   * daily reversion, value-added premium and shocks. Absent: a town of this definition cannot
   * enable the outside trader.
   */
  readonly outsideTrader?: OutsideTraderPolicy;
  /**
   * outside-directional-fee-v1: the outside's spread rises with deviation from its reference and
   * shrinks toward the band when a trade corrects it. Requires `outsideTrader` to be v2.
   */
  readonly outsideDirectionalFee?: OutsideDirectionalFeePolicy;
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
  if (terms.outsideTrader !== undefined) {
    try {
      assertOutsideTraderPolicy(terms.outsideTrader);
    } catch {
      throw new Error('invalid-economy-terms:outside-trader');
    }
  }
  if (terms.outsideDirectionalFee !== undefined) {
    if (terms.outsideTrader === undefined)
      throw new Error('invalid-economy-terms:outside-directional-fee');
    try {
      assertOutsideDirectionalFeePolicy(terms.outsideDirectionalFee, terms.outsideTrader);
    } catch {
      throw new Error('invalid-economy-terms:outside-directional-fee');
    }
  }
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
  const efficiencyError = productionEfficiencyPolicyError(terms.productionEfficiency);
  if (efficiencyError !== undefined)
    throw new Error(`invalid-economy-terms:production-efficiency:${efficiencyError}`);
  if (typeof terms.productionEfficiency.source !== 'string')
    throw new Error('invalid-economy-terms:production-efficiency:source');
  if (isExternalTradePolicyV2(terms.externalTrade))
    validateExternalTradePolicyV2(terms.externalTrade);
  else validateExternalTradePolicy(terms.externalTrade);
  assertValidExternalMarketLiquidityPolicy(terms.externalMarket);
}
