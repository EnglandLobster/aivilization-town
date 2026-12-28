import type { Inventory } from '@aivilization/economy';
import { asAgentId, type AgentId } from '@aivilization/sim-core';
import type { FirmBankruptcy } from './bankruptcy';
import {
  assertEarnedPayrollState,
  earnedPayrollArrears,
  type EarnedPayrollState,
} from './earnedPayroll';

export type EnterpriseStatus = 'active' | 'closed';

/**
 * Ownership class of an enterprise: private firms belong to their owners and may close or pay
 * private dividends; state-owned enterprises belong to the town, are operated by a town-appointed
 * manager, cannot be closed by their manager, pay no private dividends, and receive governed
 * fiscal loss coverage from the town treasury. Absent on legacy snapshots means `'private'`.
 */
export type EnterpriseOwnership = 'private' | 'state-owned';

/**
 * A published hiring offer: the contracted wage each new hire is promised and
 * the headcount the owner is willing to employ. Hiring is only possible while
 * a posting is published and `openSlots` exceeds the current employee count.
 */
export type EnterpriseJobPosting = {
  readonly wageOffer: number;
  readonly openSlots: number;
  /** The job as the posting names it; absent: the firm's own trade (`hiredAs`). */
  readonly occupationName?: string;
  /** What else it says to whoever reads it; it binds nobody. */
  readonly says?: JobPostingWords;
};
export type JobPostingWords = {
  readonly workFrom?: string;
  readonly workUntil?: string;
  readonly words?: string;
};
/** A posting's words, or nothing where it has none. */
export const postingSays = ({ says }: { readonly says?: JobPostingWords }) =>
  says === undefined ? {} : { says };

export const ENTERPRISE_OPERATING_POLICY_VERSION = 'enterprise-policy-v1' as const;

/**
 * Declarative per-SKU operating targets for an enterprise (`enterprise-policy-v1`).
 * Monetary fields are integer cents; quantities are display units.
 */
/**
 * Whom a firm buys from, as its owner decided: whoever is cheaper today; the town's counters and
 * the port for the rest; or the port alone.
 */
export const BUY_FROM = ['cheapest', 'town-first', 'port-only'] as const;
export type BuyFrom = (typeof BUY_FROM)[number];

/** What a counter holds, and so what is kept, of a good nobody said anything about. */
export const DEFAULT_KEPT_UNITS = 20;

export type EnterpriseSkuPolicy = {
  readonly commodity: string;
  /** Target retail unit price in cents (clamped to regulated band for state-owned firms). */
  readonly retailPriceCents?: number;
  /** Desired active counter shelf stock; engine tops up from enterprise inventory automatically. */
  readonly targetShelf?: number;
  /**
   * How much the owner keeps in all, in the warehouse and on the counter: what the firm makes is
   * made up to it, what it buys is bought up to it, and 0 ends either. Left out, a firm makes as
   * much as its counter holds and buys nothing.
   */
  readonly targetStock?: number;
  /** Maximum acceptable unit purchase price in cents when auto-restocking. */
  readonly maxBuyPriceCents?: number;
};

/**
 * Declarative operating policy (`enterprise-policy-v1`) enabling engine-driven auto-restock
 * and counter upkeep without manual per-item handle clicks. Optional on legacy snapshots;
 * absent means automatic restocking is disabled.
 */
export type EnterpriseOperatingPolicy = {
  readonly version: typeof ENTERPRISE_OPERATING_POLICY_VERSION;
  readonly updatedAt: number;
  readonly updatedBy: AgentId;
  /** Minimum cash floor (cents) preserved when auto-restocking so payroll is protected. */
  readonly cashReserveCents: number;
  readonly autoRestock: boolean;
  readonly buyFrom: BuyFrom;
  readonly skus: Readonly<Record<string, EnterpriseSkuPolicy>>;
  /** Optional active delegated managers appointed by the owner (omitted when empty for legacy parity). */
  readonly managerIds?: readonly AgentId[];
  /** Optional fixed bonus in integer cents paid per completed production batch/unit (omitted when 0/unset). */
  readonly pieceBonusPerBatchCents?: number;
};

/**
 * Enterprise is the aggregate root for business-owned money, inventory,
 * employment, ownership and lifecycle state. Agent physiology and household
 * money deliberately remain outside this boundary.
 */
export type EnterpriseState = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerAgentId: AgentId;
  readonly occupationName: string;
  readonly balance: number;
  readonly inventory: Inventory;
  readonly employeeAgentIds: readonly AgentId[];
  readonly status: EnterpriseStatus;
  readonly foundedAt: number;
  readonly closedAt?: number;
  readonly cumulativeSales: number;
  readonly cumulativePurchases: number;
  readonly cumulativeWages: number;
  /** Who holds it, as fractions of 1 (`partners.ts`); absent: whoever runs it, alone. */
  readonly ownershipShares?: Readonly<Record<string, number>>;
  /**
   * Managing partners who decide for the firm and sign its changes; passive shareholders hold a
   * share of profit and loss only and never sign. Absent: every holder is a managing partner.
   */
  readonly managingIds?: readonly string[];
  /**
   * Held by several: the most whoever runs it pays out at a time without everybody's signature, in
   * cents. Absent: no limit. 0: nobody acts alone (a purse kept together).
   */
  readonly soloLimit?: number;
  readonly cumulativeDividends?: number;
  readonly retainedEarnings?: number;
  /**
   * Of that, money put in or taken out by hand, more in than out: nothing was sold, bought or billed
   * for it, so it is no part of how the firm did.
   */
  readonly cumulativeHanded?: number;
  /** equipment-depreciation-v1: the firm's equipment as one value (cents), its wear so far, and
   * the instant it was last valued. Absent: the town keeps no equipment books. */
  readonly equipmentValue?: number;
  readonly equipmentDepreciation?: number;
  readonly equipmentValuedAt?: number;
  readonly insolvencyStartedAt?: number;
  readonly lastSolvencyEvaluatedAt?: number;
  readonly lastDividendPaidAt?: number;
  /**
   * Optional on legacy snapshots; absent means the enterprise has not
   * published a job posting and therefore cannot hire.
   */
  readonly jobPosting?: EnterpriseJobPosting;
  /**
   * Optional contracted wage per employee, recorded when the employee joins.
   * Normalized to current employees only; a missing entry falls back to the
   * world wage regime when payroll settles (legacy members stay compatible).
   */
  readonly employeeWageOffers?: Readonly<Record<string, number>>;
  /** Whom the firm let go: they are taken on again by its owner's word, not off the posting. */
  readonly letGoAgentIds?: readonly AgentId[];
  /**
   * Optional accumulated unpaid wages owed to employees; absent means zero.
   * Arrears are an enterprise obligation memo — they become a household
   * balance change only when a later payroll actually repays them.
   */
  readonly wageArrears?: number;
  /** Explicit new mode only. Creditor claims survive membership changes and are not inferred for old snapshots. */
  readonly earnedPayroll?: EarnedPayrollState;
  /**
   * The firm's own place of business: where its people work and its counters stand. Recorded
   * at founding; absent on firms founded before it (they work at any workplace, as before).
   */
  readonly placeId?: string;
  /** The trade the firm is in (the production table's `industryTag`): what it may make. */
  readonly industryTag?: string;
  /**
   * firm-production-v1: the firm's line (a recipe id of its trade), what its people make when they
   * come to work without naming another: the board in the workshop the owner chalks up. Set at
   * founding from the opening, changed by the owner; absent: work makes nothing unless named.
   */
  readonly productionRecipeId?: string;
  /** Ownership class; absent on legacy snapshots and private firms (defaults to `'private'`). */
  readonly ownership?: EnterpriseOwnership;
  /** Declarative pricing & restock policy (`enterprise-policy-v1`); absent on legacy snapshots. */
  readonly operatingPolicy?: EnterpriseOperatingPolicy;
  /** Formal bankruptcy case record (open case or last resolution report); absent if none. */
  readonly bankruptcy?: FirmBankruptcy;
};

export function isStateOwnedEnterprise(state: Pick<EnterpriseState, 'ownership'>): boolean {
  return state.ownership === 'state-owned';
}

/** Held by more than one person. */
export const heldBySeveral = (e: Pick<EnterpriseState, 'ownershipShares'>): boolean =>
  Object.values(e.ownershipShares ?? {}).filter((share) => share > 0).length > 1;

/** Several keep it together and none of them acts for it alone: everything takes all signatures. */
export const nobodyActsAlone = (
  e: Pick<EnterpriseState, 'ownershipShares' | 'soloLimit'>,
): boolean => e.soloLimit === 0 && heldBySeveral(e);

export function isEnterpriseOperational(state: EnterpriseState): boolean {
  return state.status === 'active';
}

export function normalizeEnterpriseState(state: EnterpriseState): EnterpriseState {
  const employeeAgentIds = [...new Set(state.employeeAgentIds)].sort((left, right) =>
    left.localeCompare(right),
  );
  return {
    ...state,
    inventory: { ...state.inventory },
    employeeAgentIds,
    ownershipShares:
      state.ownershipShares === undefined
        ? { [state.ownerAgentId]: 1 }
        : normalizeOwnershipShares(state.ownershipShares),
    cumulativeDividends: state.cumulativeDividends ?? 0,
    retainedEarnings:
      state.retainedEarnings ??
      state.cumulativeSales -
        state.cumulativePurchases -
        state.cumulativeWages -
        (state.cumulativeDividends ?? 0),
    ...(state.jobPosting === undefined ? {} : { jobPosting: { ...state.jobPosting } }),
    employeeWageOffers: normalizeEmployeeWageOffers(state.employeeWageOffers, employeeAgentIds),
    wageArrears: state.wageArrears ?? 0,
    ...(state.operatingPolicy === undefined
      ? {}
      : { operatingPolicy: normalizeEnterpriseOperatingPolicy(state.operatingPolicy) }),
  };
}

/** Deterministic copy of `EnterpriseOperatingPolicy` with SKU keys sorted. */
export function normalizeEnterpriseOperatingPolicy(
  policy: EnterpriseOperatingPolicy,
): EnterpriseOperatingPolicy {
  const skus = Object.fromEntries(
    Object.entries(policy.skus)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([key, sku]) => [
        key,
        {
          commodity: sku.commodity,
          ...(sku.retailPriceCents === undefined ? {} : { retailPriceCents: sku.retailPriceCents }),
          ...(sku.targetShelf === undefined ? {} : { targetShelf: sku.targetShelf }),
          ...(sku.targetStock === undefined ? {} : { targetStock: sku.targetStock }),
          ...(sku.maxBuyPriceCents === undefined ? {} : { maxBuyPriceCents: sku.maxBuyPriceCents }),
        } satisfies EnterpriseSkuPolicy,
      ]),
  );
  const managerIds =
    policy.managerIds === undefined
      ? undefined
      : [...new Set(policy.managerIds.map((id) => String(id).trim()).filter(Boolean))].sort(
          (left, right) => left.localeCompare(right, 'en'),
        );
  return {
    version: policy.version,
    updatedAt: policy.updatedAt,
    updatedBy: policy.updatedBy,
    cashReserveCents: policy.cashReserveCents,
    autoRestock: policy.autoRestock,
    buyFrom: policy.buyFrom,
    skus,
    ...(managerIds === undefined || managerIds.length === 0
      ? {}
      : { managerIds: managerIds.map((id) => asAgentId(id)) }),
    ...(policy.pieceBonusPerBatchCents === undefined || policy.pieceBonusPerBatchCents <= 0
      ? {}
      : { pieceBonusPerBatchCents: policy.pieceBonusPerBatchCents }),
  };
}

/** Throws `invalid-enterprise-operating-policy:<detail>`. */
export function assertValidEnterpriseOperatingPolicy(policy: EnterpriseOperatingPolicy): void {
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy))
    throw new Error('invalid-enterprise-operating-policy:shape');
  if (policy.version !== ENTERPRISE_OPERATING_POLICY_VERSION)
    throw new Error('invalid-enterprise-operating-policy:version');
  if (!Number.isSafeInteger(policy.updatedAt) || policy.updatedAt < 0)
    throw new Error('invalid-enterprise-operating-policy:updated-at');
  if (typeof policy.updatedBy !== 'string' || policy.updatedBy.trim().length === 0)
    throw new Error('invalid-enterprise-operating-policy:updated-by');
  if (!Number.isSafeInteger(policy.cashReserveCents) || policy.cashReserveCents < 0)
    throw new Error('invalid-enterprise-operating-policy:cash-reserve');
  if (typeof policy.autoRestock !== 'boolean')
    throw new Error('invalid-enterprise-operating-policy:auto-restock');
  if (!(BUY_FROM as readonly unknown[]).includes(policy.buyFrom))
    throw new Error('invalid-enterprise-operating-policy:buy-from');
  if (policy.skus === null || typeof policy.skus !== 'object' || Array.isArray(policy.skus))
    throw new Error('invalid-enterprise-operating-policy:skus');
  for (const [key, sku] of Object.entries(policy.skus)) {
    if (key.trim().length === 0 || sku === null || typeof sku !== 'object' || Array.isArray(sku))
      throw new Error(`invalid-enterprise-operating-policy:sku:${key}`);
    if (
      typeof sku.commodity !== 'string' ||
      sku.commodity.trim() !== sku.commodity ||
      sku.commodity !== key
    )
      throw new Error(`invalid-enterprise-operating-policy:sku-commodity:${key}`);
    if (
      sku.retailPriceCents !== undefined &&
      (!Number.isSafeInteger(sku.retailPriceCents) || sku.retailPriceCents < 1)
    )
      throw new Error(`invalid-enterprise-operating-policy:retail-price:${key}`);
    if (sku.targetShelf !== undefined && (!Number.isFinite(sku.targetShelf) || sku.targetShelf < 0))
      throw new Error(`invalid-enterprise-operating-policy:target-shelf:${key}`);
    if (sku.targetStock !== undefined && (!Number.isFinite(sku.targetStock) || sku.targetStock < 0))
      throw new Error(`invalid-enterprise-operating-policy:target-stock:${key}`);
    if (
      sku.maxBuyPriceCents !== undefined &&
      (!Number.isSafeInteger(sku.maxBuyPriceCents) || sku.maxBuyPriceCents < 1)
    )
      throw new Error(`invalid-enterprise-operating-policy:max-buy-price:${key}`);
  }
  if (policy.managerIds !== undefined) {
    if (!Array.isArray(policy.managerIds))
      throw new Error('invalid-enterprise-operating-policy:manager-ids');
    for (const id of policy.managerIds) {
      if (typeof id !== 'string' || id.trim().length === 0)
        throw new Error('invalid-enterprise-operating-policy:manager-id');
    }
  }
  if (
    policy.pieceBonusPerBatchCents !== undefined &&
    (!Number.isSafeInteger(policy.pieceBonusPerBatchCents) || policy.pieceBonusPerBatchCents < 0)
  ) {
    throw new Error('invalid-enterprise-operating-policy:piece-bonus-per-batch');
  }
}

export function assertValidEnterpriseState(state: EnterpriseState): void {
  if (state.earnedPayroll) {
    assertEarnedPayrollState(state.earnedPayroll);
    if (state.wageArrears !== earnedPayrollArrears(state.earnedPayroll))
      throw Error('enterprise-earned-arrears-mismatch');
  }
  if (state.enterpriseId.trim().length === 0) {
    throw new Error('enterpriseId must not be empty');
  }
  if (state.name.trim().length === 0) {
    throw new Error('enterprise name must not be empty');
  }
  if (!Number.isFinite(state.balance) || state.balance < 0) {
    throw new Error('enterprise balance must be non-negative finite');
  }
  if (new Set(state.employeeAgentIds).size !== state.employeeAgentIds.length) {
    throw new Error('enterprise employeeAgentIds must be unique');
  }
  if (state.jobPosting !== undefined) {
    if (!Number.isFinite(state.jobPosting.wageOffer) || state.jobPosting.wageOffer <= 0) {
      throw new Error('enterprise job posting wageOffer must be positive finite');
    }
    if (!Number.isInteger(state.jobPosting.openSlots) || state.jobPosting.openSlots < 0) {
      throw new Error('enterprise job posting openSlots must be a non-negative integer');
    }
  }
  for (const offer of Object.values(state.employeeWageOffers ?? {})) {
    if (!Number.isFinite(offer) || offer <= 0) {
      throw new Error('enterprise employee wage offers must be positive finite values');
    }
  }
  if (
    state.wageArrears !== undefined &&
    (!Number.isFinite(state.wageArrears) || state.wageArrears < 0)
  ) {
    throw new Error('enterprise wageArrears must be non-negative finite');
  }
  if (
    state.ownership !== undefined &&
    state.ownership !== 'private' &&
    state.ownership !== 'state-owned'
  ) {
    throw new Error('enterprise ownership must be private or state-owned');
  }
  if (
    state.soloLimit !== undefined &&
    !(Number.isSafeInteger(state.soloLimit) && state.soloLimit >= 0)
  )
    throw new Error('enterprise soloLimit must be whole cents');
  if (state.operatingPolicy !== undefined) {
    assertValidEnterpriseOperatingPolicy(state.operatingPolicy);
  }
  normalizeOwnershipShares(state.ownershipShares ?? { [state.ownerAgentId]: 1 });
}

function normalizeOwnershipShares(
  shares: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> {
  const entries = Object.entries(shares)
    .filter(([, share]) => share > 0)
    .sort(([left], [right]) => left.localeCompare(right));
  if (entries.length === 0) {
    throw new Error('enterprise requires at least one positive ownership share');
  }
  for (const [agentId, share] of entries) {
    if (agentId.trim().length === 0 || !Number.isFinite(share) || share <= 0) {
      throw new Error('enterprise ownership shares must be positive finite values');
    }
  }
  const total = entries.reduce((sum, [, share]) => sum + share, 0);
  // Shares that make a whole already are kept to the last bit, however often they are read.
  if (Math.abs(total - 1) < 1e-9) return Object.fromEntries(entries);
  return Object.fromEntries(entries.map(([agentId, share]) => [agentId, share / total]));
}

/**
 * Wage offers are memo entries keyed by employee: normalization keeps only
 * current employees with valid offers so departures and closures cannot leave
 * dangling contracts behind.
 */
function normalizeEmployeeWageOffers(
  offers: Readonly<Record<string, number>> | undefined,
  employeeAgentIds: readonly AgentId[],
): Readonly<Record<string, number>> {
  const members = new Set<string>(employeeAgentIds);
  return Object.fromEntries(
    Object.entries(offers ?? {})
      .filter(([agentId, offer]) => members.has(agentId) && Number.isFinite(offer) && offer > 0)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}
