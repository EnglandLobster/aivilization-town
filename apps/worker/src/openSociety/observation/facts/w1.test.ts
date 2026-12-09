import { describe, expect, test } from 'vitest';
import { translateW1Event, type W1TranslateInput } from './w1';
import { buildW1Layer } from './w1View';
import { countyFactsFixture } from '../../goldenTown/w1CountyFixture';

const state = {
  world: {
    agents: { 'resident-1': { locationId: 'workshop' }, 'resident-2': { locationId: 'shop' } },
    enterprises: { 'enterprise-1': {} },
  },
} as never;

function translate(type: string, payload: Record<string, unknown>) {
  const input: W1TranslateInput = {
    type,
    payload,
    at: 1_000,
    state,
    currency: 'CNY',
    eventIndex: 0,
  };
  return translateW1Event(input);
}

describe('W1 event translation', () => {
  test('a completed process becomes a neutral process-output fact', () => {
    const result = translate('ProcessSessionCompleted', {
      processId: 'mill-flour',
      actorId: 'resident-1',
      stationId: 'workshop',
      outputs: { flour: 30 },
      byproducts: { bran: 6 },
    });
    expect(result.recognized).toBe(true);
    expect(result.facts).toEqual([
      {
        kind: 'process-output',
        processId: 'mill-flour',
        actorId: 'resident-1',
        locationId: 'workshop',
        outputs: { flour: 30 },
        byproducts: { bran: 6 },
      },
    ]);
  });

  test('a process session riding inside a materials commit is read from payload.events', () => {
    const result = translate('ResidentMaterialsCommitted', {
      policyVersion: 'resident-materials-v2',
      events: [
        { type: 'ProcessSessionStarted', session: { processId: 'cook', actorId: 'resident-1' } },
        {
          type: 'ProcessSessionCompleted',
          session: {
            processId: 'cook',
            actorId: 'resident-1',
            stationId: 'shop',
            outputs: { noodles: 4 },
          },
        },
        { type: 'BatchSpoiled', commodity: 'flour', quantity: 1, batchId: 'batch-1' },
      ],
    });
    expect(result.recognized).toBe(true);
    expect(result.facts.map((fact) => fact.kind)).toEqual(['process-output', 'spoilage']);
  });

  test('spoilage keeps the recorded batch and quantity', () => {
    const result = translate('BatchSpoiled', {
      batchId: 'batch-1',
      commodity: 'flour',
      quantity: 2,
      processId: 'mill-flour',
    });
    expect(result.facts).toEqual([
      {
        kind: 'spoilage',
        commodity: 'flour',
        quantity: 2,
        batchId: 'batch-1',
        processId: 'mill-flour',
      },
    ]);
  });

  test('standing orders translate execution and the closed-set stop reason', () => {
    const executed = translate('StandingOrderExecuted', {
      orderId: 'order-1',
      buyerId: 'resident-1',
      sellerId: 'resident-2',
      commodity: 'flour',
      executed: { quantity: 5, unitPrice: 6, total: 30 },
    }).facts[0];
    expect(executed).toEqual({
      kind: 'standing-order',
      orderId: 'order-1',
      buyerId: 'resident-1',
      sellerId: 'resident-2',
      change: 'executed',
      commodity: 'flour',
      quantity: 5,
      unitPrice: 6,
      total: 30,
    });
    const stopped = translate('StandingOrderStopped', {
      orderId: 'order-2',
      order: { buyerId: 'resident-1', sellerId: 'resident-2', commodity: 'grain' },
      stoppedBecause: 'price-above-limit',
    }).facts[0];
    expect(stopped).toMatchObject({
      kind: 'standing-order',
      orderId: 'order-2',
      change: 'stopped',
      reason: 'price-above-limit',
    });
  });

  test('an order with no written counterparty is an honest untranslated gap, not a guess', () => {
    const result = translate('StandingOrderExecuted', {
      orderId: 'order-3',
      executed: { quantity: 1, unitPrice: 1, total: 1 },
    });
    expect(result.recognized).toBe(true);
    expect(result.untranslated).toBe(true);
    expect(result.facts).toEqual([]);
  });

  test('lease facts map every event onto the neutral change set', () => {
    const lease = {
      leaseId: 'lease-1',
      parcelId: 'parcel-1',
      lessorId: 'town',
      lesseeId: 'resident-1',
      use: 'food',
      from: 0,
      to: 10_000,
      rentPerPeriod: 300,
    };
    expect(translate('LeaseSigned', { lease, at: 1 }).facts[0]).toMatchObject({
      kind: 'lease',
      change: 'signed',
      leaseId: 'lease-1',
      lessorId: 'town',
      lesseeId: 'resident-1',
      rent: 300,
    });
    expect(
      translate('LeaseSigned', { lease, parentLeaseId: 'lease-parent', at: 1 }).facts[0],
    ).toMatchObject({ change: 'subleased', parentLeaseId: 'lease-parent' });
    expect(
      translate('LeaseTransferred', { lease: { ...lease, lesseeId: 'resident-2' }, at: 1 })
        .facts[0],
    ).toMatchObject({ change: 'transferred', lesseeId: 'resident-2' });
    expect(
      translate('LeaseRentDue', { lease, amount: 300, dueAt: 1, at: 1 }).facts[0],
    ).toMatchObject({ change: 'rent-due', rent: 300 });
    expect(translate('LeaseBreached', { lease, at: 1 }).facts[0]).toMatchObject({
      change: 'breached',
    });
  });

  test('pledges and the default transfer keep the asset identity', () => {
    const pledge = {
      pledgeId: 'pledge-1',
      assetId: 'batch-oven-1',
      assetKind: 'durable-batch',
      debtorId: 'resident-1',
      lenderId: 'bank',
      value: 2_000,
    };
    expect(translate('PledgeRegistered', pledge).facts[0]).toMatchObject({
      kind: 'pledge',
      change: 'registered',
      assetKind: 'durable-batch',
      value: 2_000,
    });
    expect(translate('PledgeReleased', pledge).facts[0]).toMatchObject({ change: 'released' });
    expect(
      translate('PledgeDefaultTransferred', {
        ...pledge,
        contractId: 'loan-1',
        fromId: 'resident-1',
        toId: 'bank',
      }).facts[0],
    ).toEqual({
      kind: 'default-transfer',
      contractId: 'loan-1',
      pledgeId: 'pledge-1',
      assetId: 'batch-oven-1',
      fromId: 'resident-1',
      toId: 'bank',
    });
  });

  test('port v3 emits one faithful settlement fact', () => {
    const result = translate('PortTradeSettledV3', {
      actorId: 'resident-1',
      commodity: 'flour',
      direction: 'import',
      quantity: 10,
      referencePrice: 6,
      unitPrice: 7.5,
      freight: 0.5,
      total: 75,
    });
    expect(result.facts).toEqual([
      {
        kind: 'port-trade-v3',
        commodity: 'flour',
        direction: 'import',
        quantity: 10,
        referencePrice: 6,
        unitPrice: 7.5,
        freight: 0.5,
        total: 75,
        insideTown: false,
      },
    ]);
    const exported = translate('PortTradeSettledV3', {
      asEnterpriseId: 'enterprise-1',
      commodity: 'bricks',
      direction: 'export',
      quantity: 20,
      referencePrice: 3,
      unitPrice: 2.6,
      freight: 0.2,
      total: 52,
    });
    expect(exported.facts[0]).toMatchObject({ kind: 'port-trade-v3', direction: 'export' });
  });

  test('definition transfers, report periods and taxes are recognised', () => {
    expect(
      translate('DefinitionTransferPosted', {
        ruleId: 'grant-per-capita',
        kind: 'superior-grant',
        period: '2026-12',
        amount: 2_000,
        accountId: 'treasury',
      }).facts[0],
    ).toMatchObject({
      kind: 'transfer-posting',
      transferKind: 'superior-grant',
      amount: 2_000,
    });
    expect(
      translate('DefinitionTransferPosted', {
        ruleId: 'remit-1',
        kind: 'remittance',
        period: '2026-12',
        amount: 800,
        accountId: 'household-cash',
        householdId: 'household-1',
      }).facts[0],
    ).toMatchObject({ kind: 'transfer-posting', householdId: 'household-1' });
    expect(
      translate('ReportPeriodClosed', {
        period: '2026-12',
        from: 0,
        to: 100,
        enterpriseIds: ['enterprise-1'],
      }).facts[0],
    ).toMatchObject({
      kind: 'report-period',
      period: '2026-12',
      enterpriseIds: ['enterprise-1'],
    });
    const tax = translate('SectorTaxCharged', { assessmentId: 'tax-1', amount: 5 });
    expect(tax.recognized).toBe(true);
    expect(tax.facts).toEqual([]);
    expect(tax.untranslated).toBeUndefined();
  });

  test('a type this ACL does not own is reported as unrecognised', () => {
    const result = translate('SomethingElseHappened', {});
    expect(result.recognized).toBe(false);
    expect(result.facts).toEqual([]);
  });
});

describe('W1 layer folding', () => {
  const facts = countyFactsFixture();

  test('folds process outputs into local production and keeps byproducts out of it', () => {
    const layer = buildW1Layer({ facts: facts.facts, window: facts.window });
    expect(layer).toBeDefined();
    expect(layer?.localProduction).toEqual([
      { commodity: 'bricks', quantity: 100 },
      { commodity: 'flour', quantity: 30 },
      { commodity: 'grain', quantity: 40 },
      { commodity: 'noodles', quantity: 20 },
      { commodity: 'planks', quantity: 20 },
    ]);
  });

  test('a stream with no W1 fact produces no layer (historical towns hide the panels)', () => {
    expect(
      buildW1Layer({
        facts: [
          {
            factId: 'fact-1',
            simulationTime: 0,
            origin: { commit: 1 },
            kind: 'trade',
            buyer: { sector: 'household', id: 'resident-1' },
            seller: { sector: 'outside' },
            commodity: 'grain',
            quantity: 1,
            total: 2,
            currency: 'CNY',
            insideTown: false,
          },
        ],
        window: { from: 0, to: 1 },
      }),
    ).toBeUndefined();
  });

  test('derives import share from port imports and local output, with both inputs kept', () => {
    const layer = buildW1Layer({ facts: facts.facts, window: facts.window });
    const flour = layer?.importSubstitution.find((row) => row.commodity === 'flour');
    expect(flour?.windows).toEqual([
      { period: '2026-12', imported: 10, domestic: 30, importShare: 10 / 40 },
    ]);
    const bricks = layer?.importSubstitution.find((row) => row.commodity === 'bricks');
    expect(bricks?.windows[0]).toMatchObject({ imported: 0, domestic: 100, importShare: 0 });
  });
});
