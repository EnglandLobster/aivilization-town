import { enterpriseDelegatedAuthority } from './control';
import { ownsAlone } from './control';
import type { Inventory } from '@aivilization/economy';
import { asAgentId, type AgentId, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  activePayrollReserveCents,
  applyEarnedPayrollEvent,
  earnedPayrollArrears,
  hasProtectedEarnedLabor,
  type EarnedPayrollEvent,
} from './earnedPayroll';
import {
  applyPartnersChanged,
  decisionProblem,
  dividedBy,
  sharesOf,
  type EnterprisePartnersChanged,
} from './partners';
import { assertValidEnterprisePolicy, type EnterprisePolicy } from './policy';
import {
  assertValidEnterpriseOperatingPolicy,
  assertValidEnterpriseState,
  isEnterpriseOperational,
  isStateOwnedEnterprise,
  normalizeEnterpriseOperatingPolicy,
  normalizeEnterpriseState,
  type EnterpriseOperatingPolicy,
  type EnterpriseOwnership,
  type EnterpriseState,
} from './model';

export type EnterpriseDomainEvent =
  | EnterprisePartnersChanged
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
    }
  /** enterprise-policy-v1: the owner or manager sets declarative pricing and auto-restock policy. */
  | {
      readonly type: 'EnterpriseOperatingPolicyUpdated';
      readonly policy: EnterpriseOperatingPolicy;
    }
  /** The firm moves into a place of business, or, without one, is out of the one it had. */
  | { readonly type: 'EnterprisePlaced'; readonly placeId?: string }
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
  | {
      readonly type: 'EnterprisePurchaseRecorded';
      readonly amount: number;
      readonly commodityName: string;
      readonly quantity: number;
      /** What it opens with: its holders' capital in goods, not a cost its sales must make up. */
      readonly openingStock?: true;
    }
  | { readonly type: 'EnterprisePayrollRecorded'; readonly amount: number }
  | { readonly type: 'EnterpriseTaxRecorded'; readonly amount: number }
  | {
      readonly type: 'EnterpriseJobPostingUpdated';
      readonly wageOffer: number;
      readonly openSlots: number;
      readonly occupationName?: string;
    }
  | { readonly type: 'EnterpriseEmployeeLeft'; readonly agentId: AgentId }
  | {
      readonly type: 'EnterpriseEmployeeLaidOff';
      readonly agentId: AgentId;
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
      /** How much of it was no profit but what had been put in. */
      readonly returnedCapital?: number;
      readonly paidAt: number;
    }
  | {
      readonly type: 'EnterpriseClosed';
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
  /** What the others who open it put in, beside `initialCapital`. */
  readonly partnersCapital?: number;
  /** A purse kept together does no business, and needs no capital to start one. */
  readonly purse?: boolean;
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
  const together = input.initialCapital + (input.partnersCapital ?? 0);
  if (
    (input.purse !== true && together < input.policy.minimumInitialCapital) ||
    together > input.policy.maximumInitialCapital
  ) {
    return rejected(
      refusal('capital-out-of-range', {
        fromCents: input.policy.minimumInitialCapital,
        toCents: input.policy.maximumInitialCapital,
      }),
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
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  const authority = ownsAlone(enterprise, input.actorAgentId);
  const delegated =
    !authority && enterpriseDelegatedAuthority(enterprise, input.actorAgentId, 'produce');
  if (!authority && !delegated) return rejected(refusal('enterprise-owner-only'));
  if (enterprise.productionRecipeId === input.recipeId) return rejected(refusal('already-making'));
  return accepted({
    type: 'EnterpriseProductionLineSet',
    recipeId: input.recipeId,
  });
}

/** Whether this person may move the firm to another place of business. */
export function decideMoveEnterprise(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  readonly placeId: string;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  // The town runs its utilities where they stand.
  if (isStateOwnedEnterprise(enterprise) || !ownsAlone(enterprise, input.actorAgentId))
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
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise))
    return rejected(refusal('enterprise is bankrupt or closed'));
  const authority = ownsAlone(enterprise, input.actorAgentId);
  const delegated =
    !authority && enterpriseDelegatedAuthority(enterprise, input.actorAgentId, 'trade');
  if (!authority && !delegated) return rejected(refusal('enterprise-owner-only'));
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
  readonly wageOffer: number;
  readonly openSlots: number;
  readonly occupationName?: string;
  /** How many people its workplace holds; absent: nothing known to limit it. */
  readonly workplaceHolds?: number;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (!isEnterpriseOperational(enterprise)) {
    return rejected(refusal('enterprise is bankrupt or closed'));
  }
  const authority = ownsAlone(enterprise, input.actorAgentId);
  const delegated =
    !authority && enterpriseDelegatedAuthority(enterprise, input.actorAgentId, 'post-job');
  if (!authority && !delegated) {
    return rejected(refusal('enterprise-owner-only'));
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
    wageOffer: input.wageOffer,
    openSlots: input.openSlots,
    ...(input.occupationName === undefined ? {} : { occupationName: input.occupationName }),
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
  readonly employeeAgentId: AgentId;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (enterprise.status === 'closed') {
    return rejected(refusal('enterprise is closed'));
  }
  const authority = ownsAlone(enterprise, input.actorAgentId);
  if (!authority) {
    return rejected(refusal('enterprise-owner-only'));
  }
  if (!enterprise.employeeAgentIds.includes(input.employeeAgentId)) {
    return rejected(refusal('agent is not an enterprise employee'));
  }
  return accepted({
    type: 'EnterpriseEmployeeLaidOff',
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

export function decideCloseEnterprise(input: {
  readonly enterprise: EnterpriseState;
  readonly actorAgentId: AgentId;
  /** Whoever of its holders signed that it ends; `actorAgentId` does by asking. */
  readonly signedBy?: readonly string[];
  readonly closedAt: number;
}): EnterpriseDecision {
  const enterprise = normalizeAndValidate(input.enterprise);
  if (enterprise.status === 'closed') {
    return rejected(refusal('enterprise is already closed'));
  }
  if (isStateOwnedEnterprise(enterprise)) {
    return rejected(refusal('state-owned-enterprise-cannot-close'));
  }
  const authority = ownsAlone(enterprise, input.actorAgentId);
  const problem = decisionProblem({
    enterprise,
    actorId: input.actorAgentId,
    ...(input.signedBy === undefined ? {} : { signedBy: input.signedBy }),
  });
  if (problem !== undefined) return rejected(problem);
  if (hasProtectedEarnedLabor(enterprise))
    return rejected(refusal('enterprise-earned-obligations-require-settlement'));
  return accepted({
    type: 'EnterpriseClosed',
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
  switch (event.type) {
    case 'EnterprisePartnersChanged':
      return applyPartnersChanged(current, event);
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
        ...(event.openingStock === true
          ? {}
          : {
              cumulativePurchases: current.cumulativePurchases + event.amount,
              retainedEarnings: (current.retainedEarnings ?? 0) - event.amount,
            }),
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
        jobPosting: {
          wageOffer: event.wageOffer,
          openSlots: event.openSlots,
          ...(event.occupationName === undefined ? {} : { occupationName: event.occupationName }),
        },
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
  return dividedBy(input.totalAmount, sharesOf(input.enterprise))
    .filter(({ amount }) => amount > 0)
    .map(({ id, amount }) => ({ agentId: asAgentId(id), amount }));
}

/**
 * Commerce cash into (+) or out of (-) an enterprise: the balance, retained earnings and its
 * books move together, so closing tax and dividends see the same profit. What it is, whoever moves
 * it has to say:
 * - `sale`: somebody paid for its goods, its work or its rooms, and `cumulativeSales`, the one count
 *   of what a firm sold, goes up; money given back takes it down again;
 * - `purchase`: it bought goods, and cash back (a refund) takes that back;
 * - `running`: what it costs or brings to be open: rent, fees, bills, grants, gifts, fines;
 * - `held`: money it keeps for somebody and has to give back (a tenant's deposit): no profit.
 * Every movement of a firm's cash that is no capital goes through here, or an owner reads a profit
 * that is none. Legacy states without `retainedEarnings` are normalized by the usual rule first.
 */
export type FirmCashRole = 'sale' | 'purchase' | 'running' | 'held';
export function applyEnterpriseCommerceCash(
  enterprise: EnterpriseState,
  amount: number,
  role: FirmCashRole,
): EnterpriseState {
  if (!Number.isFinite(amount)) throw Error('invalid-enterprise-commerce-cash');
  const normalized = normalizeEnterpriseState(enterprise);
  if (normalized.balance + amount < 0) throw Error('invalid-enterprise-commerce-cash');
  return normalizeEnterpriseState({
    ...normalized,
    balance: normalized.balance + amount,
    ...(role === 'held' ? {} : { retainedEarnings: (normalized.retainedEarnings ?? 0) + amount }),
    ...(role === 'purchase'
      ? { cumulativePurchases: normalized.cumulativePurchases - amount }
      : role === 'sale'
        ? { cumulativeSales: normalized.cumulativeSales + amount }
        : {}),
  });
}

function applyDividendFact(
  current: EnterpriseState,
  event: { totalAmount: number; returnedCapital?: number; paidAt: number },
): EnterpriseState {
  const profit = event.totalAmount - (event.returnedCapital ?? 0);
  if (current.earnedPayroll !== undefined) {
    if (earnedPayrollArrears(current.earnedPayroll) > 0)
      throw Error('enterprise-earned-obligations-block-dividend');
    if (current.balance - event.totalAmount < activePayrollReserveCents(current))
      throw Error('enterprise-dividend-below-active-payroll-reserve');
  }
  return normalizeEnterpriseState({
    ...current,
    balance: current.balance - event.totalAmount,
    retainedEarnings: (current.retainedEarnings ?? 0) - profit,
    cumulativeDividends: (current.cumulativeDividends ?? 0) + profit,
    lastDividendPaidAt: event.paidAt,
  });
}
