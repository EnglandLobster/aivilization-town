import { asAgentId, asLocationId } from '@aivilization/sim-core';
import {
  COMMERCE_POLICY,
  COUNTER_POLICY,
  ENTERPRISE_SELLERS_POLICY,
  MARKET_STREET_POLICY,
  emptyCommerceState,
} from '@aivilization/commerce';
import {
  ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY,
  assessEnterpriseClosureDividendTax,
  type EnterpriseState,
} from '@aivilization/enterprise';
import { expect, test } from 'vitest';
import {
  applyWorldEvent,
  createWorldProjection,
  residentCommerceEvent,
  type WorldEvent,
  type WorldProjection,
} from './index';

/**
 * P1-8 review: enterprise commerce revenue moves retained earnings, so closing after a counter or
 * order sale pays the closure dividend tax on the real profit. Scripted only (`脚本`).
 */
const SIM = 'sim-phase-b-revenue';
function agent(id: string, balance = 100) {
  return {
    agentId: asAgentId(id),
    locationId: asLocationId('shop'),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance,
    residentialTier: 1,
    job: null,
    inventory: {},
  };
}
function enterprise(): EnterpriseState {
  return {
    enterpriseId: 'ent',
    name: 'Ent',
    ownerAgentId: asAgentId('owner'),
    occupationName: 'Trader',
    balance: 0,
    inventory: { Apple: 10 },
    maxEmployees: 4,
    employeeAgentIds: [],
    status: 'active',
    foundedAt: 0,
    cumulativeSales: 0,
    cumulativePurchases: 0,
    cumulativeWages: 0,
  };
}
function world(): WorldProjection {
  return {
    ...createWorldProjection({
      agents: [agent('owner'), agent('buyer')],
      enterprises: [enterprise()],
      locations: [
        {
          locationId: asLocationId('shop'),
          name: 'Shop',
          kind: 'market',
          activityAffinities: [],
          capacity: 20,
        },
      ],
      marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 }],
      clock: { now: 0, tickDurationMs: 1_000 },
    }),
    residentCommerce: emptyCommerceState(COMMERCE_POLICY, MARKET_STREET_POLICY, undefined, {
      enterpriseSellers: ENTERPRISE_SELLERS_POLICY,
      counter: COUNTER_POLICY,
    }),
  };
}

test('P1-8: a counter sale raises retained earnings and the closure tax sees the profit', () => {
  let w = world();
  const commit = (events: readonly WorldEvent[]) => {
    for (const event of events) w = applyWorldEvent(w, event);
  };
  const publish = residentCommerceEvent({
    projection: w,
    actorId: 'owner',
    command: {
      type: 'offers.publish',
      id: 'counter',
      kind: 'goods',
      commodity: 'Apple',
      description: 'counter',
      unitPrice: 10,
      maxQuantity: 2,
      placeId: 'shop',
      counter: true,
      shelf: 3,
      asEnterpriseId: 'ent',
    },
    requestId: 'publish',
    simulationId: SIM,
    nextSequence: 1,
  });
  expect(publish.accepted, JSON.stringify(publish)).toBe(true);
  if (!publish.accepted) return;
  commit(publish.events);
  const buy = residentCommerceEvent({
    projection: w,
    actorId: 'buyer',
    command: {
      type: 'orders.buy-now',
      id: 'sale',
      offerId: 'counter',
      offerRevision: 1,
      quantity: 2,
    },
    requestId: 'buy',
    simulationId: SIM,
    nextSequence: 10,
  });
  expect(buy.accepted, JSON.stringify(buy)).toBe(true);
  if (!buy.accepted) return;
  commit(buy.events);
  const ent = w.enterprises.ent!;
  expect(ent.balance).toBeCloseTo(20, 6);
  expect(ent.retainedEarnings).toBeCloseTo(20, 6);
  expect(ent.cumulativeSales).toBeCloseTo(20, 6);
  const tax = assessEnterpriseClosureDividendTax({
    enterprise: ent,
    dividendTaxRate: 0.1,
    inventoryValue: 0,
    policy: ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY,
  });
  expect(tax.taxableProfit).toBeCloseTo(20, 6);
  expect(tax.tax).toBeCloseTo(2, 6);
});
