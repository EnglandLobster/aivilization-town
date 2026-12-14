import type {
  ExternalMarketLiquidityPolicy,
  ExternalTradePolicy,
  ExternalTradePolicyV2,
  GoodsCatalog,
  ProductionEfficiencyPolicy,
  ProductionRecipeOverride,
} from '@aivilization/economy';
import type { UseSpaceConfig } from '@aivilization/industry';
import type { IndustryFactoryPolicy } from './industryFactoryModel';
import type { EnterprisePolicy } from '@aivilization/enterprise';
import type {
  ConsumptionPolicy,
  LifestylePolicy,
  PublicBudgetPolicy,
  TaxPolicy,
} from '@aivilization/society';

/** Policy port owned by the economic application boundary in world. */
export type WorldEconomicPolicies = {
  /**
   * The town's goods catalog (goods and recipes). Data of the town definition, not a mechanism
   * parameter: it is not part of the recorded `worldPolicies`. Omitted makes nothing producible.
   */
  readonly goods?: GoodsCatalog;
  /** use-space-v1 (g2): the profiles and conversion policy for eating and final consumption. */
  readonly useSpace?: UseSpaceConfig;
  /** factory-lines-v1 (g2): the town's industry methods, depth policy and capacity facilities. */
  readonly industryFactory?: IndustryFactoryPolicy;
  readonly production?: {
    readonly recipeOverrides?: readonly ProductionRecipeOverride[];
    readonly efficiency?: ProductionEfficiencyPolicy;
  };
  readonly tradeActivity?: {
    readonly durationSeconds: number;
  };
  readonly regionalMarkets?: {
    readonly enabled: boolean;
  };
  readonly tax?: TaxPolicy;
  readonly lifestyle?: LifestylePolicy;
  readonly consumption?: ConsumptionPolicy;
  readonly externalMarket?: ExternalMarketLiquidityPolicy;
  /**
   * Optional external-trade policy (town ↔ external sector import/export).
   * When present, AgentExportCommodity/AgentImportCommodity settle against the
   * trader's regional spot price adjusted by the rolling net-export balance,
   * and AdvanceSimulationTime decays the balances once per cadence. Omitted
   * rejects both commands and keeps the world external-trade-free,
   * byte-for-byte.
   */
  readonly externalTrade?: ExternalTradePolicy | ExternalTradePolicyV2;
  readonly publicBudget?: PublicBudgetPolicy;
  readonly enterprise?: EnterprisePolicy;
};
