import { describe, expect, test } from 'vitest';
import { createEventEnvelope, asAgentId, asLocationId } from '@aivilization/sim-core';
import type { PartnershipTerms } from '@aivilization/enterprise';
import type { GuaranteeTerms } from '@aivilization/credit';
import {
  applyHProjectionEvent,
  guaranteesVisibleTo,
  lowCashRemindersVisibleTo,
  skillTierV2ProjectionOf,
} from './hApplier';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import type { WorldEvent } from './events';

const START = 1_000;

function projection(): WorldProjection {
  return createWorldProjection({
    agents: [
      {
        agentId: asAgentId('r-a'),
        locationId: asLocationId('home'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 2_000,
        residentialTier: 1,
        job: 'manager',
        inventory: {},
      },
      {
        agentId: asAgentId('r-b'),
        locationId: asLocationId('home'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 1_000,
        residentialTier: 1,
        job: 'apprentice',
        inventory: {},
      },
    ],
    enterprises: [
      {
        enterpriseId: 'e-firm',
        name: 'firm',
        ownerAgentId: asAgentId('r-a'),
        occupationName: 'trade',
        balance: 500,
        inventory: {},
        maxEmployees: 2,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    ],
    locations: [
      {
        locationId: asLocationId('home'),
        name: 'home',
        kind: 'residence',
        activityAffinities: [],
        capacity: null,
      },
    ],
    moneySupply: 3_500,
    clock: { now: 0, tickDurationMs: 1_000 },
  });
}

function event(type: WorldEvent['type'], payload: unknown, sequence = 1): WorldEvent {
  return createEventEnvelope({
    id: `e-${sequence}`,
    simulationId: 'h-applier-test',
    type,
    payload,
    occurredAt: START,
    sequence,
  }) as WorldEvent;
}

const partnershipTerms = (): PartnershipTerms => ({
  version: 'partnership-v1',
  form: 'general',
  members: [
    { memberId: 'r-a', contribution: 400, profitShareBps: 6_000 },
    { memberId: 'r-b', contribution: 200, profitShareBps: 4_000 },
  ],
  jointLiability: true,
});

const guaranteeTerms = (): GuaranteeTerms => ({
  version: 'credit-guarantee-v1',
  guaranteeId: 'g-1',
  contractId: 'loan-1',
  guarantorId: 'r-b',
  debtorId: 'e-firm',
  creditorId: 'r-a',
  maxAmount: 300,
  agreedAt: START,
});

describe('Track H applier', () => {
  test('claims only its own facts and leaves an unrelated event to the next family', () => {
    const unrelated = event('ActionRejected', {
      agentId: asAgentId('r-a'),
      commandType: 'AdvanceSimulationTime',
      reason: 'x',
    });
    expect(applyHProjectionEvent(projection(), unrelated)).toBeUndefined();
  });

  test('records five-tier practice and certificate facts', () => {
    let state = projection();
    state = applyWorldEvent(
      state,
      event('SkillTierPracticeV2Recorded', {
        residentId: 'r-b',
        industryTag: 'food',
        hours: 4,
        accumulatedHours: 4,
        at: START,
      }),
    );
    state = applyWorldEvent(
      state,
      event('SkillTierCertificateV2Granted', {
        qualification: {
          version: 'skill-tiers-v2',
          residentId: 'r-b',
          industryTag: 'food',
          tier: 'apprentice',
          origin: 'practice',
          earnedAt: START,
        },
        evidence: { kind: 'practice', hours: 4 },
      }),
    );
    expect(
      Object.values(skillTierV2ProjectionOf(state)?.qualifications ?? {}).map((fact) => fact.tier),
    ).toEqual(['apprentice']);
    expect(() =>
      applyWorldEvent(
        state,
        event('SkillTierPracticeV2Recorded', {
          residentId: 'r-b',
          industryTag: 'food',
          hours: 4,
          accumulatedHours: 99,
          at: START,
        }),
      ),
    ).toThrow('practice-total');
  });

  test('moves a partnership contribution and refuses an unbalanced one', () => {
    let state = projection();
    state = applyWorldEvent(
      state,
      event('PartnershipFormed', {
        enterpriseId: 'e-firm',
        partnershipId: 'p-1',
        at: START,
        members: partnershipTerms().members,
        terms: partnershipTerms(),
      }),
    );
    state = applyWorldEvent(
      state,
      event('PartnershipContributionTransferred', {
        enterpriseId: 'e-firm',
        partnershipId: 'p-1',
        at: START,
        transaction: {
          transactionId: 'contribution',
          reason: 'partnership-contribution',
          entries: [
            { account: { accountId: 'agent:r-a', sector: 'agent' }, amount: -400 },
            { account: { accountId: 'agent:r-b', sector: 'agent' }, amount: -200 },
            { account: { accountId: 'enterprise:e-firm', sector: 'enterprise' }, amount: 600 },
          ],
        },
      }),
    );
    expect(state.agents['r-a']?.balance).toBe(1_600);
    expect(state.agents['r-b']?.balance).toBe(800);
    expect(state.enterprises['e-firm']?.balance).toBe(1_100);
    expect(() =>
      applyWorldEvent(
        state,
        event('PartnershipContributionTransferred', {
          enterpriseId: 'e-firm',
          partnershipId: 'p-1',
          at: START,
          transaction: {
            transactionId: 'bad',
            reason: 'partnership-contribution',
            entries: [
              { account: { accountId: 'agent:r-a', sector: 'agent' }, amount: -1 },
              { account: { accountId: 'enterprise:e-firm', sector: 'enterprise' }, amount: 2 },
            ],
          },
        }),
      ),
    ).toThrow('unbalanced');
  });

  test('guarantee recourse moves existing money, caps at the agreement, and stays visible per contract', () => {
    let state = projection();
    const terms = { ...guaranteeTerms(), creditorId: 'r-a' };
    state = applyWorldEvent(
      state,
      event('GuaranteeGiven', {
        guaranteeId: terms.guaranteeId,
        contractId: terms.contractId,
        at: START,
        change: 'given',
        terms,
      }),
    );
    state = applyWorldEvent(
      state,
      event('GuaranteeRecourseTaken', {
        guaranteeId: terms.guaranteeId,
        contractId: terms.contractId,
        at: START,
        change: 'recourse',
        amount: 300,
      }),
    );
    expect(state.agents['r-b']?.balance).toBe(700);
    expect(state.agents['r-a']?.balance).toBe(2_300);
    expect(guaranteesVisibleTo(state, 'r-b').map((guarantee) => guarantee.guaranteeId)).toEqual([
      'g-1',
    ]);
    expect(guaranteesVisibleTo(state, 'r-stranger')).toEqual([]);
    expect(() =>
      applyWorldEvent(
        state,
        event('GuaranteeRecourseTaken', {
          guaranteeId: terms.guaranteeId,
          contractId: terms.contractId,
          at: START,
          change: 'recourse',
          amount: 1,
        }),
      ),
    ).toThrow('recourse-above-cap');
  });

  test('a low-cash reminder is visible only to the owner and changes no status', () => {
    const state = applyWorldEvent(
      projection(),
      event('LowCashReminded', {
        enterpriseId: 'e-firm',
        at: START,
        balance: 500,
        threshold: 600,
      }),
    );
    expect(lowCashRemindersVisibleTo(state, 'r-a')).toHaveLength(1);
    expect(lowCashRemindersVisibleTo(state, 'r-b')).toHaveLength(0);
    expect(state.enterprises['e-firm']?.status).toBe('active');
    expect(state.enterprises['e-firm']?.balance).toBe(500);
  });
});
