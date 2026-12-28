import { asAgentId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  applyEnterpriseDomainEvent,
  decideFoundEnterprise,
  decideJoinEnterprise,
  decideLayoffEmployee,
  decideLeaveEnterprise,
  decideSetEnterpriseJobPosting,
} from './aggregate';
import { evaluateEnterpriseLifecycle } from './lifecycle';
import { normalizeEnterpriseState } from './model';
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
  test('owns founding and membership invariants', () => {
    const founded = decideFoundEnterprise({
      existing: undefined,
      enterpriseId: 'firm',
      name: 'Firm',
      ownerAgentId: ownerId,
      occupationName: 'Maker',
      initialCapital: 200,
      occurredAt: 0,
      policy,
    });
    expect(founded.status).toBe('accepted');
    if (founded.status !== 'accepted') return;
    let state: EnterpriseState | undefined;
    for (const event of founded.events) {
      state = applyEnterpriseDomainEvent(state, event);
    }
    expect(state).toBeDefined();
    if (state === undefined) return;
    expect(state).toMatchObject({
      enterpriseId: 'firm',
      balance: 200,
      status: 'active',
      ownershipShares: { owner: 1 },
    });
    // Hiring requires a published job posting first.
    expect(decideJoinEnterprise({ enterprise: state, agentId: asAgentId('worker') }).status).toBe(
      'rejected',
    );
    const posted = decideSetEnterpriseJobPosting({
      enterprise: state,
      actorAgentId: ownerId,
      wageOffer: 50,
      openSlots: 2,
    });
    expect(posted.status).toBe('accepted');
    if (posted.status !== 'accepted') return;
    const withPosting = posted.events.reduce(applyEnterpriseDomainEvent, state);
    const joined = decideJoinEnterprise({ enterprise: withPosting, agentId: asAgentId('worker') });
    expect(joined.status).toBe('accepted');
    if (joined.status !== 'accepted') return;
    expect(joined.events[0]).toMatchObject({ type: 'EnterpriseMemberJoined', wageOffer: 50 });
  });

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

  test('joining requires an open posted slot and records the contracted wage', () => {
    const posted = enterprise({ jobPosting: { wageOffer: 50, openSlots: 1 } });
    const firstJoin = decideJoinEnterprise({ enterprise: posted, agentId: asAgentId('worker') });
    expect(firstJoin.status).toBe('accepted');
    if (firstJoin.status !== 'accepted') return;
    const afterJoin = firstJoin.events.reduce(applyEnterpriseDomainEvent, posted);
    expect(afterJoin.employeeAgentIds).toEqual(['worker']);
    expect(afterJoin.employeeWageOffers).toEqual({ worker: 50 });

    // The single posted slot is now filled.
    expect(decideJoinEnterprise({ enterprise: afterJoin, agentId: asAgentId('second') })).toEqual({
      status: 'rejected',
      reason: 'enterprise job posting has no open slots',
    });
    // Legacy members without a recorded offer keep working under the wage regime.
    const legacyMember = normalizeEnterpriseState(
      enterprise({ employeeAgentIds: [asAgentId('legacy')] }),
    );
    expect(legacyMember.employeeWageOffers).toEqual({});
    expect(legacyMember.wageArrears).toBe(0);
  });

  test('leaving and layoffs remove membership and the contracted wage', () => {
    const workerId = asAgentId('worker');
    const state = enterprise({
      employeeAgentIds: [workerId],
      employeeWageOffers: { worker: 50 },
      jobPosting: { wageOffer: 50, openSlots: 2 },
    });

    expect(decideLeaveEnterprise({ enterprise: state, agentId: asAgentId('stranger') })).toEqual({
      status: 'rejected',
      reason: 'agent is not an enterprise employee',
    });
    expect(
      decideLayoffEmployee({
        enterprise: state,
        actorAgentId: asAgentId('stranger'),
        employeeAgentId: workerId,
      }),
    ).toEqual({ status: 'rejected', reason: 'enterprise-owner-only' });
    expect(
      decideLayoffEmployee({
        enterprise: enterprise({ status: 'closed' }),
        actorAgentId: ownerId,
        employeeAgentId: workerId,
      }),
    ).toEqual({ status: 'rejected', reason: 'enterprise is closed' });

    const left = decideLeaveEnterprise({ enterprise: state, agentId: workerId });
    expect(left.status).toBe('accepted');
    if (left.status !== 'accepted') return;
    const afterLeave = left.events.reduce(applyEnterpriseDomainEvent, state);
    expect(afterLeave.employeeAgentIds).toEqual([]);
    expect(afterLeave.employeeWageOffers).toEqual({});

    const laidOff = decideLayoffEmployee({
      enterprise: state,
      actorAgentId: ownerId,
      employeeAgentId: workerId,
    });
    expect(laidOff.status).toBe('accepted');
    if (laidOff.status !== 'accepted') return;
    expect(laidOff.events[0]).toEqual({ type: 'EnterpriseEmployeeLaidOff', agentId: workerId });
    const afterLayoff = laidOff.events.reduce(applyEnterpriseDomainEvent, state);
    expect(afterLayoff.employeeAgentIds).toEqual([]);
    expect(afterLayoff.employeeWageOffers).toEqual({});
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
