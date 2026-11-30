export type PublicBudgetAllocation = {
  readonly service: string;
  readonly amountPerCadence: number;
};

export type PublicBudgetPolicy = {
  readonly policyVersion: string;
  readonly cadenceMs: number;
  readonly minimumTreasuryReserve: number;
  readonly allocations: readonly PublicBudgetAllocation[];
};

/**
 * resident-public-spending-v1: a town is founded with no public budget. Public money is spent only
 * by what residents decide: a budget they enact (`set-budget`, by vote or by an office that lists
 * it), which then runs every cadence until changed, or a one-off payment. The founding budget
 * allocates nothing; it exists so a first office act has a setting to return to when invalidated.
 */
export const RESIDENT_PUBLIC_SPENDING_POLICY = {
  version: 'resident-public-spending-v1',
  /** The founding budget's cadence and reserve; with no allocations they move nothing. */
  cadenceMs: 3_600_000,
  minimumTreasuryReserve: 0,
} as const;
/** The budget a town is founded with under resident-public-spending-v1: nothing is allocated. */
export function foundingPublicBudget(): PublicBudgetPolicy {
  return {
    policyVersion: RESIDENT_PUBLIC_SPENDING_POLICY.version,
    cadenceMs: RESIDENT_PUBLIC_SPENDING_POLICY.cadenceMs,
    minimumTreasuryReserve: RESIDENT_PUBLIC_SPENDING_POLICY.minimumTreasuryReserve,
    allocations: [],
  };
}

export type PublicBudgetDecision = {
  readonly service: string;
  readonly amount: number;
  readonly previousTreasury: number;
  readonly nextTreasury: number;
};

export function settlePublicBudget(input: {
  readonly treasury: number;
  readonly policy: PublicBudgetPolicy;
}): readonly PublicBudgetDecision[] {
  assertValidPublicBudgetPolicy(input.policy);
  assertNonNegativeFinite(input.treasury, 'treasury');
  let treasury = input.treasury;
  const decisions: PublicBudgetDecision[] = [];
  for (const allocation of input.policy.allocations) {
    const spendable = Math.max(0, treasury - input.policy.minimumTreasuryReserve);
    const amount = Math.min(allocation.amountPerCadence, spendable);
    if (amount <= 0) {
      continue;
    }
    decisions.push({
      service: allocation.service,
      amount,
      previousTreasury: treasury,
      nextTreasury: treasury - amount,
    });
    treasury -= amount;
  }
  return decisions;
}

export function assertValidPublicBudgetPolicy(policy: PublicBudgetPolicy): void {
  if (policy.policyVersion.trim().length === 0) {
    throw new Error('public budget policyVersion must not be empty');
  }
  if (!Number.isInteger(policy.cadenceMs) || policy.cadenceMs < 1) {
    throw new Error('public budget cadenceMs must be a positive integer');
  }
  assertNonNegativeFinite(policy.minimumTreasuryReserve, 'minimumTreasuryReserve');
  const services = new Set<string>();
  for (const allocation of policy.allocations) {
    if (allocation.service.trim().length === 0) {
      throw new Error('public budget service must not be empty');
    }
    if (services.has(allocation.service)) {
      throw new Error(`duplicate public budget service ${allocation.service}`);
    }
    services.add(allocation.service);
    assertNonNegativeFinite(allocation.amountPerCadence, `${allocation.service} amountPerCadence`);
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative finite`);
  }
}
