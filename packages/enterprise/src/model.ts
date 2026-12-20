import { assertEnterpriseControlState } from './control';
import type { ResourceControl } from '@aivilization/authority';
import type { Inventory } from '@aivilization/economy';
import { asAgentId, type AgentId } from '@aivilization/sim-core';
import { assertProductionEmployment, type ProductionEmploymentState } from './productionEmployment';
import {
  assertEarnedPayrollState,
  earnedPayrollArrears,
  type EarnedPayrollState,
} from './earnedPayroll';

/**
 * `factory-lines-v1`: one line a firm runs. A line adopts either a registered product definition
 * (a resident's content-addressed definition) or a calibrated seed recipe; a firm may keep several
 * lines at one site and switch them on or off. The line's method/capacity come from the adopted
 * source; `facilityKind` names the capacity facility the method occupies.
 */
export type EnterpriseProductionLine = {
  readonly lineId: string;
  readonly source: 'recipe' | 'definition';
  /** Present when `source === 'recipe'`. */
  readonly recipeId?: string;
  /** Present when `source === 'definition'`. */
  readonly definitionId?: string;
  readonly methodId: string;
  /** The definition's frozen parameters (or a recipe's chosen parameters). */
  readonly parameters?: Readonly<Record<string, number>>;
  readonly sitePlaceId: string;
  readonly facilityKind: string;
  readonly active: boolean;
  readonly createdAt: number;
  readonly createdBy: AgentId;
};

export type EnterpriseStatus = 'active' | 'insolvent' | 'bankrupt' | 'closed';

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
};

export const ENTERPRISE_OPERATING_POLICY_VERSION = 'enterprise-policy-v1' as const;

/**
 * Declarative per-SKU operating targets for an enterprise (`enterprise-policy-v1`).
 * Monetary fields are integer cents; quantities are display units.
 */
export type EnterpriseSkuPolicy = {
  readonly commodity: string;
  /** Target retail unit price in cents (clamped to regulated band for state-owned firms). */
  readonly retailPriceCents?: number;
  /** Desired active counter shelf stock; engine tops up from enterprise inventory automatically. */
  readonly targetShelf?: number;
  /** Desired total stock across warehouse + active counter shelf; deficit triggers procurement. */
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
  /** Prefer local active non-insider counters before falling back to outside port. */
  readonly preferLocal: boolean;
  readonly skus: Readonly<Record<string, EnterpriseSkuPolicy>>;
  /** Optional active delegated managers appointed by the owner (omitted when empty for legacy parity). */
  readonly managerIds?: readonly AgentId[];
  /** Optional output piecework bonus rate in basis points `[0, 10000]` (omitted when 0/unset). */
  readonly pieceBonusBps?: number;
  /** Optional fixed bonus in integer cents paid per completed production batch/unit (omitted when 0/unset). */
  readonly pieceBonusPerBatchCents?: number;
};

/**
 * Enterprise is the aggregate root for business-owned money, inventory,
 * employment, ownership and lifecycle state. Agent physiology and household
 * money deliberately remain outside this boundary.
 */
export type EnterpriseState = {
  /** Explicit management handover only; never replaces capital shares or employee identity. */
  readonly control?: ResourceControl;
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerAgentId: AgentId;
  readonly occupationName: string;
  readonly balance: number;
  readonly inventory: Inventory;
  readonly maxEmployees: number;
  readonly employeeAgentIds: readonly AgentId[];
  readonly status: EnterpriseStatus;
  readonly foundedAt: number;
  readonly closedAt?: number;
  readonly cumulativeSales: number;
  readonly cumulativePurchases: number;
  readonly cumulativeWages: number;
  /** Optional on legacy snapshots; the aggregate normalizes it to owner=1. */
  readonly ownershipShares?: Readonly<Record<string, number>>;
  readonly cumulativeDividends?: number;
  readonly retainedEarnings?: number;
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
  /**
   * Optional accumulated unpaid wages owed to employees; absent means zero.
   * Arrears are an enterprise obligation memo — they become a household
   * balance change only when a later payroll actually repays them.
   */
  readonly wageArrears?: number;
  /** Explicit new mode only. Creditor claims survive membership changes and are not inferred for old snapshots. */
  readonly earnedPayroll?: EarnedPayrollState;
  readonly productionEmployment?: ProductionEmploymentState;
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
  /** `factory-lines-v1`: the firm's adopted lines (seed recipes or held product definitions). */
  readonly productionLines?: readonly EnterpriseProductionLine[];
  /** Ownership class; absent on legacy snapshots and private firms (defaults to `'private'`). */
  readonly ownership?: EnterpriseOwnership;
  /** Declarative pricing & restock policy (`enterprise-policy-v1`); absent on legacy snapshots. */
  readonly operatingPolicy?: EnterpriseOperatingPolicy;
};

export function isStateOwnedEnterprise(state: Pick<EnterpriseState, 'ownership'>): boolean {
  return state.ownership === 'state-owned';
}

export function isEnterpriseOperational(state: EnterpriseState): boolean {
  return state.status === 'active' || state.status === 'insolvent';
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
    ...(state.productionLines === undefined
      ? {}
      : {
          productionLines: state.productionLines.map((line) => ({
            ...line,
            ...(line.parameters === undefined ? {} : { parameters: { ...line.parameters } }),
          })),
        }),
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
    preferLocal: policy.preferLocal,
    skus,
    ...(managerIds === undefined || managerIds.length === 0
      ? {}
      : { managerIds: managerIds.map((id) => asAgentId(id)) }),
    ...(policy.pieceBonusBps === undefined || policy.pieceBonusBps <= 0
      ? {}
      : { pieceBonusBps: policy.pieceBonusBps }),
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
  if (typeof policy.preferLocal !== 'boolean')
    throw new Error('invalid-enterprise-operating-policy:prefer-local');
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
    policy.pieceBonusBps !== undefined &&
    (!Number.isSafeInteger(policy.pieceBonusBps) ||
      policy.pieceBonusBps < 0 ||
      policy.pieceBonusBps > 10_000)
  ) {
    throw new Error('invalid-enterprise-operating-policy:piece-bonus-bps');
  }
  if (
    policy.pieceBonusPerBatchCents !== undefined &&
    (!Number.isSafeInteger(policy.pieceBonusPerBatchCents) || policy.pieceBonusPerBatchCents < 0)
  ) {
    throw new Error('invalid-enterprise-operating-policy:piece-bonus-per-batch');
  }
}

const lineName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-enterprise-production-line:<detail>`. */
export function assertEnterpriseProductionLine(line: EnterpriseProductionLine): void {
  if (line === null || typeof line !== 'object' || Array.isArray(line))
    throw new Error('invalid-enterprise-production-line:shape');
  if (!lineName(line.lineId)) throw new Error('invalid-enterprise-production-line:line-id');
  if (line.source !== 'recipe' && line.source !== 'definition')
    throw new Error('invalid-enterprise-production-line:source');
  if (line.source === 'recipe') {
    if (!lineName(line.recipeId) || line.definitionId !== undefined)
      throw new Error('invalid-enterprise-production-line:recipe');
  } else if (!lineName(line.definitionId) || line.recipeId !== undefined) {
    throw new Error('invalid-enterprise-production-line:definition');
  }
  if (!lineName(line.methodId)) throw new Error('invalid-enterprise-production-line:method');
  if (!lineName(line.sitePlaceId)) throw new Error('invalid-enterprise-production-line:site');
  if (!lineName(line.facilityKind)) throw new Error('invalid-enterprise-production-line:facility');
  if (typeof line.active !== 'boolean')
    throw new Error('invalid-enterprise-production-line:active');
  if (!Number.isSafeInteger(line.createdAt) || line.createdAt < 0)
    throw new Error('invalid-enterprise-production-line:created-at');
  if (!lineName(line.createdBy)) throw new Error('invalid-enterprise-production-line:created-by');
  if (line.parameters !== undefined)
    for (const [key, value] of Object.entries(line.parameters))
      if (!lineName(key) || typeof value !== 'number' || !Number.isFinite(value))
        throw new Error(`invalid-enterprise-production-line:parameter:${key}`);
}

export function assertValidEnterpriseState(state: EnterpriseState): void {
  assertEnterpriseControlState(state);
  if (state.productionEmployment) assertProductionEmployment(state.productionEmployment);
  if (state.productionLines !== undefined) {
    if (!Array.isArray(state.productionLines))
      throw new Error('enterprise productionLines must be an array');
    const productionLines: readonly EnterpriseProductionLine[] = state.productionLines;
    const lineIds = new Set<string>();
    for (const line of productionLines) {
      assertEnterpriseProductionLine(line);
      if (lineIds.has(line.lineId))
        throw new Error(`enterprise production line duplicate:${line.lineId}`);
      lineIds.add(line.lineId);
    }
  }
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
  if (!Number.isInteger(state.maxEmployees) || state.maxEmployees < 1) {
    throw new Error('enterprise maxEmployees must be a positive integer');
  }
  if (new Set(state.employeeAgentIds).size !== state.employeeAgentIds.length) {
    throw new Error('enterprise employeeAgentIds must be unique');
  }
  if (state.employeeAgentIds.length > state.maxEmployees) {
    throw new Error('enterprise employee count exceeds maxEmployees');
  }
  if (state.jobPosting !== undefined) {
    if (!Number.isFinite(state.jobPosting.wageOffer) || state.jobPosting.wageOffer <= 0) {
      throw new Error('enterprise job posting wageOffer must be positive finite');
    }
    if (
      !Number.isInteger(state.jobPosting.openSlots) ||
      state.jobPosting.openSlots < 0 ||
      state.jobPosting.openSlots > state.maxEmployees
    ) {
      throw new Error(
        'enterprise job posting openSlots must be an integer within [0, maxEmployees]',
      );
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
