/**
 * `insolvency-procedure-v2`: the priority waterfall (RFC W3 §4 D5, invariant 4).
 *
 * Procedure costs come first (the administrator's fee, never above its cap), then the secured tier
 * up to what its own collateral realized (the shortfall joins the ordinary tier), then wages, tax,
 * ordinary and subordinated claims. A lower tier receives nothing until every higher tier is paid in
 * full; inside a tier, creditors share pro rata by the same exact cumulative integer allocation the
 * economy uses for budgets, so the lines always sum to the amount distributed. What remains after
 * every claim goes to the owners (liquidation) or back to the debtor (reorganization).
 *
 * Amounts are whole currency units; a fractional estate keeps its fraction in the residual.
 */
import {
  INSOLVENCY_PRIORITY_TIERS,
  INSOLVENCY_PROCEDURE_VERSION,
  type InsolvencyDistribution,
  type InsolvencyDistributionLine,
  type InsolvencyPriorityTier,
} from './contracts';

/** `floor(total × elapsed / duration)` exactly (the economy's cumulative unit allocation). */
function cumulative(total: number, elapsed: number, duration: number): number {
  return Number((BigInt(total) * BigInt(elapsed)) / BigInt(duration));
}
