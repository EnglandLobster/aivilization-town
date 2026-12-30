/**
 * `utility-network-v1` period settlement (Track U, RFC §4 D11).
 *
 * A network good cannot be stored: within one period `produced + purchased` must equal
 * `used + loss`. The dispatch below computes the exact integers: capacity after condition, the
 * published rationing rule when demand exceeds what the network plus the outside fallback can
 * deliver, the technical loss, the local production actually dispatched and the outside units
 * bought as the high-price boundary fallback. Nothing is provisioned beyond the period's use.
 *
 * `loss` is `ceil(used × lossRate)`, so the supply identity is exact rather than a rounded residual.
 * Local production is dispatched before the outside fallback; outside purchases never exceed the
 * caller's limit, and if even that cannot meet demand the published rule allocates the shortfall.
 */
import { roundCents } from '@aivilization/economy';
import { networkCarrierOf, networkRationingRuleOf, networkTariffOf } from './law';
import {
  allocateByPriority,
  allocateProportionally,
  type NetworkAllocation,
  type NetworkAllocationMode,
  type NetworkDemand,
} from './rationing';
import { networkCapacityAt, type UtilityNetworkLedger } from './state';

export const NETWORK_SETTLEMENT_VERSION = 'utility-period-settlement-v1' as const;

export type NetworkPeriodInput = {
  readonly carrier: string;
  readonly periodStart: number;
  readonly periodEnd: number;
  /** Units the town's own generation/abstraction delivered to the network this period. */
  readonly localProduction: number;
  /** Units the outside port may sell this period at the high fallback price. */
  readonly outsideLimit: number;
  readonly demands: readonly NetworkDemand[];
};

export type NetworkPeriodPlan = {
  readonly version: typeof NETWORK_SETTLEMENT_VERSION;
  readonly carrier: string;
  readonly periodStart: number;
  readonly periodEnd: number;
  readonly mode: NetworkAllocationMode;
  readonly ruleId?: string;
  readonly allocations: readonly NetworkAllocation[];
  readonly produced: number;
  readonly purchased: number;
  readonly used: number;
  readonly loss: number;
  readonly outsideCost: number;
  readonly capacity: number;
};

const isWhole = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

function assertInput(input: NetworkPeriodInput): void {
  if (typeof input.carrier !== 'string' || input.carrier.trim().length === 0)
    throw new Error('invalid-network-period:carrier');
  if (
    !Number.isSafeInteger(input.periodStart) ||
    !Number.isSafeInteger(input.periodEnd) ||
    input.periodStart < 0 ||
    input.periodEnd <= input.periodStart
  )
    throw new Error('invalid-network-period:range');
  if (!isWhole(input.localProduction) || !isWhole(input.outsideLimit))
    throw new Error('invalid-network-period:supply');
}

/** One period's exact plan; no ledger is changed here. */
export function planNetworkPeriod(
  ledger: UtilityNetworkLedger,
  input: NetworkPeriodInput,
): NetworkPeriodPlan {
  assertInput(input);
  const law = ledger.law;
  const carrier = networkCarrierOf(law.terms, input.carrier);
  const tariff = networkTariffOf(law, input.carrier);
  if (carrier === undefined || tariff === undefined)
    throw new Error(`invalid-network-period:unknown-carrier:${input.carrier}`);

  const capacity = networkCapacityAt(ledger, input.carrier, input.periodEnd);
  const maxSupply = input.localProduction + input.outsideLimit;
  const maxUsable = maxSupply - Math.ceil(maxSupply * carrier.lossRate);
  const totalRequested = input.demands.reduce((sum, demand) => sum + demand.requested, 0);
  const usable = Math.min(totalRequested, capacity, Math.max(0, maxUsable));

  let mode: NetworkAllocationMode = 'normal';
  let ruleId: string | undefined;
  let allocations: readonly NetworkAllocation[];
  if (usable >= totalRequested) {
    allocations = input.demands.map((demand) => ({
      connectionId: demand.connectionId,
      requested: demand.requested,
      allocated: demand.requested,
      unmet: 0,
    }));
  } else {
    const rule = networkRationingRuleOf(law.terms, input.carrier);
    if (rule === undefined) throw new Error('invalid-network-period:no-published-rule');
    if (rule.publishedAt > input.periodStart)
      throw new Error('invalid-network-period:rule-not-yet-public');
    ruleId = rule.ruleId;
    if (rule.priorityOrder.length === 0) {
      const allocated = allocateProportionally(usable, input.demands);
      allocations = allocated.allocations;
      mode = 'proportional';
    } else {
      const allocated = allocateByPriority(usable, input.demands, rule.priorityOrder);
      allocations = allocated.allocations;
      mode = 'priority';
    }
  }

  const used = allocations.reduce((sum, allocation) => sum + allocation.allocated, 0);
  const loss = Math.ceil(used * carrier.lossRate);
  const supplyNeeded = used + loss;
  const produced = Math.min(input.localProduction, supplyNeeded);
  const purchased = supplyNeeded - produced;
  if (purchased > input.outsideLimit)
    throw new Error('invalid-network-period:outside-limit-exceeded');
  const outsideCost = purchased * tariff.outsideUnitPrice;

  return {
    version: NETWORK_SETTLEMENT_VERSION,
    carrier: input.carrier,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    mode,
    ...(ruleId === undefined ? {} : { ruleId }),
    allocations,
    produced,
    purchased,
    used,
    loss,
    outsideCost,
    capacity,
  };
}

/** One connection's bill for the period: metered usage times the unit price, or the flat price. */
export type NetworkBillDraft = {
  readonly connectionId: string;
  readonly carrier: string;
  readonly mode: 'metered' | 'flat-rate';
  readonly quantity: number;
  readonly amount: number;
};

/** Bills by the meters at the supplier's price for a unit, and at the published flat price. */
export function networkBillsFor(
  ledger: UtilityNetworkLedger,
  plan: NetworkPeriodPlan,
  meteredUnitPrice: number,
): readonly NetworkBillDraft[] {
  const tariff = networkTariffOf(ledger.law, plan.carrier);
  if (tariff === undefined) throw new Error('invalid-network-period:unknown-carrier');
  const drafts: NetworkBillDraft[] = [];
  for (const connection of Object.values(ledger.connections)) {
    if (connection.carrier !== plan.carrier || connection.activeAt === undefined) continue;
    if (connection.mode === 'metered') {
      const meterId = connection.meterId;
      const meter = meterId === undefined ? undefined : ledger.meters[meterId];
      if (meter === undefined) throw new Error('invalid-network-billing:metered-without-meter');
      const quantity = meter.lastReading - (meter.lastBilledReading ?? 0);
      if (quantity < 0) throw new Error('invalid-network-billing:meter-reading-falls');
      drafts.push({
        connectionId: connection.connectionId,
        carrier: connection.carrier,
        mode: connection.mode,
        quantity,
        amount: roundCents(quantity * meteredUnitPrice),
      });
    } else {
      drafts.push({
        connectionId: connection.connectionId,
        carrier: connection.carrier,
        mode: connection.mode,
        quantity: 0,
        amount: tariff.flatMonthlyPrice,
      });
    }
  }
  return drafts;
}

/**
 * Coarse daily household utility usage over one billing period (whole units).
 *
 * Scales strictly with home size (`homeSizeTier >= 1`) and living occupant count without modeling
 * individual appliances or hourly load curves. A vacant home (`livingOccupants <= 0`) uses 0.
 */
export function householdUtilityPeriodUsage(input: {
  readonly baseDailyPerSize: number;
  readonly perOccupantDaily: number;
  readonly homeSizeTier: number;
  readonly livingOccupants: number;
  readonly periodDays: number;
}): number {
  if (
    !Number.isFinite(input.baseDailyPerSize) ||
    input.baseDailyPerSize < 0 ||
    !Number.isFinite(input.perOccupantDaily) ||
    input.perOccupantDaily < 0
  ) {
    throw new Error('invalid-household-utility-usage:rate');
  }
  if (!Number.isFinite(input.livingOccupants) || input.livingOccupants <= 0) return 0;
  if (!Number.isFinite(input.periodDays) || input.periodDays <= 0) return 0;
  const size = Math.max(1, Math.floor(input.homeSizeTier));
  const occupants = Math.floor(input.livingOccupants);
  const daily = input.baseDailyPerSize * size + input.perOccupantDaily * occupants;
  if (daily <= 0) return 0;
  return Math.max(1, Math.round(daily * input.periodDays));
}
