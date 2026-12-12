export * from './amm';
export * from './accounting';
// money-cents-v1 lives in sim-core so every package can read it; the economy re-exports it.
export {
  MONEY_UNIT,
  allocateCents,
  assertCents,
  ceilCents,
  floorCents,
  formatYuan,
  isCents,
  roundCents,
  yuanForDisplay,
  type MoneyUnit,
} from '@aivilization/sim-core';
export * from './boundary';
export * from './externalTrade';
export * from './gini';
export * from './goods';
export * from './inventory';
export * from './inventoryRequest';
export * from './liquidity';
export * from './priceIndex';
export * from './production';
export * from './productionChain';
export * from './renewableResources';
export * from './valuation';
export * from './twap';

export type EconomyModuleStatus = {
  readonly packageName: '@aivilization/economy';
  readonly owns: 'commodities-production-markets';
};
export * from './commonAccountModel';
export * from './commonAccounts';
export * from './definitionTransfers';

export * from './cumulativeAllocation';
export * from './definitionAudit';

export * from './estateCashModel';
export * from './estateCash';
export * from './outsideTrader';
export * from './outsideFees';
export * from './outsidePortV3';
export * from './outsidePortV3Execution';
export * from './definitionTransfersExecution';
export * from './definitionAuditV2';
export * from './sectorTax';
export * from './sectorTaxV1';
export * from './townTerms';
export * from './attributeSpace';
export * from './attributes';
export * from './sectorTaxV2';
export * from './sectorTaxV2Execution';
export * from './balanceOfPaymentsV2';
export * from './pensionSchedules';

export * from './utilityBilling';

// W2b Wave 0 contracts (RFC W2b §7): statistics, external insurance, BoP v3, regenerating stock.
export * from './statistics/publicStatistics';
export * from './statistics/accumulator';
export * from './statistics/publication';
export * from './insurance/outsideInsurance';
export * from './insurance/pricing';
export * from './insurance/audit';
export * from './balanceOfPaymentsV3';
export * from './regeneratingStockV1';

// W3 Wave 0 contracts: custody in circulation, the outside public-debt rate law, district series
// and the composite hedonic reading with T11/T12.
export * from './custody';
// W3 block Ⅰ: custody money readings and the outside public-debt rate law.
export * from './custodyMoney';
export * from './custodyDebtRate';
export * from './districtSeries';
export * from './compositePricing';
export * from './compositePricingAudit';

// W4 Wave 0: one barrel per block (RFC W4 §6 S17). Blocks add exports only to their own barrel.
export * from './w4Banking';
export * from './w4Metro';

// W5 Wave 0 contracts (block Ⅰ): civilization custody, conservation and BoP v5 (types only).
export * from './interTown/contracts';
export * from './balanceOfPaymentsV5';
