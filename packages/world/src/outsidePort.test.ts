import { asAgentId } from '@aivilization/sim-core';
import { applyProcessV2Event, perishableSpoilageAt } from '@aivilization/materials';
import {
  balanceOfPaymentsReport,
  boundaryFlowsOfTransaction,
  type OutsidePortV3Terms,
} from '@aivilization/economy';
import { describe, expect, test } from 'vitest';
import {
  applyPortTradeSettledV3,
  createInMemoryLienPort,
  createWorldProjection,
  lienAllowsQuantityMove,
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

    // An open enterprise is not an account anyone may trade from: the caller must control it.
    const stranger = handleAgentTradePortCommand({
      command: {
        ...command,
        actorId: 'r2',
        payload: { commodity: 'Apple', direction: 'import', quantity: 1, asEnterpriseId: 'e1' },
      },
      projection: withEnterprise,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    expect(stranger).toEqual({
      status: 'rejected',
      reason: 'port-trade-not-authorized:e1',
      remaining: 0,
    });
    // A collective controller's approved decision, supplied by the authenticated edge, admits a
    // named manager for exactly this operation.
    const collective = {
      ...withEnterprise,
      enterprises: {
        e1: {
          ...enterprise,
          control: {
            policyVersion: 'resource-control-v1' as const,
            version: 1,
            at: 0,
            changedBy: 'r1',
            controller: { kind: 'collective' as const, id: 'coop' },
          },
        },
      },
    };
    const managed = handleAgentTradePortCommand({
      command: {
        ...command,
        actorId: 'r2',
        payload: { commodity: 'Apple', direction: 'export', quantity: 1, asEnterpriseId: 'e1' },
      },
      projection: collective,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
      authorize: (subject) =>
        subject.kind === 'collective' && subject.id === 'coop'
          ? { actorId: 'r2', decisionId: 'decision-1' }
          : undefined,
    });
    expect(managed.status).toBe('accepted');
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

describe('batch-aware port exports', () => {
  const processPolicy = {
    version: 'production-process-v2' as const,
    recipes: {
      version: 'production-process-v2' as const,
      recipes: [
        {
          version: 'production-process-v2' as const,
          id: 'grow-apple',
          inputs: {},
          outputs: { Apple: 1 },
          byproducts: {},
          skillRequirements: [{ tier: 'general' as const, workMs: 1_000 }],
          siteCapacity: { semantics: 'time-slot' as const, slots: 1, msPerSlot: 1_000 },
          tools: [],
          industryTag: 'agriculture',
        },
      ],
    },
    maxOpenSessions: 8,
    spoilageCheckpointMs: 1_000,
  };
  const batchState = (quantity: number, expiresAt: number) => {
    const enabled = applyProcessV2Event(undefined, {
      type: 'MaterialProcessV2Enabled',
      policy: processPolicy,
    });
    return applyProcessV2Event(enabled, {
      type: 'PerishableBatchAdded',
      batch: {
        batchId: 'apple-batch',
        commodity: 'Apple',
        quantity,
        producedAt: 0,
        expiresAt,
        ownerId: 'r1',
      },
    });
  };
  const withProcess = (processV2: ReturnType<typeof batchState>) => {
    const base = world();
    return {
      ...base,
      materials: {
        policy: {
          version: 'resident-materials-v2' as const,
          control: {
            version: 'resource-control-v1' as const,
            maxOfferHorizonMs: 1,
            maxTermsChars: 1,
          },
          maxStocksPerController: 1,
          maxStocks: 1,
          maxJobsPerStock: 1,
          maxJobs: 1,
          maxKinds: 10,
          maxQuantity: 1_000,
          maxBatch: 1_000,
          maxWorkers: 10,
          maxShiftMs: 1_000,
          settlementIntervalMs: 1_000,
          recipes: [
            {
              id: 'legacy',
              version: '1',
              inputs: {},
              outputs: { Apple: 1 },
              workMs: 1_000,
              energyCost: 0,
              satietyCost: 0,
              minResidentialTier: 1,
            },
          ],
        },
        stocks: {},
        productions: {},
        receipts: {},
        processV2,
      },
    };
  };

  test('a sold perishable batch is gone, so the next spoilage checkpoint does not debit it again', () => {
    const before = withProcess(batchState(2, 1_000));
    const exported = handleAgentTradePortCommand({
      command: { ...command, payload: { commodity: 'Apple', direction: 'export', quantity: 2 } },
      projection: before,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    if (exported.status !== 'accepted') throw new Error('expected acceptance');
    expect(exported.event.payload.batchMovements).toEqual([
      expect.objectContaining({
        type: 'PerishableBatchConsumed',
        batchId: 'apple-batch',
        quantity: 2,
      }),
    ]);
    const after = applyPortTradeSettledV3(before, exported.event);
    expect(after.agents.r1?.inventory.Apple).toBe(8);
    expect(after.materials?.processV2?.perishableBatches['apple-batch']).toBeUndefined();
    expect(perishableSpoilageAt(after.materials!.processV2!, 0, 2_000)).toEqual([]);
  });

  test('a mixed tracked and untracked export removes exactly the sold quantity', () => {
    const before = withProcess(batchState(1, 1_000));
    const exported = handleAgentTradePortCommand({
      command: { ...command, payload: { commodity: 'Apple', direction: 'export', quantity: 2 } },
      projection: before,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
    });
    if (exported.status !== 'accepted') throw new Error('expected acceptance');
    const after = applyPortTradeSettledV3(before, exported.event);
    expect(after.agents.r1?.inventory.Apple).toBe(8);
    expect(after.materials?.processV2?.perishableBatches['apple-batch']).toBeUndefined();
  });

  test('a pledged batch cannot be exported below its lien', () => {
    const before = withProcess(batchState(2, 1_000));
    const rejected = handleAgentTradePortCommand({
      command: { ...command, payload: { commodity: 'Apple', direction: 'export', quantity: 2 } },
      projection: before,
      nextSequence: 1,
      terms,
      seed: 'port-seed',
      usage: {},
      lien: {
        activeLien: () => undefined,
        mayMove: () => ({ allowed: false, reason: 'pledged', pledgeId: 'p1' }),
      },
    });
    expect(rejected.status).toBe('rejected');
    if (rejected.status !== 'rejected') throw new Error('expected rejection');
    expect(rejected.reason).toContain('port-export-batch-pledged');
  });

  describe('a partial export asks the lien in money, never in units', () => {
    const deepTerms: OutsidePortV3Terms = {
      ...terms,
      goods: terms.goods.map((good) => ({
        ...good,
        dailyImportDepth: 10_000,
        dailyExportDepth: 10_000,
      })),
    };
    const lienOn = (assetId: string, value: number) =>
      createInMemoryLienPort([
        { pledgeId: 'p-veg', assetId, debtorId: 'r1', lenderId: 'r2', value },
      ]);
    // 1,000 units pledged at a registered value of 500, beside an unpledged older batch of 400.
    const pledgedFixture = (withOlderFreeBatch: boolean) => {
      let state = applyProcessV2Event(undefined, {
        type: 'MaterialProcessV2Enabled',
        policy: processPolicy,
      });
      if (withOlderFreeBatch)
        state = applyProcessV2Event(state, {
          type: 'PerishableBatchAdded',
          batch: {
            batchId: 'free-batch',
            commodity: 'Apple',
            quantity: 400,
            producedAt: 0,
            expiresAt: 10_000_000,
            ownerId: 'r1',
          },
        });
      state = applyProcessV2Event(state, {
        type: 'PerishableBatchAdded',
        batch: {
          batchId: 'pledged-batch',
          commodity: 'Apple',
          quantity: 1_000,
          producedAt: 1,
          expiresAt: 10_000_000,
          ownerId: 'r1',
        },
      });
      const base = withProcess(state);
      const agent = base.agents.r1!;
      return {
        ...base,
        agents: {
          ...base.agents,
          r1: {
            ...agent,
            inventory: { ...agent.inventory, Apple: withOlderFreeBatch ? 1_400 : 1_000 },
          },
        },
      };
    };
    const exportOf = (projection: ReturnType<typeof pledgedFixture>, quantity: number) =>
      handleAgentTradePortCommand({
        command: { ...command, payload: { commodity: 'Apple', direction: 'export', quantity } },
        projection,
        nextSequence: 1,
        terms: deepTerms,
        seed: 'port-seed',
        usage: {},
        lien: lienOn('pledged-batch', 500),
      });

    test('400 of 1,000 units pledged at 500 keeps 300 of value: refused', () => {
      const rejected = exportOf(pledgedFixture(false), 400);
      expect(rejected).toMatchObject({
        status: 'rejected',
        reason: 'port-export-batch-pledged:pledged-batch',
      });
    });

    test('the whole pledged batch is refused as well', () => {
      expect(exportOf(pledgedFixture(false), 1_000)).toMatchObject({ status: 'rejected' });
    });

    test('an export the older unpledged batch covers leaves the pledged batch whole: accepted', () => {
      const accepted = exportOf(pledgedFixture(true), 400);
      if (accepted.status !== 'accepted') throw new Error(JSON.stringify(accepted));
      expect(accepted.event.payload.batchMovements).toEqual([
        expect.objectContaining({ batchId: 'free-batch', quantity: 400 }),
      ]);
      const after = applyPortTradeSettledV3(pledgedFixture(true), accepted.event);
      expect(after.materials?.processV2?.perishableBatches['pledged-batch']?.quantity).toBe(1_000);
    });

    test('the same partial export of an unpledged batch is accepted', () => {
      const accepted = handleAgentTradePortCommand({
        command: {
          ...command,
          payload: { commodity: 'Apple', direction: 'export', quantity: 400 },
        },
        projection: pledgedFixture(false),
        nextSequence: 1,
        terms: deepTerms,
        seed: 'port-seed',
        usage: {},
        lien: lienOn('another-asset', 500),
      });
      expect(accepted.status).toBe('accepted');
    });

    test('the lien adapter converts the kept share of the registered value', () => {
      const lien = lienOn('pledged-batch', 500);
      expect(lienAllowsQuantityMove(lien, 'pledged-batch', 600, 1_000)).toBe(false);
      expect(lienAllowsQuantityMove(lien, 'pledged-batch', 1_000, 1_000)).toBe(true);
      expect(lienAllowsQuantityMove(lien, 'pledged-batch', 0, 1_000)).toBe(false);
      expect(lienAllowsQuantityMove(lien, 'free', 0, 1_000)).toBe(true);
    });
  });
});
