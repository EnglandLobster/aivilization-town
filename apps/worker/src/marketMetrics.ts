import { w3PropertyHeldMoney } from '@aivilization/world';
import { residentStudyEscrowBalance } from '@aivilization/world';
import { logisticsBountyEscrowBalance } from '@aivilization/society';
import { publicLaborEscrowBalance } from '@aivilization/society';
import { estateCashBalance } from '@aivilization/economy';
import { commerceEscrowBalance } from '@aivilization/commerce';
import {
  calculateGiniCoefficient,
  calculateNetWorth,
  getSpotPrice,
  type AmmPool,
} from '@aivilization/economy';
import {
  deriveEducationLevel,
  EDUCATION_SYSTEM_MAX_LEVEL,
  type EducationSystemPolicy,
} from '@aivilization/society';
import {
  totalDeposits,
  type EconomicCompositionRecordedPayload,
  type WorldAgentState,
  type WorldProjection,
} from '@aivilization/world';

/**
 * A read-only pool override lets the metrics be derived from the unified
 * authority pools while the recorded events are still appended to and applied
 * against the partition stream. Without an override the metrics read the
 * projection's own pools, preserving legacy single-partition behavior.
 */
export type MarketMetricsPoolOverride = {
  readonly marketPools: Readonly<Record<string, AmmPool>>;
};

/**
 * Economic-composition observation derived from the current (post-settlement)
 * projection. Pool-side fields read the override pools when the unified
 * authority owns the market, for the same reason the price index does;
 * agent/enterprise/treasury/bank fields always read the partition projection,
 * which is their authoritative state. Agent net worth values inventory at one
 * town-wide spot price per commodity (regional reserves summed, matching the
 * price index's liquidity weighting).
 */
export function createEconomicCompositionPayload(input: {
  readonly projection: WorldProjection;
  readonly recordedAt: number;
  readonly marketOverride?: MarketMetricsPoolOverride;
  /**
   * Enabled education-system policy; when present the payload records the
   * per-level agent headcount (`educationDistribution`). Agents without a
   * durable `educationLevel` fall back to deriving the level from
   * `educationScore` via the policy thresholds (E1 fallback semantics).
   */
  readonly educationSystemPolicy?: EducationSystemPolicy;
}): EconomicCompositionRecordedPayload {
  const projection = input.projection;
  const pools = Object.values(input.marketOverride?.marketPools ?? projection.marketPools);
  const agents = Object.values(projection.agents);
  const enterprises = Object.values(projection.enterprises);
  const valuationPools = aggregatePoolsByCommodity(pools);
  const bank = projection.bank;
  const educationSystemPolicy = input.educationSystemPolicy;
  return {
    recordedAt: input.recordedAt,
    moneySupply: projection.moneySupply,
    composition: {
      agents: agents.reduce((total, agent) => total + agent.balance, 0),
      enterprises: enterprises.reduce((total, enterprise) => total + enterprise.balance, 0),
      treasury: projection.treasury ?? 0,
      bank: bank?.balance ?? 0,
      ...(projection.residentExits
        ? { estates: estateCashBalance(projection.residentExits.cash) }
        : {}),
      publicServices: Object.values(projection.publicBudget?.serviceBalances ?? {}).reduce(
        (total, balance) => total + balance,
        (projection.residentCommerce ? commerceEscrowBalance(projection.residentCommerce) : 0) +
          logisticsBountyEscrowBalance(projection.residentLogistics) +
          residentStudyEscrowBalance(projection.residentStudy) +
          publicLaborEscrowBalance(projection.publicLabor?.process) +
          w3PropertyHeldMoney(projection),
      ),
      ammPoolCurrency: pools.reduce((total, pool) => total + pool.currencyReserve, 0),
      ammPoolCommodityValue: pools.reduce(
        (total, pool) => total + pool.commodityReserve * getSpotPrice(pool),
        0,
      ),
      externalNetInflow: projection.externalMarket?.currencyReserveNetImports ?? 0,
    },
    enterprises: {
      total: enterprises.length,
      active: enterprises.filter((enterprise) => enterprise.status === 'active').length,
      insolvent: enterprises.filter((enterprise) => enterprise.status === 'insolvent').length,
      bankruptTotal: projection.bankruptEnterpriseTotal ?? 0,
    },
    gini: calculateGiniCoefficient(
      agents.map((agent) =>
        calculateNetWorth({
          currencyBalance: agent.balance,
          inventory: agent.inventory,
          pools: valuationPools,
        }),
      ),
    ),
    deposits: bank === undefined ? 0 : totalDeposits(bank),
    loansOutstanding:
      bank === undefined
        ? 0
        : Object.values(bank.loans)
            .filter((loan) => loan.status === 'active')
            .reduce((total, loan) => total + loan.principal + loan.accruedInterest, 0),
    ...(educationSystemPolicy === undefined || !educationSystemPolicy.enabled
      ? {}
      : {
          educationDistribution: countAgentsByEducationLevel(agents, educationSystemPolicy),
        }),
    ...(projection.renewableResources === undefined && projection.survivalOutcomes === undefined
      ? {}
      : {
          survival: {
            livingAgents: agents.length,
            deathsByCause: { ...projection.survivalOutcomes?.deathsByCause },
            emigrated: projection.survivalOutcomes?.emigrated ?? 0,
            resources: Object.entries(projection.renewableResources ?? {})
              .flatMap(([regionId, resources]) =>
                Object.values(resources).map((resource) => ({
                  regionId,
                  commodityName: resource.commodityName,
                  stock: resource.stock,
                  carryingCapacity: resource.carryingCapacity,
                  stockRatio: resource.stock / resource.carryingCapacity,
                  cumulativeExtracted:
                    projection.resourceFlowMetrics?.cumulativeExtractedByCommodity[
                      resource.commodityName
                    ] ?? 0,
                  scarcityRejections:
                    projection.resourceFlowMetrics?.scarcityRejectionsByCommodity[
                      resource.commodityName
                    ] ?? 0,
                })),
              )
              .sort(
                (left, right) =>
                  left.regionId.localeCompare(right.regionId) ||
                  left.commodityName.localeCompare(right.commodityName),
              ),
          },
        }),
  };
}

/**
 * Agent headcount per discrete education level ('0'..'5'). Agents without a
 * durable `educationLevel` (legacy registrations) derive it from
 * `educationScore` via the policy thresholds, matching the fallback used by
 * the study/recruitment handlers and the decision context.
 */
function countAgentsByEducationLevel(
  agents: readonly WorldAgentState[],
  policy: EducationSystemPolicy,
): Record<string, number> {
  const distribution: Record<string, number> = {};
  for (let level = 0; level <= EDUCATION_SYSTEM_MAX_LEVEL; level += 1) {
    distribution[String(level)] = 0;
  }
  for (const agent of agents) {
    const level = agent.educationLevel ?? deriveEducationLevel(agent.educationScore, policy);
    distribution[String(level)] = (distribution[String(level)] ?? 0) + 1;
  }
  return distribution;
}

function groupPoolsByCommodity(pools: readonly AmmPool[]): Map<string, AmmPool[]> {
  const grouped = new Map<string, AmmPool[]>();
  for (const pool of pools) {
    const commodityPools = grouped.get(pool.commodity) ?? [];
    commodityPools.push(pool);
    grouped.set(pool.commodity, commodityPools);
  }
  return grouped;
}

/**
 * One virtual town-wide pool per commodity (regional reserves summed) so
 * inventory valuation sees a single spot price per commodity instead of
 * double-counting regional pools.
 */
function aggregatePoolsByCommodity(pools: readonly AmmPool[]): AmmPool[] {
  return [...groupPoolsByCommodity(pools).entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([commodity, commodityPools]) => ({
      commodity,
      commodityReserve: commodityPools.reduce((total, pool) => total + pool.commodityReserve, 0),
      currencyReserve: commodityPools.reduce((total, pool) => total + pool.currencyReserve, 0),
    }));
}
