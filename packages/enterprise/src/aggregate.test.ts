import { asAgentId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { applyEnterpriseDomainEvent, decideSetEnterpriseJobPosting } from './aggregate';
import { evaluateEnterpriseLifecycle } from './lifecycle';
import type { EnterprisePolicy } from './policy';
import type { EnterpriseState } from './model';

const ownerId = asAgentId('owner');
const policy: EnterprisePolicy = {
  policyVersion: 'enterprise-v2',
  minimumInitialCapital: 100,
  maximumInitialCapital: 10_000,
  dividend: {
    paymentCadenceMs: 1_000,
    minimumCashReserve: 100,
    payoutRatio: 0.5,
  },
};

describe('enterprise aggregate', () => {
  test('pays dividends only from profit and cash above the reserve', () => {
    const state = enterprise({
      balance: 180,
      retainedEarnings: 200,
      ownershipShares: { owner: 0.75, investor: 0.25 },
    });
    const decision = evaluateEnterpriseLifecycle({ enterprise: state, evaluatedAt: 1_000, policy });
    expect(decision.events).toEqual([
      { type: 'EnterpriseDividendPaid', totalAmount: 80, paidAt: 1_000 },
    ]);
    expect(decision.dividendPayments).toEqual([
      { agentId: asAgentId('investor'), amount: 20 },
      { agentId: ownerId, amount: 60 },
    ]);
  });
});

describe('enterprise hiring decisions', () => {
  test('only the owner can publish a posting, within its workplace and operational status', () => {
    const state = enterprise();
    expect(
      decideSetEnterpriseJobPosting({
        enterprise: state,
        actorAgentId: asAgentId('intruder'),
        wageOffer: 50,
        openSlots: 1,
      }),
    ).toEqual({ status: 'rejected', reason: 'enterprise-owner-only' });
    expect(
      decideSetEnterpriseJobPosting({
        enterprise: state,
        actorAgentId: ownerId,
        wageOffer: 0,
        openSlots: 1,
      }).status,
    ).toBe('rejected');
    expect(
      decideSetEnterpriseJobPosting({
        enterprise: state,
        actorAgentId: ownerId,
        wageOffer: 50,
        openSlots: 6,
        workplaceHolds: 5,
      }),
    ).toMatchObject({ status: 'rejected' });
    expect(
      decideSetEnterpriseJobPosting({
        enterprise: enterprise({ status: 'closed' }),
        actorAgentId: ownerId,
        wageOffer: 50,
        openSlots: 1,
      }),
    ).toEqual({ status: 'rejected', reason: 'enterprise is bankrupt or closed' });

    const acceptedDecision = decideSetEnterpriseJobPosting({
      enterprise: state,
      actorAgentId: ownerId,
      wageOffer: 50,
      openSlots: 2,
    });
    expect(acceptedDecision.status).toBe('accepted');
    if (acceptedDecision.status !== 'accepted') return;
    const replayed = acceptedDecision.events.reduce(applyEnterpriseDomainEvent, state);
    expect(replayed.jobPosting).toEqual({ wageOffer: 50, openSlots: 2 });
  });
});

function enterprise(overrides: Partial<EnterpriseState> = {}): EnterpriseState {
  return {
    enterpriseId: 'firm',
    name: 'Firm',
    ownerAgentId: ownerId,
    managingIds: [ownerId],
    occupationName: 'Maker',
    balance: 200,
    inventory: {},
    employeeAgentIds: [],
    status: 'active',
    foundedAt: 0,
    cumulativeSales: 200,
    cumulativePurchases: 0,
    cumulativeWages: 0,
    ...overrides,
  };
}
