import { asAgentId, type AgentId } from '@aivilization/sim-core';
import type { EnterpriseManagementOperation } from './control';
import type { EnterpriseOperatingPolicy, EnterpriseState } from './model';

/**
 * Daily enterprise management operations delegated to appointed store managers (`delegated-managers-v1`).
 * Explicitly excludes `close`, `layoff`, `resource-control`, `activate-capital`, and dividends.
 */
export const DELEGATED_MANAGER_OPERATIONS: ReadonlySet<EnterpriseManagementOperation> = new Set([
  'trade',
  'produce',
  'post-job',
]);

/** Audit entry recorded whenever a delegated manager performs an operating action on behalf of the owner. */
export type DelegatedManagerActionEntry = {
  readonly at: number;
  readonly actorId: string;
  readonly action: string;
  readonly detail: string;
};

/**
 * Active delegated managers configured on an enterprise's operating policy.
 * Always intersected with current `employeeAgentIds` and excludes the owner so a laid-off
 * or departed employee loses delegated authority immediately with zero dangling privileges.
 */
export function activeDelegatedManagerIds(
  enterprise: Pick<EnterpriseState, 'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy'>,
): readonly AgentId[] {
  const configured = enterprise.operatingPolicy?.managerIds;
  if (configured === undefined || configured.length === 0) return [];
  const activeEmployees = new Set<string>(enterprise.employeeAgentIds);
  const owner = String(enterprise.ownerAgentId);
  return [...new Set(configured.map((id) => String(id)))]
    .filter((id) => id !== owner && activeEmployees.has(id))
    .sort((left, right) => left.localeCompare(right, 'en'))
    .map((id) => asAgentId(id));
}

/** True when `actorId` is an active employee currently holding delegated manager authority. */
export function isDelegatedManager(
  enterprise: Pick<EnterpriseState, 'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy'>,
  actorId: string,
): boolean {
  if (actorId === String(enterprise.ownerAgentId)) return false;
  return activeDelegatedManagerIds(enterprise).some((id) => String(id) === actorId);
}

/** True when `actorId` is the enterprise owner or an active delegated manager. */
export function isEnterpriseOwnerOrManager(
  enterprise: Pick<EnterpriseState, 'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy'>,
  actorId: string,
): boolean {
  return actorId === String(enterprise.ownerAgentId) || isDelegatedManager(enterprise, actorId);
}

/**
 * Resolve an honest human-readable role title for a resident at an enterprise.
 * Retail/hospitality firms carry `occupationName: '店主'` historically, so hired staff must be
 * labeled `'店员'` (or `'店长'` when holding delegated management authority, `'股东'` for minority
 * equity holders) rather than mislabeling non-owners as `'店主'`.
 */
export function enterpriseRoleLabel(
  enterprise: Pick<
    EnterpriseState,
    'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy' | 'ownershipShares'
  >,
  actorId: string,
  rawOccupation: string,
): string {
  const trimmed = rawOccupation.trim();
  if (trimmed !== '店主') return trimmed || '雇员';
  if (String(enterprise.ownerAgentId) === actorId) return '店主';
  const share = enterprise.ownershipShares?.[actorId];
  if (typeof share === 'number' && share > 0) return '股东';
  if (isDelegatedManager(enterprise, actorId)) return '店长';
  return '店员';
}

export type PieceworkBonusQuote = {
  readonly rawBonusCents: number;
  readonly payableBonusCents: number;
  readonly bpsBonusCents: number;
  readonly batchBonusCents: number;
  readonly cashInsufficient: boolean;
};

/**
 * Pure piecework / output bonus calculation for a completed production batch or work shift.
 * When the enterprise has sufficient cash, the full integer-cent bonus is payable; otherwise
 * `payableBonusCents` is `0` and `cashInsufficient` is `true` so balances never go negative.
 */
export function evaluatePieceworkBonus(input: {
  readonly policy?: Pick<EnterpriseOperatingPolicy, 'pieceBonusBps' | 'pieceBonusPerBatchCents'>;
  readonly baseAmountCents: number;
  readonly completedBatches: number;
  readonly enterpriseCashCents: number;
}): PieceworkBonusQuote {
  const bps = input.policy?.pieceBonusBps ?? 0;
  const perBatch = input.policy?.pieceBonusPerBatchCents ?? 0;
  const safeBase =
    Number.isFinite(input.baseAmountCents) && input.baseAmountCents > 0
      ? Math.floor(input.baseAmountCents)
      : 0;
  const safeBatches =
    Number.isFinite(input.completedBatches) && input.completedBatches > 0
      ? Math.floor(input.completedBatches)
      : 0;
  const bpsBonusCents = bps > 0 && safeBase > 0 ? Math.floor((safeBase * bps) / 10_000) : 0;
  const batchBonusCents = perBatch > 0 && safeBatches > 0 ? perBatch * safeBatches : 0;
  const rawBonusCents = bpsBonusCents + batchBonusCents;
  const availableCash = Math.max(0, Math.floor(input.enterpriseCashCents));
  const cashInsufficient = rawBonusCents > 0 && availableCash < rawBonusCents;
  return {
    rawBonusCents,
    payableBonusCents: cashInsufficient ? 0 : rawBonusCents,
    bpsBonusCents,
    batchBonusCents,
    cashInsufficient,
  };
}

export const STANDING_SUPPLY_CONTRACT_VERSION = 'standing-supply-contract-v1' as const;

export type StandingSupplyContractStatus = 'proposed' | 'active' | 'cancelled' | 'completed';

export type StandingSupplyAlertReason =
  | 'seller-short-stock'
  | 'buyer-insufficient-cash'
  | 'enterprise-inactive';

/**
 * Bilateral periodic B2B supply contract between two enterprises (`standing-supply-contract-v1`).
 * Each cycle transfers `quantityPerCycle` units of `commodity` from seller warehouse to buyer
 * warehouse and settles `quantityPerCycle * unitPriceCents` from buyer enterprise cash to seller
 * enterprise cash. If either side falls short, the cycle records a breach alert for both sides.
 */
export type StandingSupplyContract = {
  readonly version: typeof STANDING_SUPPLY_CONTRACT_VERSION;
  readonly contractId: string;
  readonly agreementId?: string;
  readonly sellerEnterpriseId: string;
  readonly buyerEnterpriseId: string;
  readonly sellerActorId: string;
  readonly buyerActorId: string;
  readonly commodity: string;
  readonly quantityPerCycle: number;
  readonly unitPriceCents: number;
  readonly everyMs: number;
  readonly nextDueAt: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly status: StandingSupplyContractStatus;
  readonly remainingCycles?: number;
  readonly completedCycles: number;
  readonly defaultedCycles: number;
  readonly lastSettledAt?: number;
  readonly lastAlertAt?: number;
  readonly lastAlertReason?: StandingSupplyAlertReason;
};

export type StandingSupplyAlertEntry = {
  readonly contractId: string;
  readonly sellerEnterpriseId: string;
  readonly buyerEnterpriseId: string;
  readonly sellerActorId: string;
  readonly buyerActorId: string;
  readonly commodity: string;
  readonly reason: StandingSupplyAlertReason;
  readonly neededQty: number;
  readonly availableQty: number;
  readonly neededCents: number;
  readonly availableCents: number;
  readonly cycleIndex: number;
  readonly at: number;
};

export type StandingSupplyCycleDecision =
  | {
      readonly outcome: 'settled';
      readonly commodity: string;
      readonly quantity: number;
      readonly amountCents: number;
      readonly cycleIndex: number;
    }
  | {
      readonly outcome: 'defaulted';
      readonly reason: StandingSupplyAlertReason;
      readonly neededQty: number;
      readonly availableQty: number;
      readonly neededCents: number;
      readonly availableCents: number;
      readonly cycleIndex: number;
    };

/** Pure validation of a `StandingSupplyContract`. Throws `invalid-standing-supply-contract:<detail>`. */
export function assertValidStandingSupplyContract(contract: StandingSupplyContract): void {
  if (contract.version !== STANDING_SUPPLY_CONTRACT_VERSION)
    throw new Error('invalid-standing-supply-contract:version');
  if (contract.contractId.trim().length === 0)
    throw new Error('invalid-standing-supply-contract:contract-id');
  if (
    contract.sellerEnterpriseId.trim().length === 0 ||
    contract.buyerEnterpriseId.trim().length === 0 ||
    contract.sellerEnterpriseId === contract.buyerEnterpriseId
  )
    throw new Error('invalid-standing-supply-contract:enterprises');
  if (contract.sellerActorId.trim().length === 0 || contract.buyerActorId.trim().length === 0)
    throw new Error('invalid-standing-supply-contract:actors');
  if (contract.commodity.trim().length === 0)
    throw new Error('invalid-standing-supply-contract:commodity');
  if (!Number.isFinite(contract.quantityPerCycle) || contract.quantityPerCycle <= 0)
    throw new Error('invalid-standing-supply-contract:quantity');
  if (!Number.isSafeInteger(contract.unitPriceCents) || contract.unitPriceCents < 1)
    throw new Error('invalid-standing-supply-contract:unit-price');
  if (!Number.isSafeInteger(contract.everyMs) || contract.everyMs < 1)
    throw new Error('invalid-standing-supply-contract:every-ms');
  if (!Number.isSafeInteger(contract.nextDueAt) || contract.nextDueAt < 0)
    throw new Error('invalid-standing-supply-contract:next-due-at');
  if (
    contract.remainingCycles !== undefined &&
    (!Number.isSafeInteger(contract.remainingCycles) || contract.remainingCycles < 0)
  )
    throw new Error('invalid-standing-supply-contract:remaining-cycles');
}

/** Pure cycle settlement decision for a due active `StandingSupplyContract`. */
export function decideStandingSupplyCycle(input: {
  readonly contract: StandingSupplyContract;
  readonly seller: Pick<EnterpriseState, 'status' | 'balance' | 'inventory'> | undefined;
  readonly buyer: Pick<EnterpriseState, 'status' | 'balance' | 'inventory'> | undefined;
}): StandingSupplyCycleDecision {
  const { contract, seller, buyer } = input;
  const cycleIndex = contract.completedCycles + contract.defaultedCycles + 1;
  const neededQty = contract.quantityPerCycle;
  const neededCents = Math.round(contract.quantityPerCycle * contract.unitPriceCents);
  const availableQty = seller?.inventory[contract.commodity] ?? 0;
  const availableCents = buyer?.balance ?? 0;
  if (
    seller === undefined ||
    buyer === undefined ||
    seller.status !== 'active' ||
    buyer.status !== 'active'
  ) {
    return {
      outcome: 'defaulted',
      reason: 'enterprise-inactive',
      neededQty,
      availableQty,
      neededCents,
      availableCents,
      cycleIndex,
    };
  }
  if (availableQty < neededQty) {
    return {
      outcome: 'defaulted',
      reason: 'seller-short-stock',
      neededQty,
      availableQty,
      neededCents,
      availableCents,
      cycleIndex,
    };
  }
  if (availableCents < neededCents) {
    return {
      outcome: 'defaulted',
      reason: 'buyer-insufficient-cash',
      neededQty,
      availableQty,
      neededCents,
      availableCents,
      cycleIndex,
    };
  }
  return {
    outcome: 'settled',
    commodity: contract.commodity,
    quantity: neededQty,
    amountCents: neededCents,
    cycleIndex,
  };
}
