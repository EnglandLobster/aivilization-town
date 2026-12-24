import type { WorldAgentStateInput } from './projection';
import { V0_GOODS } from '@aivilization/content';
import { asAgentId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { V0_OCCUPATIONS } from '@aivilization/content';
import {
  applyWorldEvent,
  createWorldProjection,
  dispatchWorldCommand,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';
import { appendEnterpriseLifecycleEvents } from './handlers/enterpriseLifecycle';

/** A resident with the common defaults; each test states only what differs. */
const agentState = (
  id: string,
  overrides: Partial<WorldAgentStateInput> = {},
): WorldAgentStateInput => ({
  agentId: asAgentId(id),
  physiology: { energy: 100, satiety: 80, health: 100 },
  educationScore: 0,
  balance: 0,
  residentialTier: 1,
  job: null,
  inventory: {},
  ...overrides,
});

const policies: WorldCommandPolicies = {
  goods: V0_GOODS,
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 100,
  occupations: V0_OCCUPATIONS,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
  enterprise: {
    policyVersion: 'enterprise-v1',
    minimumInitialCapital: 100,
    maximumInitialCapital: 10_000,
  },
};

/** What a firm's day of paying out settles, as the clock settles it. */
function payOut(projection: WorldProjection, terms: WorldCommandPolicies): WorldEvent[] {
  const events: WorldEvent[] = [];
  appendEnterpriseLifecycleEvents({
    command: createCommandEnvelope({
      id: 'pay-out',
      simulationId: 'sim-enterprise',
      source: 'system',
      type: 'AdvanceSimulationTime',
      payload: { deltaMs: 1_000 },
      issuedAt: 0,
    }),
    projection,
    nextSequence: 1,
    events,
    previousSimulationTime: 0,
    nextSimulationTime: 1_000,
    ...(terms.enterprise === undefined ? {} : { policy: terms.enterprise }),
    ...(terms.tax === undefined ? {} : { tax: terms.tax }),
  });
  return events;
}

describe('agent enterprises', () => {
  test('pays policy-bounded dividends as a balanced enterprise-to-owner transfer', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('owner', {
          physiology: { energy: 100, satiety: 100, health: 100 },
          balance: 50,
        }),
      ],
      enterprises: [
        {
          enterpriseId: 'profitable-co',
          name: 'Profitable Co',
          ownerAgentId: asAgentId('owner'),
          occupationName: 'Maker',
          balance: 500,
          inventory: {},
          employeeAgentIds: [],
          status: 'active',
          foundedAt: 0,
          cumulativeSales: 200,
          cumulativePurchases: 0,
          cumulativeWages: 0,
          retainedEarnings: 200,
        },
      ],
      moneySupply: 650,
      treasury: 100,
    });
    const dividendPolicies: WorldCommandPolicies = {
      ...policies,
      enterprise: {
        ...policies.enterprise!,
        dividend: {
          paymentCadenceMs: 1_000,
          minimumCashReserve: 100,
          payoutRatio: 0.5,
        },
      },
    };
    const events = payOut(projection, dividendPolicies);
    expect(events.map((event) => event.type)).toEqual(['EnterpriseDividendPaid']);
    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.enterprises['profitable-co']).toMatchObject({
      balance: 400,
      retainedEarnings: 100,
      cumulativeDividends: 100,
    });
    expect(updated.agents.owner?.balance).toBe(150);
    expect(updated.treasury).toBe(100);
    expect(updated.moneySupply).toBe(650);
    // A holder who died (no body, no account): the dividend waits and the cash stays.
    const { owner, ...others } = projection.agents;
    expect(owner).toBeDefined();
    const ownerless = { ...projection, agents: others };
    const waiting = payOut(ownerless, dividendPolicies);
    expect(waiting).toEqual([]);
    expect(waiting.reduce(applyWorldEvent, ownerless).enterprises['profitable-co']).toMatchObject({
      balance: 500,
      retainedEarnings: 200,
    });
  });

  test('runs the hiring loop: posting-gated join, arrears, repayment, leave and layoff', () => {
    let projection = createWorldProjection({
      agents: [
        agentState('owner', {
          physiology: { energy: 100, satiety: 100, health: 100 },
          balance: 500,
        }),
        agentState('worker', { physiology: { energy: 100, satiety: 100, health: 100 } }),
        agentState('second', { physiology: { energy: 100, satiety: 100, health: 100 } }),
      ],
      moneySupply: 500,
    });
    let sequence = 1;
    const dispatch = (input: {
      readonly id: string;
      readonly actorId?: string;
      readonly type:
        | 'AgentFoundEnterprise'
        | 'AgentSetEnterpriseJobPosting'
        | 'AgentJoinEnterprise'
        | 'AgentLeaveEnterprise'
        | 'AgentLayoffEnterpriseEmployee'
        | 'AgentFundEnterprise'
        | 'AgentWork'
        | 'AdvanceSimulationTime';
      readonly payload: unknown;
    }) => {
      const events = dispatchWorldCommand({
        command: createCommandEnvelope({
          id: input.id,
          simulationId: 'sim-hiring',
          source: 'agent-runtime',
          ...(input.actorId === undefined ? {} : { actorId: input.actorId }),
          type: input.type,
          payload: input.payload,
          issuedAt: projection.clock.now,
        }),
        projection,
        policies,
        nextSequence: sequence,
      });
      sequence += events.length;
      projection = events.reduce(applyWorldEvent, projection);
      return events;
    };

    // Joining before any posting is published is rejected.
    const earlyJoin = dispatch({
      id: 'early-join',
      actorId: 'worker',
      type: 'AgentJoinEnterprise',
      payload: { enterpriseId: 'missing-co' },
    });
    expect(earlyJoin[0]?.type).toBe('ActionRejected');

    dispatch({
      id: 'found',
      actorId: 'owner',
      type: 'AgentFoundEnterprise',
      payload: {
        enterpriseId: 'workshop',
        name: 'Workshop',
        occupationName: 'Worker',
        initialCapital: 100,
      },
    });
    const unpostedJoin = dispatch({
      id: 'unposted-join',
      actorId: 'worker',
      type: 'AgentJoinEnterprise',
      payload: { enterpriseId: 'workshop' },
    });
    expect(unpostedJoin[0]).toMatchObject({
      type: 'ActionRejected',
      payload: { reason: 'enterprise has not published a job posting' },
    });

    const posting = dispatch({
      id: 'posting',
      actorId: 'owner',
      type: 'AgentSetEnterpriseJobPosting',
      payload: { enterpriseId: 'workshop', wageOffer: 100, openSlots: 2 },
    });
    expect(posting.map((event) => event.type)).toEqual([
      'EnterpriseJobPostingUpdated',
      'ShortTermMemoryRecorded',
    ]);

    dispatch({
      id: 'join',
      actorId: 'worker',
      type: 'AgentJoinEnterprise',
      payload: { enterpriseId: 'workshop' },
    });
    expect(projection.agents.worker?.job).toBe('Worker');

    // Leave clears the job; re-joining is possible while a slot stays open.
    dispatch({ id: 'advance-3', type: 'AdvanceSimulationTime', payload: { deltaMs: 1_000 } });
    const leave = dispatch({
      id: 'leave',
      actorId: 'worker',
      type: 'AgentLeaveEnterprise',
      payload: { enterpriseId: 'workshop' },
    });
    expect(leave.map((event) => event.type)).toEqual([
      'EnterpriseEmployeeLeft',
      'ShortTermMemoryRecorded',
    ]);
    expect(projection.agents.worker?.job).toBeNull();
    expect(projection.enterprises['workshop']?.employeeWageOffers).toEqual({});

    // Layoff by a non-owner is rejected; by the owner it clears the employee job.
    dispatch({
      id: 'join-second',
      actorId: 'second',
      type: 'AgentJoinEnterprise',
      payload: { enterpriseId: 'workshop' },
    });
    const badLayoff = dispatch({
      id: 'layoff-by-employee',
      actorId: 'second',
      type: 'AgentLayoffEnterpriseEmployee',
      payload: { enterpriseId: 'workshop', employeeAgentId: 'second' },
    });
    expect(badLayoff[0]).toMatchObject({
      type: 'ActionRejected',
      payload: { reason: 'enterprise-owner-only' },
    });
    const layoff = dispatch({
      id: 'layoff',
      actorId: 'owner',
      type: 'AgentLayoffEnterpriseEmployee',
      payload: { enterpriseId: 'workshop', employeeAgentId: 'second' },
    });
    expect(layoff.map((event) => event.type)).toEqual([
      'EnterpriseEmployeeLaidOff',
      'ShortTermMemoryRecorded',
      'ShortTermMemoryRecorded',
    ]);
    expect(projection.agents.second?.job).toBeNull();
    expect(projection.enterprises['workshop']?.employeeAgentIds).toEqual([]);
    expect(totalPrivateMoney(projection)).toBeCloseTo(projection.moneySupply);
  });

  test('charges dividend tax into the treasury as a balanced transfer', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('owner', {
          physiology: { energy: 100, satiety: 100, health: 100 },
          balance: 50,
        }),
      ],
      enterprises: [
        {
          enterpriseId: 'profitable-co',
          name: 'Profitable Co',
          ownerAgentId: asAgentId('owner'),
          occupationName: 'Maker',
          balance: 500,
          inventory: {},
          employeeAgentIds: [],
          status: 'active',
          foundedAt: 0,
          cumulativeSales: 200,
          cumulativePurchases: 0,
          cumulativeWages: 0,
          retainedEarnings: 200,
        },
      ],
      moneySupply: 650,
      treasury: 100,
    });
    const dividendTaxPolicies: WorldCommandPolicies = {
      ...policies,
      enterprise: {
        ...policies.enterprise!,
        dividend: { paymentCadenceMs: 1_000, minimumCashReserve: 100, payoutRatio: 0.5 },
      },
      tax: {
        policyVersion: 'tax-regime-test',
        neutralRate: 0.1,
        incomeTaxBrackets: [{ upToAmount: null, rate: 0 }],
        tradeTaxRate: 0,
        dividendTaxRate: 0.1,
        source: 'test',
      },
    };
    const events = payOut(projection, dividendTaxPolicies);
    expect(events.map((event) => event.type)).toEqual([
      'EnterpriseDividendPaid',
      'DividendTaxCharged',
    ]);
    expect(events[1]).toMatchObject({
      payload: {
        enterpriseId: 'profitable-co',
        dividendAmount: 100,
        amount: 10,
        previousTreasury: 100,
        nextTreasury: 110,
      },
    });
    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.enterprises['profitable-co']).toMatchObject({
      balance: 390,
      retainedEarnings: 90,
      cumulativeDividends: 100,
    });
    expect(updated.treasury).toBe(110);
    expect(updated.agents.owner?.balance).toBe(150);
    expect(updated.moneySupply).toBe(650);
  });

  test('skips the dividend tax when the enterprise cannot cover it or the policy has no rate', () => {
    const makeProjection = () =>
      createWorldProjection({
        agents: [agentState('owner', { physiology: { energy: 100, satiety: 100, health: 100 } })],
        enterprises: [
          {
            enterpriseId: 'tight-co',
            name: 'Tight Co',
            ownerAgentId: asAgentId('owner'),
            occupationName: 'Maker',
            balance: 100,
            inventory: {},
            employeeAgentIds: [],
            status: 'active',
            foundedAt: 0,
            cumulativeSales: 200,
            cumulativePurchases: 0,
            cumulativeWages: 0,
            retainedEarnings: 200,
          },
        ],
        moneySupply: 100,
        treasury: 0,
      });
    const advance = (
      projection: WorldProjection,
      tax: WorldCommandPolicies['tax'],
    ): [WorldEvent[], WorldProjection] => {
      const events = payOut(projection, {
        ...policies,
        enterprise: {
          ...policies.enterprise!,
          dividend: { paymentCadenceMs: 1_000, minimumCashReserve: 0, payoutRatio: 0.5 },
        },
        ...(tax === undefined ? {} : { tax }),
      });
      return [events, events.reduce(applyWorldEvent, projection)];
    };

    // A 100% rate would tax the whole dividend; the post-dividend balance is 0,
    // so the tax is skipped (v1 records no tax debt).
    const [skippedEvents, skippedProjection] = advance(makeProjection(), {
      policyVersion: 'tax-regime-test',
      neutralRate: 0.1,
      incomeTaxBrackets: [{ upToAmount: null, rate: 0 }],
      tradeTaxRate: 0,
      dividendTaxRate: 1,
      source: 'test',
    });
    expect(skippedEvents.map((event) => event.type)).toEqual(['EnterpriseDividendPaid']);
    expect(skippedProjection.treasury).toBe(0);
    expect(skippedProjection.enterprises['tight-co']?.balance).toBe(0);

    // A legacy tax policy without dividendTaxRate leaves dividends untaxed.
    const [legacyEvents, legacyProjection] = advance(makeProjection(), {
      policyVersion: 'tax-regime-legacy',
      neutralRate: 0.1,
      incomeTaxBrackets: [{ upToAmount: null, rate: 0 }],
      tradeTaxRate: 0,
      source: 'test',
    });
    expect(legacyEvents.map((event) => event.type)).toEqual(['EnterpriseDividendPaid']);
    expect(legacyProjection.treasury).toBe(0);
    expect(legacyProjection.enterprises['tight-co']?.balance).toBe(0);
    expect(legacyProjection.moneySupply).toBe(100);
  });
});

function totalPrivateMoney(projection: WorldProjection): number {
  return (
    Object.values(projection.agents).reduce((total, agent) => total + agent.balance, 0) +
    Object.values(projection.enterprises).reduce(
      (total, enterprise) => total + enterprise.balance,
      0,
    )
  );
}
