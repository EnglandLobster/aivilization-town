import type { WorldAgentStateInput } from './projection';
import { V0_GOODS } from '@aivilization/content';
import { asAgentId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { V0_OCCUPATIONS } from '@aivilization/content';
import {
  applyWorldEvent,
  createWorldProjection,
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
          managingIds: [asAgentId('owner')],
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
        incomeTaxBrackets: [{ upToAmount: null, rate: 0 }],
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
});
