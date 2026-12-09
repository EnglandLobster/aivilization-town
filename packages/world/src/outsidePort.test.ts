import { asAgentId } from '@aivilization/sim-core';
import {
  balanceOfPaymentsReport,
  boundaryFlowsOfTransaction,
  type OutsidePortV3Terms,
} from '@aivilization/economy';
import { describe, expect, test } from 'vitest';
import {
  applyPortTradeSettledV3,
  createWorldProjection,
  handleAgentTradePortCommand,
  portTradeRemaining,
} from './index';

const terms: OutsidePortV3Terms = {
  version: 'outside-port-v3',
  currency: 'CNY',
  portDistanceKm: 10,
  freightPerKgKm: 0.5,
  goods: [
    {
      commodity: 'Apple',
      unitWeightKg: 1,
      path: { referencePrice: 10, meanReversion: 0.1, volatility: 0, min: 5, max: 20 },
      importMarkup: 0.1,
      exportDiscount: 0.1,
      dailyImportDepth: 2,
      dailyExportDepth: 3,
    },
  ],
};

const command = {
  id: 'cmd-1',
  simulationId: 'sim-port',
  issuedAt: 0,
  actorId: 'r1',
  payload: { commodity: 'Apple', direction: 'import' as const, quantity: 2 },
};

function world() {
  return createWorldProjection({
    agents: [
      {
        agentId: asAgentId('r1'),
        locationId: null,
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 1_000,
        residentialTier: 1,
        job: null,
        inventory: { Apple: 10 },
      },
    ],
    clock: { now: 0, tickDurationMs: 1_000 },
    moneySupply: 1_000,
  });
}

describe('outside-port-v3 handler', () => {
  test('an import settles at the seeded reference price and moves inventory and cash', () => {
    const before = world();
    const result = handleAgentTradePortCommand({
      command,
      projection: before,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    expect(result.status).toBe('accepted');
    if (result.status !== 'accepted') throw new Error('expected acceptance');
    expect(result.event.payload.unitPrice).toBeCloseTo(16);
    expect(result.event.payload.total).toBeCloseTo(32);
    expect(result.event.payload.referencePrice).toBe(10);
    expect(result.event.payload.transaction).toBeDefined();

    const after = applyPortTradeSettledV3(before, result.event);
    expect(after.agents.r1?.balance).toBe(968);
    expect(after.agents.r1?.inventory.Apple).toBe(12);
    expect(after.moneySupply).toBe(968);
  });

  test('an export removes inventory and receives outside cash', () => {
    const before = world();
    const result = handleAgentTradePortCommand({
      command: { ...command, payload: { commodity: 'Apple', direction: 'export', quantity: 3 } },
      projection: before,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    if (result.status !== 'accepted') throw new Error('expected acceptance');
    expect(result.event.payload.unitPrice).toBeCloseTo(4);
    const after = applyPortTradeSettledV3(before, result.event);
    expect(after.agents.r1?.balance).toBe(1_012);
    expect(after.agents.r1?.inventory.Apple).toBe(7);
    expect(after.moneySupply).toBe(1_012);
  });

  test('the depth limit rejects with the remaining quantity and changes nothing', () => {
    const before = world();
    const accepted = handleAgentTradePortCommand({
      command,
      projection: before,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    if (accepted.status !== 'accepted') throw new Error('expected acceptance');
    const after = applyPortTradeSettledV3(before, accepted.event);

    const rejected = handleAgentTradePortCommand({
      command: { ...command, payload: { commodity: 'Apple', direction: 'import', quantity: 1 } },
      projection: after,
      nextSequence: 2,
      terms,
      seed: 'port-seed',
      usage: accepted.usage,
    });
    expect(rejected.status).toBe('rejected');
    if (rejected.status !== 'rejected') throw new Error('expected rejection');
    expect(rejected.reason).toContain('depth');
    expect(rejected.remaining).toBe(0);
    expect(
      portTradeRemaining({ terms, commodity: 'Apple', direction: 'import', usage: accepted.usage }),
    ).toBe(0);
  });

  test('an enterprise trades from its own balance and inventory, and a closed one is refused', () => {
    const base = world();
    const enterprise = {
      enterpriseId: 'e1',
      name: 'Mill',
      ownerAgentId: asAgentId('r1'),
      occupationName: 'miller',
      balance: 1_000,
      inventory: { Apple: 5 },
      maxEmployees: 4,
      employeeAgentIds: [],
      status: 'active' as const,
      foundedAt: 0,
      cumulativeSales: 0,
      cumulativePurchases: 0,
      cumulativeWages: 0,
    };
    const withEnterprise = {
      ...base,
      enterprises: { e1: enterprise },
    };
    const result = handleAgentTradePortCommand({
      command: {
        ...command,
        payload: { commodity: 'Apple', direction: 'import', quantity: 1, asEnterpriseId: 'e1' },
      },
      projection: withEnterprise,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    if (result.status !== 'accepted') throw new Error('expected acceptance');
    const after = applyPortTradeSettledV3(withEnterprise, result.event);
    expect(after.enterprises.e1?.balance).toBe(984);
    expect(after.enterprises.e1?.inventory.Apple).toBe(6);
    expect(after.agents.r1?.balance).toBe(1_000);

    const closed = handleAgentTradePortCommand({
      command: {
        ...command,
        payload: { commodity: 'Apple', direction: 'import', quantity: 1, asEnterpriseId: 'e1' },
      },
      projection: {
        ...withEnterprise,
        enterprises: { e1: { ...enterprise, status: 'closed' as const } },
      },
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    expect(closed.status).toBe('rejected');
    if (closed.status !== 'rejected') throw new Error('expected rejection');
    expect(closed.reason).toContain('closed');

    const missing = handleAgentTradePortCommand({
      command: {
        ...command,
        payload: { commodity: 'Apple', direction: 'import', quantity: 1, asEnterpriseId: 'nope' },
      },
      projection: withEnterprise,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    expect(missing.status).toBe('rejected');
  });

  test('insufficient balance and inventory are refused before any event', () => {
    const poor = createWorldProjection({
      agents: [
        {
          agentId: asAgentId('r1'),
          locationId: null,
          physiology: { energy: 100, satiety: 100, health: 100 },
          educationScore: 0,
          balance: 1,
          residentialTier: 1,
          job: null,
          inventory: {},
        },
      ],
      clock: { now: 0, tickDurationMs: 1_000 },
      moneySupply: 1,
    });
    const noCash = handleAgentTradePortCommand({
      command,
      projection: poor,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    expect(noCash.status).toBe('rejected');
    if (noCash.status !== 'rejected') throw new Error('expected rejection');
    expect(noCash.reason).toContain('insufficient balance');

    const noGoods = handleAgentTradePortCommand({
      command: { ...command, payload: { commodity: 'Apple', direction: 'export', quantity: 1 } },
      projection: poor,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    expect(noGoods.status).toBe('rejected');
    if (noGoods.status !== 'rejected') throw new Error('expected rejection');
    expect(noGoods.reason).toContain('insufficient Apple');
  });
});

describe('port v3 boundary classification', () => {
  test('an import and an export classify as goods and reconcile with the money supply', () => {
    const before = world();
    const imported = handleAgentTradePortCommand({
      command,
      projection: before,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    if (imported.status !== 'accepted') throw new Error('expected acceptance');
    const afterImport = applyPortTradeSettledV3(before, imported.event);
    const importFlows = boundaryFlowsOfTransaction(imported.event.payload.transaction!, {
      at: 0,
      commodity: 'Apple',
    });
    expect(importFlows).toHaveLength(1);
    expect(importFlows[0]?.category).toBe('goods');
    expect(importFlows[0]?.direction).toBe('out');
    expect(importFlows[0]?.amount).toBeCloseTo(32);

    const exported = handleAgentTradePortCommand({
      command: { ...command, payload: { commodity: 'Apple', direction: 'export', quantity: 2 } },
      projection: afterImport,
      nextSequence: 2,
      terms,
      seed: 'port-seed',
      usage: imported.usage,
    });
    if (exported.status !== 'accepted') throw new Error('expected acceptance');
    const afterExport = applyPortTradeSettledV3(afterImport, exported.event);
    const report = balanceOfPaymentsReport({
      flows: [
        ...importFlows,
        ...boundaryFlowsOfTransaction(exported.event.payload.transaction!, {
          at: 0,
          commodity: 'Apple',
        }),
      ],
      source: {
        simulationId: 'sim-port',
        seed: 'port-seed',
        manifestDigest: 'digest',
      },
      evidence: 'scripted-town',
      window: { from: 0, to: 0 },
      currency: 'CNY',
      moneySupplyChange: afterExport.moneySupply - before.moneySupply,
    });
    expect(report.unclassified.count).toBe(0);
    expect(report.monetaryAuthority.net).toBe(0);
    expect(report.reconciliation.reconciled).toBe(true);
    expect(report.totals.byCategory.find((line) => line.category === 'goods')?.net).toBe(-32 + 8);
  });
});
