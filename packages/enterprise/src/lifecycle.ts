import { ownershipPayments, type EnterpriseDomainEvent } from './aggregate';
import type { AgentId } from '@aivilization/sim-core';
import { hasProtectedEarnedLabor } from './earnedPayroll';
import {
  isStateOwnedEnterprise,
  nobodyActsAlone,
  normalizeEnterpriseState,
  type EnterpriseState,
} from './model';
import { assertValidEnterprisePolicy, type EnterprisePolicy } from './policy';

export type EnterpriseLifecycleDecision = {
  readonly events: readonly EnterpriseDomainEvent[];
  readonly dividendPayments: readonly {
    readonly agentId: AgentId;
    readonly amount: number;
  }[];
};

export function evaluateEnterpriseLifecycle(input: {
  readonly enterprise: EnterpriseState;
  readonly evaluatedAt: number;
  readonly policy: EnterprisePolicy;
}): EnterpriseLifecycleDecision {
  assertValidEnterprisePolicy(input.policy);
  const enterprise = normalizeEnterpriseState(input.enterprise);
  // State-owned enterprises cannot auto-bankrupt/close or distribute private dividends.
  if (isStateOwnedEnterprise(enterprise)) {
    return { events: [], dividendPayments: [] };
  }
  if (enterprise.bankruptcy !== undefined && enterprise.bankruptcy.phase !== 'done') {
    return { events: [], dividendPayments: [] };
  }
  const events: EnterpriseDomainEvent[] = [];

  const dividend = input.policy.dividend;
  if (
    dividend !== undefined &&
    enterprise.status === 'active' &&
    !nobodyActsAlone(enterprise) &&
    !hasProtectedEarnedLabor(enterprise) &&
    isCadenceDue(
      enterprise.lastDividendPaidAt ?? enterprise.foundedAt,
      input.evaluatedAt,
      dividend.paymentCadenceMs,
    )
  ) {
    const distributableProfit = Math.max(0, enterprise.retainedEarnings ?? 0);
    const availableCash = Math.max(0, enterprise.balance - dividend.minimumCashReserve);
    const totalAmount = Math.floor(
      Math.min(distributableProfit * dividend.payoutRatio, availableCash),
    );
    if (totalAmount > 0) {
      events.push({ type: 'EnterpriseDividendPaid', totalAmount, paidAt: input.evaluatedAt });
      return { events, dividendPayments: ownershipPayments({ enterprise, totalAmount }) };
    }
  }
  return { events, dividendPayments: [] };
}

function isCadenceDue(previousAt: number, currentAt: number, cadenceMs: number): boolean {
  return currentAt > previousAt && currentAt % cadenceMs === 0;
}
