import { asAgentId, refusalCodeOf } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  BANKRUPTCY_RULES,
  computeLiquidationDistribution,
  decideOpenBankruptcy,
  decideVoteBankruptcyPlan,
} from './bankruptcy';
import type { EnterpriseState } from './model';

function firm(overrides: Partial<EnterpriseState> = {}): EnterpriseState {
  return {
    enterpriseId: 'f1',
    name: '测试铺',
    ownerAgentId: asAgentId('boss'),
    occupationName: '零售',
    balance: 100_000,
    inventory: {},
    employeeAgentIds: [],
    status: 'active',
    foundedAt: 0,
    cumulativeSales: 0,
    cumulativePurchases: 0,
    cumulativeWages: 0,
    ...overrides,
  };
}

const claims = [
  {
    id: 'bank',
    creditorId: 'bank',
    voterId: 'mayor',
    amountCents: 600_000,
    class: 'unsecured',
    source: { kind: 'bank-loan' as const, id: 'l1' },
  },
  {
    id: 'w1',
    creditorId: 'w1',
    voterId: 'w1',
    amountCents: 150_000,
    class: 'wages',
    source: { kind: 'wage' as const, id: 'c1' },
  },
  {
    id: 'w2',
    creditorId: 'w2',
    voterId: 'w2',
    amountCents: 100_000,
    class: 'wages',
    source: { kind: 'wage' as const, id: 'c2' },
  },
  {
    id: 'w3',
    creditorId: 'w3',
    voterId: 'w3',
    amountCents: 150_000,
    class: 'wages',
    source: { kind: 'wage' as const, id: 'c3' },
  },
];

describe('firm bankruptcy domain rules', () => {
  test('waterfall pays secured pot first, then classes in order, to the cent with spillover', () => {
    const result = computeLiquidationDistribution({
      claims: [
        { id: 's', creditorId: 'bank', class: 'unsecured', amountCents: 500, securedGroupId: 'g' },
        { id: 'w', creditorId: 'worker', class: 'wages', amountCents: 401 },
        { id: 't', creditorId: 'public', class: 'tax-social', amountCents: 300 },
        { id: 'u1', creditorId: 'c1', class: 'unsecured', amountCents: 301 },
        { id: 'u2', creditorId: 'c2', class: 'unsecured', amountCents: 307 },
      ],
      securedProceedsCents: { g: 650 },
      generalPoolCents: 500,
      priorityOrder: BANKRUPTCY_RULES.priorityOrder,
    });
    // Secured claim takes 500 of 650 pot, 150 spills into pool; pool starts at 650.
    expect(result.securedPaidByClaimId['s']).toBe(500);
    expect(result.poolPaidByClaimId['s'] ?? 0).toBe(0);
    expect(result.poolPaidByClaimId['w']).toBe(401);
    expect(result.poolPaidByClaimId['t']).toBe(249);
    expect(result.poolPaidByClaimId['u1']).toBe(0);
    expect(result.poolPaidByClaimId['u2']).toBe(0);
    expect(result.residualCents).toBe(0);

    const exact = computeLiquidationDistribution({
      claims: [
        { id: 'a', creditorId: 'a', class: 'unsecured', amountCents: 333 },
        { id: 'b', creditorId: 'b', class: 'unsecured', amountCents: 333 },
        { id: 'c', creditorId: 'c', class: 'unsecured', amountCents: 335 },
      ],
      securedProceedsCents: {},
      generalPoolCents: 101,
      priorityOrder: BANKRUPTCY_RULES.priorityOrder,
    });
    const sum = Object.values(exact.poolPaidByClaimId).reduce((x, y) => x + y, 0);
    expect(sum).toBe(101);
    expect(exact.residualCents).toBe(0);
    expect(Object.values(exact.poolPaidByClaimId).every((v) => v >= 33)).toBe(true);
  });

  test('SOE and non-insolvent or non-party filings refused; exactly half debt is not majority', () => {
    const soe = decideOpenBankruptcy({
      enterprise: firm({ ownership: 'state-owned' }),
      actorId: 'boss',
      caseId: 'BK1',
      claims,
      liabilitiesCents: 1_000_000,
      assetsCents: 1,
      overdueCents: 10,
      at: 1_000,
      planVoteMs: 1000,
    });
    expect(soe.status).toBe('rejected');
    if (soe.status === 'rejected')
      expect(refusalCodeOf(soe.reason)).toBe('state-owned-enterprise-cannot-close');

    const nonParty = decideOpenBankruptcy({
      enterprise: firm(),
      actorId: 'stranger',
      caseId: 'BK2',
      claims,
      liabilitiesCents: 1_000_000,
      assetsCents: 1,
      overdueCents: 10,
      at: 1_000,
      planVoteMs: 1000,
    });
    expect(nonParty.status).toBe('rejected');

    const opened = decideOpenBankruptcy({
      enterprise: firm(),
      actorId: 'boss',
      caseId: 'BK3',
      claims,
      liabilitiesCents: 1_000_000,
      assetsCents: 1,
      overdueCents: 10,
      at: 1_000,
      planVoteMs: 100_000,
      plan: { extendDays: 10, reducePercent: 20 },
    });
    expect(opened.status).toBe('accepted');
    if (opened.status !== 'accepted') return;
    const bk = opened.bankruptcy;
    // 40% yes (w1 + w2) fails; adding mayor (60%) takes it to 100% and passes.
    const v1 = decideVoteBankruptcyPlan({
      bankruptcy: bk,
      actorId: 'w1',
      choice: 'yes',
      at: 1_100,
    });
    const v2 = decideVoteBankruptcyPlan({
      bankruptcy: v1.status === 'accepted' ? v1.bankruptcy : bk,
      actorId: 'w2',
      choice: 'yes',
      at: 1_200,
    });
    expect(v2.status === 'accepted' && v2.passed).toBe(false);
    const v3 = decideVoteBankruptcyPlan({
      bankruptcy: v2.status === 'accepted' ? v2.bankruptcy : bk,
      actorId: 'mayor',
      choice: 'yes',
      at: 1_300,
    });
    expect(v3.status === 'accepted' && v3.passed).toBe(true);
    expect(v3.status === 'accepted' && v3.bankruptcy.outcome).toBe('restructured');

    const exactHalf = decideOpenBankruptcy({
      enterprise: firm(),
      actorId: 'boss',
      caseId: 'BK4',
      claims: [
        {
          id: 'a',
          creditorId: 'a',
          voterId: 'a',
          amountCents: 500,
          class: 'unsecured',
          source: { kind: 'bank-loan', id: 'x' },
        },
        {
          id: 'b',
          creditorId: 'b',
          voterId: 'b',
          amountCents: 500,
          class: 'unsecured',
          source: { kind: 'bank-loan', id: 'y' },
        },
      ],
      liabilitiesCents: 1000,
      assetsCents: 1,
      overdueCents: 1000,
      at: 1_000,
      planVoteMs: 100_000,
      plan: { extendDays: 5, reducePercent: 0 },
    });
    if (exactHalf.status !== 'accepted') throw new Error('expected exact-half case to open');
    const halfYes = decideVoteBankruptcyPlan({
      bankruptcy: exactHalf.bankruptcy,
      actorId: 'a',
      choice: 'yes',
      at: 1_050,
    });
    expect(halfYes.status === 'accepted' && halfYes.passed).toBe(false);
  });
});
