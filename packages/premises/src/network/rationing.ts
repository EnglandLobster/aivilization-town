/**
 * `utility-network-v1` shortage allocation (Track U, RFC §4 D11).
 *
 * Short supply is allocated only by the rule the definition published before the period. A
 * priority rule fills connections in its written order; a proportional rule (the empty priority
 * list, used for a peak overload) gives every connected account the same fraction, so an unmetered
 * household cannot shift its peak onto someone else. Integer units and a stable connection-id
 * tiebreak make the split replay-exactly and leave no unit unallocated.
 */

export type NetworkDemand = {
  readonly connectionId: string;
  /** Whole units requested in the period. */
  readonly requested: number;
  /** The account's priority label; a published priority list orders it. */
  readonly priorityKey: string;
};

export type NetworkAllocation = {
  readonly connectionId: string;
  readonly requested: number;
  readonly allocated: number;
  readonly unmet: number;
};

export type NetworkAllocationMode = 'normal' | 'priority' | 'proportional';

export type NetworkAllocationResult = {
  readonly mode: NetworkAllocationMode;
  readonly allocations: readonly NetworkAllocation[];
  readonly allocated: number;
  readonly unmet: number;
};

const isWhole = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

function assertDemands(demands: readonly NetworkDemand[]): void {
  const seen = new Set<string>();
  for (const demand of demands) {
    if (typeof demand.connectionId !== 'string' || demand.connectionId.trim().length === 0)
      throw new Error('invalid-network-allocation:connection');
    if (seen.has(demand.connectionId))
      throw new Error(`invalid-network-allocation:duplicate:${demand.connectionId}`);
    seen.add(demand.connectionId);
    if (!isWhole(demand.requested)) throw new Error('invalid-network-allocation:requested');
    if (typeof demand.priorityKey !== 'string' || demand.priorityKey.trim().length === 0)
      throw new Error('invalid-network-allocation:priority');
  }
}

function result(
  mode: NetworkAllocationMode,
  requests: readonly NetworkDemand[],
  allocatedById: ReadonlyMap<string, number>,
): NetworkAllocationResult {
  const allocations = requests.map((demand) => {
    const allocated = allocatedById.get(demand.connectionId) ?? 0;
    return {
      connectionId: demand.connectionId,
      requested: demand.requested,
      allocated,
      unmet: demand.requested - allocated,
    };
  });
  return {
    mode,
    allocations,
    allocated: allocations.reduce((sum, allocation) => sum + allocation.allocated, 0),
    unmet: allocations.reduce((sum, allocation) => sum + allocation.unmet, 0),
  };
}

/**
 * Allocate `available` whole units by a published priority order. Connections not named in the
 * order choose after the named ones, breaking ties by connection id so the result never depends on
 * object key order.
 */
export function allocateByPriority(
  available: number,
  demands: readonly NetworkDemand[],
  priorityOrder: readonly string[],
): NetworkAllocationResult {
  assertDemands(demands);
  if (!isWhole(available)) throw new Error('invalid-network-allocation:available');
  if (!priorityOrder.every((key) => typeof key === 'string' && key.trim().length > 0))
    throw new Error('invalid-network-allocation:priority-order');
  const rank = new Map(priorityOrder.map((key, index) => [key, index] as const));
  const ordered = [...demands].sort((left, right) => {
    const leftRank = rank.get(left.priorityKey) ?? priorityOrder.length;
    const rightRank = rank.get(right.priorityKey) ?? priorityOrder.length;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return left.connectionId < right.connectionId
      ? -1
      : left.connectionId > right.connectionId
        ? 1
        : 0;
  });
  let remaining = available;
  const allocated = new Map<string, number>();
  for (const demand of ordered) {
    const share = Math.min(demand.requested, remaining);
    allocated.set(demand.connectionId, share);
    remaining -= share;
  }
  return result('priority', demands, allocated);
}

/**
 * Every connected account takes the same proportional cut. Floor shares first, then the integer
 * remainder goes one unit at a time in connection-id order, so the sum is exactly `available` (or
 * exactly the total request when demand is lower).
 */
export function allocateProportionally(
  available: number,
  demands: readonly NetworkDemand[],
): NetworkAllocationResult {
  assertDemands(demands);
  if (!isWhole(available)) throw new Error('invalid-network-allocation:available');
  const totalRequested = demands.reduce((sum, demand) => sum + demand.requested, 0);
  if (totalRequested <= available) {
    const all = new Map(demands.map((demand) => [demand.connectionId, demand.requested] as const));
    return result('normal', demands, all);
  }
  const ordered = [...demands].sort((left, right) =>
    left.connectionId < right.connectionId ? -1 : left.connectionId > right.connectionId ? 1 : 0,
  );
  const allocated = new Map<string, number>();
  let assigned = 0;
  for (const demand of ordered) {
    const share = Math.floor((available * demand.requested) / totalRequested);
    allocated.set(demand.connectionId, share);
    assigned += share;
  }
  let remainder = available - assigned;
  for (const demand of ordered) {
    if (remainder === 0) break;
    const current = allocated.get(demand.connectionId) ?? 0;
    if (current >= demand.requested) continue;
    allocated.set(demand.connectionId, current + 1);
    remainder -= 1;
  }
  return result('proportional', demands, allocated);
}
