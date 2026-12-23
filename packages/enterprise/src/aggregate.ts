import { enterpriseDelegatedAuthority, enterpriseRequiresManagement } from './control';
import {
  applyEnterpriseControlEvent,
  enterpriseManagementAuthority,
  assertEnterpriseManagementAuthority,
  type EnterpriseControlEvent,
  type EnterpriseManagementAuthority,
} from './control';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import type { Inventory } from '@aivilization/economy';
import {
  applyProductionEmploymentEvent,
  type ProductionEmploymentEvent,
} from './productionEmployment';
import { asAgentId, type AgentId, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  activePayrollReserveCents,
  applyEarnedPayrollEvent,
  earnedPayrollArrears,
  hasProtectedEarnedLabor,
  type EarnedPayrollEvent,
} from './earnedPayroll';
import { assertValidEnterprisePolicy, type EnterprisePolicy } from './policy';
import {
  assertEnterpriseProductionLine,
  assertValidEnterpriseOperatingPolicy,
  assertValidEnterpriseState,
  isEnterpriseOperational,
  isStateOwnedEnterprise,
  normalizeEnterpriseOperatingPolicy,
  normalizeEnterpriseState,
  type EnterpriseOperatingPolicy,
  type EnterpriseOwnership,
  type EnterpriseProductionLine,
  type EnterpriseState,
} from './model';

export type EnterpriseDomainEvent =
  | EnterpriseControlEvent
  | ProductionEmploymentEvent
  | EarnedPayrollEvent
  | {
      readonly type: 'EnterpriseFounded';
      readonly enterpriseId: string;
      readonly name: string;
      readonly ownerAgentId: AgentId;
      readonly occupationName: string;
      readonly initialCapital: number;
      readonly occurredAt: number;
      /** Where it does business and what trade it is in; absent on older facts. */
      readonly placeId?: string;
      readonly industryTag?: string;
      /** The line it opens with (a recipe of its trade); absent: none yet. */
      readonly productionRecipeId?: string;
      /** Ownership class; absent means `'private'`. */
      readonly ownership?: EnterpriseOwnership;
    }
  /** Town governance appoints or replaces the resident manager of a state-owned enterprise. */
  | {
      readonly type: 'EnterpriseManagerChanged';
      readonly managerAgentId: AgentId;
      readonly changedAt: number;
    }
  /** firm-production-v1: the owner changes what the firm's work makes. */
  | {
      readonly type: 'EnterpriseProductionLineSet';
      readonly recipeId: string;
      readonly industryTag?: string;
      readonly authority?: EnterpriseManagementAuthority;
    }
  /** enterprise-policy-v1: the owner or manager sets declarative pricing and auto-restock policy. */
  | {
      readonly type: 'EnterpriseOperatingPolicyUpdated';
      readonly policy: EnterpriseOperatingPolicy;
      readonly authority?: EnterpriseManagementAuthority;
    }
  /** The firm moves into a place of business, or, without one, is out of the one it had. */
  | { readonly type: 'EnterprisePlaced'; readonly placeId?: string }
  /** factory-lines-v1: the firm adopts another production line (recipe or product definition). */
  | {
      readonly type: 'EnterpriseProductionLineAdded';
      readonly line: EnterpriseProductionLine;
      readonly authority?: EnterpriseManagementAuthority;
    }
  /** factory-lines-v1: the firm switches one adopted line on or off. */
  | {
      readonly type: 'EnterpriseProductionLineActiveSet';
      readonly lineId: string;
      readonly active: boolean;
      readonly authority?: EnterpriseManagementAuthority;
    }
  | {
      readonly type: 'EnterpriseProductionLineRemoved';
      readonly lineId: string;
      readonly authority?: EnterpriseManagementAuthority;
    }
  | {
      readonly type: 'EnterpriseMemberJoined';
      readonly agentId: AgentId;
      /** Contracted wage recorded from the job posting; absent on legacy events. */
      readonly wageOffer?: number;
    }
  | { readonly type: 'EnterpriseFunded'; readonly amount: number }
  | {
      readonly type: 'EnterpriseSaleRecorded';
      readonly amount: number;
      readonly commodityName: string;
      readonly quantity: number;
    }
  /** Payment for the use of something the enterprise controls, such as a building's stations. */
  | { readonly type: 'EnterpriseServiceSaleRecorded'; readonly amount: number }
  | {
      readonly type: 'EnterprisePurchaseRecorded';
      readonly amount: number;
      readonly commodityName: string;
      readonly quantity: number;
    }
  | { readonly type: 'EnterprisePayrollRecorded'; readonly amount: number }
  | { readonly type: 'EnterpriseTaxRecorded'; readonly amount: number }
  | {
      readonly type: 'EnterpriseJobPostingUpdated';
      readonly authority?: EnterpriseManagementAuthority;
      readonly wageOffer: number;
      readonly openSlots: number;
    }
  | { readonly type: 'EnterpriseEmployeeLeft'; readonly agentId: AgentId }
  | {
      readonly type: 'EnterpriseEmployeeLaidOff';
      readonly agentId: AgentId;
      readonly authority?: EnterpriseManagementAuthority;
    }
  | {
      /** Wage-arrears memo update; carries no money movement of its own. */
      readonly type: 'EnterpriseWageArrearsUpdated';
      readonly nextArrears: number;
    }
  | { readonly type: 'EnterpriseInsolvencyStarted'; readonly evaluatedAt: number }
  | { readonly type: 'EnterpriseSolvencyRestored'; readonly evaluatedAt: number }
  | { readonly type: 'EnterpriseBankruptcyDeclared'; readonly declaredAt: number }
  | {
      readonly type: 'EnterpriseDividendPaid';
      readonly totalAmount: number;
      readonly paidAt: number;
    }
  | {
      readonly type: 'EnterpriseClosed';
      readonly authority?: EnterpriseManagementAuthority;
      readonly closedAt: number;
    };

export type EnterpriseDecision =
  | { readonly status: 'accepted'; readonly events: readonly EnterpriseDomainEvent[] }
  | { readonly status: 'rejected'; readonly reason: RefusalReason };

export function decideFoundEnterprise(input: {
  readonly existing: EnterpriseState | undefined;
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerAgentId: AgentId;
  readonly occupationName: string;
  readonly initialCapital: number;
  readonly occurredAt: number;
  readonly policy: EnterprisePolicy;
  readonly placeId?: string;
  readonly industryTag?: string;
  readonly productionRecipeId?: string;
  readonly ownership?: EnterpriseOwnership;
}): EnterpriseDecision {
  assertValidEnterprisePolicy(input.policy);
  if (input.existing !== undefined) {
    return rejected(`enterprise ${input.enterpriseId} already exists`);
  }
  if (
    input.initialCapital < input.policy.minimumInitialCapital ||
    input.initialCapital > input.policy.maximumInitialCapital
  ) {
    return rejected(
      `initial capital must be between ${input.policy.minimumInitialCapital} and ${input.policy.maximumInitialCapital}`,
    );
  }
  return accepted({
    type: 'EnterpriseFounded',
    enterpriseId: input.enterpriseId,
    name: input.name,
    ownerAgentId: input.ownerAgentId,
    occupationName: input.occupationName,
    initialCapital: input.initialCapital,
    occurredAt: input.occurredAt,
    ...(input.placeId === undefined ? {} : { placeId: input.placeId }),
    ...(input.industryTag === undefined ? {} : { industryTag: input.industryTag }),
    ...(input.productionRecipeId === undefined
      ? {}
      : { productionRecipeId: input.productionRecipeId }),
    ...(input.ownership === undefined || input.ownership === 'private'
      ? {}
      : { ownership: input.ownership }),
  });
}

/**
 * firm-production-v1: the owner (or whoever manages the firm) sets the firm's line. Whether the
 * recipe is one of the firm's trade is the town's production table's to say (the caller checks).
 */
export function decideSetProductionLine(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly recipeId: string;
  readonly authorize?: ControlAuthorizationPort;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'produce',
    input.authorize,
  );
  const delegated =
    !authority && enterpriseDelegatedAuthority(enterprise, input.actorAgentId, 'produce');
  if (!authority && !delegated)
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  if (enterprise.productionRecipeId === input.recipeId) return rejected(refusal('already-making'));
  return accepted({
    type: 'EnterpriseProductionLineSet',
    recipeId: input.recipeId,
    ...(authority && enterpriseRequiresManagement(enterprise) ? { authority } : {}),
  });
}

/** Whether this person may move the firm to another place of business. */
export function decideMoveEnterprise(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly placeId: string;
  readonly authorize?: ControlAuthorizationPort;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  // The town runs its utilities where they stand.
  if (
    isStateOwnedEnterprise(enterprise) ||
    !enterpriseManagementAuthority(enterprise, input.actorAgentId, 'produce', input.authorize)
  )
    return rejected(refusal('enterprise-owner-only'));
  if (enterprise.placeId === input.placeId) return rejected(refusal('already-in-this-place'));
  return accepted({ type: 'EnterprisePlaced', placeId: input.placeId });
}

/**
 * enterprise-policy-v1: the owner or manager sets the firm's declarative operating policy
 * (retail prices, target shelves/stock, max buy prices, cash reserve, auto-restock toggle).
 * Delegated managers may adjust daily pricing/restock, never manager appointments or bonus rates.
 */
export function decideSetEnterpriseOperatingPolicy(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly policy: EnterpriseOperatingPolicy;
  readonly authorize?: ControlAuthorizationPort;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'trade',
    input.authorize,
  );
  const delegated =
    !authority && enterpriseDelegatedAuthority(enterprise, input.actorAgentId, 'trade');
  if (!authority && !delegated)
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  try {
    assertValidEnterpriseOperatingPolicy(input.policy);
  } catch (error) {
    return rejected(error instanceof Error ? error.message : 'invalid-enterprise-operating-policy');
  }
  const normalizedNext = normalizeEnterpriseOperatingPolicy(input.policy);
  if (delegated) {
    const prevManagers = (enterprise.operatingPolicy?.managerIds ?? []).join(',');
    const nextManagers = (normalizedNext.managerIds ?? []).join(',');
    if (prevManagers !== nextManagers) return rejected(refusal('only-owner-may-change-managers'));
    const prevPerBatch = enterprise.operatingPolicy?.pieceBonusPerBatchCents ?? 0;
    const nextPerBatch = normalizedNext.pieceBonusPerBatchCents ?? 0;
    if (prevPerBatch !== nextPerBatch)
      return rejected(refusal('only-owner-may-change-piece-bonus'));
  }
  return accepted({
    type: 'EnterpriseOperatingPolicyUpdated',
    policy: normalizedNext,
    ...(authority && enterpriseRequiresManagement(enterprise) ? { authority } : {}),
  });
}

/** factory-lines-v1: add one production line; the caller has checked the source is held/valid. */
export function decideAddEnterpriseProductionLine(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly line: EnterpriseProductionLine;
  readonly authorize?: ControlAuthorizationPort;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'produce',
    input.authorize,
  );
  if (!authority)
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  try {
    assertEnterpriseProductionLine(input.line);
  } catch (error) {
    return rejected(error instanceof Error ? error.message : 'invalid-production-line');
  }
  if (input.line.createdBy !== input.actorAgentId && !enterpriseRequiresManagement(enterprise))
    return rejected('production-line-creator-mismatch');
  if (enterprise.productionLines?.some((line) => line.lineId === input.line.lineId))
    return rejected(`production-line-exists:${input.line.lineId}`);
  return accepted({
    type: 'EnterpriseProductionLineAdded',
    line: structuredClone(input.line),
    ...(enterpriseRequiresManagement(enterprise) ? { authority } : {}),
  });
}

export function decideSetEnterpriseProductionLineActive(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly lineId: string;
  readonly active: boolean;
  readonly authorize?: ControlAuthorizationPort;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'produce',
    input.authorize,
  );
  if (!authority)
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  const line = enterprise.productionLines?.find((entry) => entry.lineId === input.lineId);
  if (line === undefined) return rejected(`production-line-unknown:${input.lineId}`);
  if (line.active === input.active)
    return rejected(`${input.active ? 'already-active' : 'already-inactive'}:${input.lineId}`);
  return accepted({
    type: 'EnterpriseProductionLineActiveSet',
    lineId: input.lineId,
    active: input.active,
    ...(enterpriseRequiresManagement(enterprise) ? { authority } : {}),
  });
}

export function decideRemoveEnterpriseProductionLine(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly lineId: string;
  readonly authorize?: ControlAuthorizationPort;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'produce',
    input.authorize,
  );
  if (!authority)
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  if (!enterprise.productionLines?.some((line) => line.lineId === input.lineId))
    return rejected(`production-line-unknown:${input.lineId}`);
  return accepted({
    type: 'EnterpriseProductionLineRemoved',
    lineId: input.lineId,
    ...(enterpriseRequiresManagement(enterprise) ? { authority } : {}),
  });
}

/**
 * Net remaining joinable job slots at an enterprise, matching `decideJoinEnterprise` exactly.
 *
 * `jobPosting.openSlots` stores the total target headcount cap (not remaining vacancies), so the
 * number of residents who can still join is `openSlots - employeeAgentIds.length`, clamped
 * at 0 (and 0 for non-active enterprises or enterprises without a posting).
 */
export function netOpenJobSlots(enterprise: EnterpriseState): number {
  if (enterprise.status !== 'active') return 0;
  const posting = enterprise.jobPosting;
  if (posting === undefined) return 0;
  return Math.max(0, posting.openSlots - enterprise.employeeAgentIds.length);
}

export function decideJoinEnterprise(input: {
  readonly enterprise: EnterpriseState;
  readonly agentId: AgentId;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (enterprise.status !== 'active') {
    return rejected(refusal('enterprise is not active'));
  }
  if (enterprise.employeeAgentIds.includes(input.agentId)) {
    return rejected(refusal('agent already belongs to enterprise'));
  }
  const posting = enterprise.jobPosting;
  if (posting === undefined) {
    return rejected(refusal('enterprise has not published a job posting'));
  }
  if (netOpenJobSlots(enterprise) <= 0) {
    return rejected(refusal('enterprise job posting has no open slots'));
  }
  return accepted({
    type: 'EnterpriseMemberJoined',
    agentId: input.agentId,
    wageOffer: posting.wageOffer,
  });
}

export function decideSetEnterpriseJobPosting(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly authorize?: ControlAuthorizationPort;
  readonly wageOffer: number;
  readonly openSlots: number;
  /** How many people its workplace holds; absent: nothing known to limit it. */
  readonly workplaceHolds?: number;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise)) {
    return rejected(refusal('enterprise is bankrupt or closed'));
  }
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'post-job',
    input.authorize,
  );
  const delegated =
    !authority && enterpriseDelegatedAuthority(enterprise, input.actorAgentId, 'post-job');
  if (!authority && !delegated) {
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  }
  if (!Number.isFinite(input.wageOffer) || input.wageOffer <= 0) {
    return rejected('job posting wageOffer must be positive finite');
  }
  if (!Number.isInteger(input.openSlots) || input.openSlots < 0) {
    return rejected('job posting openSlots must be a non-negative integer');
  }
  if (input.workplaceHolds !== undefined && input.openSlots > input.workplaceHolds) {
    return rejected(refusal('workplace-too-small', { holds: input.workplaceHolds }));
  }
  return accepted({
    type: 'EnterpriseJobPostingUpdated',
    ...(authority && enterpriseRequiresManagement(enterprise) ? { authority } : {}),
    wageOffer: input.wageOffer,
    openSlots: input.openSlots,
  });
}

export function decideLeaveEnterprise(input: {
  readonly enterprise: EnterpriseState;
  readonly agentId: AgentId;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!enterprise.employeeAgentIds.includes(input.agentId)) {
    return rejected(refusal('agent is not an enterprise employee'));
  }
  return accepted({ type: 'EnterpriseEmployeeLeft', agentId: input.agentId });
}

export function decideLayoffEmployee(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly authorize?: ControlAuthorizationPort;
  readonly employeeAgentId: AgentId;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (enterprise.status === 'closed') {
    return rejected(refusal('enterprise is closed'));
  }
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'layoff',
    input.authorize,
  );
  if (!authority) {
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  }
  if (!enterprise.employeeAgentIds.includes(input.employeeAgentId)) {
    return rejected(refusal('agent is not an enterprise employee'));
  }
  return accepted({
    type: 'EnterpriseEmployeeLaidOff',
    ...(enterpriseRequiresManagement(enterprise) ? { authority } : {}),
    agentId: input.employeeAgentId,
  });
}

/**
 * Payroll settlement under solvency constraints. The enterprise pays what its
 * cash allows: any unpaid wage accrues into arrears, and once cash exceeds
 * the contracted wage the surplus repays accumulated arrears first. Pins the
 * invariant `paid + nextArrears === wage + arrears` with `paid <= balance`,
 * so payroll can never overdraw the enterprise and arrears never go negative.
 */
export function decidePayWage(input: {
  readonly wage: number;
  readonly balance: number;
  readonly arrears: number;
}): { readonly paid: number; readonly nextArrears: number } {
  assertNonNegativeFinite(input.wage, 'wage');
  assertNonNegativeFinite(input.balance, 'balance');
  assertNonNegativeFinite(input.arrears, 'arrears');
  if (input.balance >= input.wage) {
    const arrearsRepayment = Math.min(input.balance - input.wage, input.arrears);
    return { paid: input.wage + arrearsRepayment, nextArrears: input.arrears - arrearsRepayment };
  }
  return {
    paid: input.balance,
    nextArrears: input.arrears + (input.wage - input.balance),
  };
}

export function decideFundEnterprise(input: {
  readonly enterprise: EnterpriseState;
  readonly amount: number;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (
    (enterprise.status === 'bankrupt' && !enterprise.earnedPayroll) ||
    enterprise.status === 'closed'
  ) {
    return rejected(refusal('enterprise is bankrupt or closed'));
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return rejected('funding amount must be positive finite');
  }
  return accepted({ type: 'EnterpriseFunded', amount: input.amount });
}

export function decideEnterpriseServiceSale(input: {
  readonly enterprise: EnterpriseState;
  readonly amount: number;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (enterprise.status !== 'active') return rejected(refusal('enterprise is not active'));
  if (!Number.isFinite(input.amount) || input.amount <= 0)
    return rejected('sale amount must be positive finite');
  return accepted({ type: 'EnterpriseServiceSaleRecorded', amount: input.amount });
}

export function decideCloseEnterprise(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly authorize?: ControlAuthorizationPort;
  readonly closedAt: number;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (enterprise.status === 'closed') {
    return rejected(refusal('enterprise is already closed'));
  }
  if (isStateOwnedEnterprise(enterprise)) {
    return rejected(refusal('state-owned-enterprise-cannot-close'));
  }
  const authority = enterpriseManagementAuthority(
    enterprise,
    input.actorAgentId,
    'close',
    input.authorize,
  );
  if (!authority) {
    return rejected(
      enterpriseRequiresManagement(enterprise)
        ? 'enterprise-management-authority-required'
        : refusal('enterprise-owner-only'),
    );
  }
  if (hasProtectedEarnedLabor(enterprise))
    return rejected(refusal('enterprise-earned-obligations-require-settlement'));
  return accepted({
    type: 'EnterpriseClosed',
    ...(enterpriseRequiresManagement(enterprise) ? { authority } : {}),
    closedAt: input.closedAt,
  });
}

/**
 * Owner-departure closure (death or out-migration): the owner permanently
 * left the town, so there is nobody to return the firm's assets to. The
 * enterprise closes with its cash and inventory burned out of the town
 * economy (the world adapter settles the burn); employees are released by
 * the closure itself. Not reachable through any agent command — only the
 * population-turnover settlement invokes it.
 */
export function decideCloseEnterpriseOnOwnerDeparture(input: {
  readonly enterprise: EnterpriseState;
  readonly ownerAgentId: AgentId;
  readonly closedAt: number;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (enterprise.status === 'closed') {
    return rejected(refusal('enterprise is already closed'));
  }
  if (isStateOwnedEnterprise(enterprise)) {
    return rejected(refusal('state-owned-enterprise-cannot-close'));
  }
  if (enterpriseRequiresManagement(enterprise))
    return rejected('enterprise-controlled-succession-required');
  if (enterprise.ownerAgentId !== input.ownerAgentId) {
    return rejected('owner-departure closure requires the owning agent');
  }
  if (hasProtectedEarnedLabor(enterprise))
    return rejected(refusal('enterprise-earned-obligations-require-settlement'));
  return accepted({ type: 'EnterpriseClosed', closedAt: input.closedAt });
}

export function applyEnterpriseDomainEvent(
  state: EnterpriseState | undefined,
  event: EnterpriseDomainEvent,
): EnterpriseState {
  if (event.type === 'EnterpriseFounded') {
    if (state !== undefined) {
      throw new Error(`cannot found existing enterprise ${event.enterpriseId}`);
    }
    return normalizeEnterpriseState({
      enterpriseId: event.enterpriseId,
      name: event.name,
      ownerAgentId: event.ownerAgentId,
      occupationName: event.occupationName,
      balance: event.initialCapital,
      inventory: {},
      employeeAgentIds: [],
      status: 'active',
      foundedAt: event.occurredAt,
      cumulativeSales: 0,
      cumulativePurchases: 0,
      cumulativeWages: 0,
      ...(event.placeId === undefined ? {} : { placeId: event.placeId }),
      ...(event.industryTag === undefined ? {} : { industryTag: event.industryTag }),
      ...(event.productionRecipeId === undefined
        ? {}
        : { productionRecipeId: event.productionRecipeId }),
      ...(event.ownership === undefined || event.ownership === 'private'
        ? {}
        : { ownership: event.ownership }),
    });
  }
  if (state === undefined) {
    throw new Error(`cannot apply ${event.type} to a missing enterprise`);
  }
  const current = normalizeAndValidate(state);
  if (enterpriseRequiresManagement(current)) {
    if (event.type === 'EnterpriseJobPostingUpdated')
      assertEnterpriseManagementAuthority(current, event.authority, 'post-job');
    if (event.type === 'EnterpriseEmployeeLaidOff')
      assertEnterpriseManagementAuthority(current, event.authority, 'layoff');
    if (event.type === 'EnterpriseProductionLineSet')
      assertEnterpriseManagementAuthority(current, event.authority, 'produce');
    if (
      event.type === 'EnterpriseProductionLineAdded' ||
      event.type === 'EnterpriseProductionLineActiveSet' ||
      event.type === 'EnterpriseProductionLineRemoved'
    )
      assertEnterpriseManagementAuthority(current, event.authority, 'produce');
    if (event.type === 'EnterpriseClosed' && (event.authority || current.status !== 'bankrupt'))
      assertEnterpriseManagementAuthority(current, event.authority, 'close');
  }
  switch (event.type) {
    case 'EnterpriseControlChanged':
      return applyEnterpriseControlEvent(current, event);
    case 'EnterpriseManagerChanged':
      if (!isStateOwnedEnterprise(current)) {
        throw new Error('state-owned-enterprise-required');
      }
      if (current.status === 'closed') {
        throw new Error(refusal('enterprise is closed'));
      }
      return normalizeEnterpriseState({
        ...current,
        ownerAgentId: event.managerAgentId,
        ownershipShares: { [event.managerAgentId]: 1 },
      });
    case 'EnterpriseProductionEmploymentAssigned':
      return applyProductionEmploymentEvent(current, event);
    case 'EnterpriseEarnedPayrollEnabled':
    case 'EnterpriseEarnedWageRecorded':
    case 'EnterpriseEarnedWagePaid':
    case 'EnterpriseEarnedWageWrittenOff':
      return normalizeEnterpriseState(applyEarnedPayrollEvent(current, event));
    case 'EnterpriseMemberJoined':
      return normalizeEnterpriseState({
        ...current,
        employeeAgentIds: [...current.employeeAgentIds, event.agentId],
        ...(event.wageOffer === undefined
          ? {}
          : {
              employeeWageOffers: {
                ...current.employeeWageOffers,
                [event.agentId]: event.wageOffer,
              },
            }),
      });
    case 'EnterpriseFunded':
      return normalizeEnterpriseState({ ...current, balance: current.balance + event.amount });
    case 'EnterpriseServiceSaleRecorded':
      return normalizeEnterpriseState({
        ...current,
        balance: current.balance + event.amount,
        cumulativeSales: current.cumulativeSales + event.amount,
        retainedEarnings: (current.retainedEarnings ?? 0) + event.amount,
      });
    case 'EnterpriseSaleRecorded':
      return normalizeEnterpriseState({
        ...current,
        balance: current.balance + event.amount,
        cumulativeSales: current.cumulativeSales + event.amount,
        retainedEarnings: (current.retainedEarnings ?? 0) + event.amount,
        inventory: adjustInventory(current.inventory, event.commodityName, -event.quantity),
      });
    case 'EnterprisePurchaseRecorded':
      return normalizeEnterpriseState({
        ...current,
        balance: current.balance - event.amount,
        cumulativePurchases: current.cumulativePurchases + event.amount,
        retainedEarnings: (current.retainedEarnings ?? 0) - event.amount,
        inventory: adjustInventory(current.inventory, event.commodityName, event.quantity),
      });
    case 'EnterprisePayrollRecorded':
      if (current.earnedPayroll) throw Error('earned-payroll-requires-creditor-payment');
      return normalizeEnterpriseState({
        ...current,
        balance: current.balance - event.amount,
        cumulativeWages: current.cumulativeWages + event.amount,
        retainedEarnings: (current.retainedEarnings ?? 0) - event.amount,
      });
    case 'EnterpriseTaxRecorded':
      return normalizeEnterpriseState({
        ...current,
        balance: current.balance - event.amount,
        retainedEarnings: (current.retainedEarnings ?? 0) - event.amount,
      });
    case 'EnterpriseJobPostingUpdated':
      return normalizeEnterpriseState({
        ...current,
        jobPosting: { wageOffer: event.wageOffer, openSlots: event.openSlots },
      });
    case 'EnterpriseProductionLineSet':
      if (typeof event.recipeId !== 'string' || event.recipeId === '')
        throw Error('invalid-production-line');
      return normalizeEnterpriseState({
        ...current,
        productionRecipeId: event.recipeId,
        ...(event.industryTag === undefined || event.industryTag === ''
          ? {}
          : { industryTag: event.industryTag }),
      });
    case 'EnterpriseOperatingPolicyUpdated':
      assertValidEnterpriseOperatingPolicy(event.policy);
      return normalizeEnterpriseState({
        ...current,
        operatingPolicy: normalizeEnterpriseOperatingPolicy(event.policy),
      });
    case 'EnterprisePlaced': {
      const { placeId: _left, ...elsewhere } = current;
      void _left;
      return normalizeEnterpriseState(
        event.placeId === undefined ? elsewhere : { ...elsewhere, placeId: event.placeId },
      );
    }
    case 'EnterpriseProductionLineAdded': {
      assertEnterpriseProductionLine(event.line);
      if (event.line.createdBy !== current.ownerAgentId && !enterpriseRequiresManagement(current))
        throw Error('production-line-creator-mismatch');
      if (current.productionLines?.some((line) => line.lineId === event.line.lineId))
        throw Error(`production-line-exists:${event.line.lineId}`);
      return normalizeEnterpriseState({
        ...current,
        productionLines: [...(current.productionLines ?? []), structuredClone(event.line)],
      });
    }
    case 'EnterpriseProductionLineActiveSet': {
      const line = current.productionLines?.find((entry) => entry.lineId === event.lineId);
      if (line === undefined) throw Error(`production-line-unknown:${event.lineId}`);
      if (line.active === event.active) throw Error('production-line-state-unchanged');
      return normalizeEnterpriseState({
        ...current,
        productionLines: current.productionLines!.map((entry) =>
          entry.lineId === event.lineId ? { ...entry, active: event.active } : entry,
        ),
      });
    }
    case 'EnterpriseProductionLineRemoved': {
      if (!current.productionLines?.some((entry) => entry.lineId === event.lineId))
        throw Error(`production-line-unknown:${event.lineId}`);
      return normalizeEnterpriseState({
        ...current,
        productionLines: current.productionLines.filter((entry) => entry.lineId !== event.lineId),
      });
    }
    case 'EnterpriseEmployeeLeft':
    case 'EnterpriseEmployeeLaidOff':
      return normalizeEnterpriseState({
        ...current,
        employeeAgentIds: current.employeeAgentIds.filter((agentId) => agentId !== event.agentId),
      });
    case 'EnterpriseWageArrearsUpdated':
      if (current.earnedPayroll) throw Error('earned-payroll-requires-creditor-obligation');
      if (!Number.isFinite(event.nextArrears) || event.nextArrears < 0) {
        throw new Error('enterprise wage arrears must be non-negative finite');
      }
      return normalizeEnterpriseState({ ...current, wageArrears: event.nextArrears });
    case 'EnterpriseInsolvencyStarted':
      return normalizeEnterpriseState({
        ...current,
        status: 'insolvent',
        insolvencyStartedAt: event.evaluatedAt,
        lastSolvencyEvaluatedAt: event.evaluatedAt,
      });
    case 'EnterpriseSolvencyRestored':
      return normalizeEnterpriseState(
        withoutInsolvencyStartedAt({
          ...current,
          status: 'active',
          lastSolvencyEvaluatedAt: event.evaluatedAt,
        }),
      );
    case 'EnterpriseBankruptcyDeclared':
      return normalizeEnterpriseState({
        ...current,
        status: 'bankrupt',
        lastSolvencyEvaluatedAt: event.declaredAt,
      });
    case 'EnterpriseDividendPaid':
      return applyDividendFact(current, event);
    case 'EnterpriseClosed':
      if (hasProtectedEarnedLabor(current))
        throw Error(refusal('enterprise-earned-obligations-require-settlement'));
      return normalizeEnterpriseState({
        ...current,
        balance: 0,
        inventory: {},
        employeeAgentIds: [],
        status: 'closed',
        closedAt: event.closedAt,
      });
  }
}

function normalizeAndValidate(state: EnterpriseState): EnterpriseState {
  assertValidEnterpriseState(state);
  return normalizeEnterpriseState(state);
}

function accepted(event: EnterpriseDomainEvent): EnterpriseDecision {
  return { status: 'accepted', events: [event] };
}

function rejected(reason: RefusalReason): EnterpriseDecision {
  return { status: 'rejected', reason };
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative finite`);
  }
}

function adjustInventory(inventory: Inventory, commodityName: string, delta: number): Inventory {
  const next = (inventory[commodityName] ?? 0) + delta;
  if (next < 0) {
    throw new Error(`enterprise inventory cannot become negative for ${commodityName}`);
  }
  if (next === 0) {
    return Object.fromEntries(Object.entries(inventory).filter(([name]) => name !== commodityName));
  }
  return { ...inventory, [commodityName]: next };
}

function withoutInsolvencyStartedAt(state: EnterpriseState): EnterpriseState {
  const rest = { ...state };
  delete rest.insolvencyStartedAt;
  return rest;
}

export function ownershipPayments(input: {
  readonly enterprise: EnterpriseState;
  readonly totalAmount: number;
}): readonly { readonly agentId: AgentId; readonly amount: number }[] {
  const shares = normalizeEnterpriseState(input.enterprise).ownershipShares ?? {};
  const entries = Object.entries(shares).sort(([left], [right]) => left.localeCompare(right));
  let allocated = 0;
  return entries.map(([agentId, share], index) => {
    const amount =
      index === entries.length - 1 ? input.totalAmount - allocated : input.totalAmount * share;
    allocated += amount;
    return { agentId: asAgentId(agentId), amount };
  });
}

/**
 * Commerce cash into (+) or out of (-) an enterprise: the balance, retained earnings and its
 * books move together, so closing tax and dividends see the same profit. As a seller (`sale`)
 * cash in is gross sales; as a buyer (`purchase`, a firm buying stock in town) cash out is a
 * purchase and cash back (a refund) takes it back. Legacy states without `retainedEarnings` are
 * normalized by the usual rule first.
 */
export function applyEnterpriseCommerceCash(
  enterprise: EnterpriseState,
  amount: number,
  role: 'sale' | 'purchase' = 'sale',
): EnterpriseState {
  if (!Number.isFinite(amount)) throw Error('invalid-enterprise-commerce-cash');
  const normalized = normalizeEnterpriseState(enterprise);
  if (normalized.balance + amount < 0) throw Error('invalid-enterprise-commerce-cash');
  return normalizeEnterpriseState({
    ...normalized,
    balance: normalized.balance + amount,
    retainedEarnings: (normalized.retainedEarnings ?? 0) + amount,
    ...(role === 'purchase'
      ? { cumulativePurchases: normalized.cumulativePurchases - amount }
      : amount > 0
        ? { cumulativeSales: normalized.cumulativeSales + amount }
        : {}),
  });
}

function applyDividendFact(
  current: EnterpriseState,
  event: { totalAmount: number; paidAt: number },
): EnterpriseState {
  if (current.earnedPayroll !== undefined) {
    if (earnedPayrollArrears(current.earnedPayroll) > 0)
      throw Error('enterprise-earned-obligations-block-dividend');
    if (current.balance - event.totalAmount < activePayrollReserveCents(current))
      throw Error('enterprise-dividend-below-active-payroll-reserve');
  }
  return normalizeEnterpriseState({
    ...current,
    balance: current.balance - event.totalAmount,
    retainedEarnings: (current.retainedEarnings ?? 0) - event.totalAmount,
    cumulativeDividends: (current.cumulativeDividends ?? 0) + event.totalAmount,
    lastDividendPaidAt: event.paidAt,
  });
}
