import {
  createActiveStandingOrder,
  createStandingOrderDraft,
  createStandingOrderLedger,
  type StandingOrderContext,
  type StandingOrderLedger,
  type StandingOrderTerms,
} from '@aivilization/commerce';
import type { EnterpriseLedgerEntry } from '@aivilization/enterprise';
import type { HouseholdLedgerEntry } from '@aivilization/society';
import { describe, expect, test } from 'vitest';
import {
  applyReportPeriodClosed,
  applyStandingOrderChanged,
  applyStandingOrderExecuted,
  createInMemoryProcessSessionPort,
  createWorldProjection,
  handleAgentCloseReportPeriodCommand,
  handleAgentSetStandingOrderCommand,
  handleDiningServiceCommand,
  handleStandingOrderCheckpoint,
  reportVisibleTo,
  applyWorldEvent,
  processSessionPortForWorld,
  createInMemoryLienPort,
  type ReportAuthorization,
  type StandingOrderChangedPayload,
  type StandingOrderCommand,
  type WorldEvent,
  type WorldProjection,
} from './index';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { applyProcessV2Event, perishableSpoilageAt } from '@aivilization/materials';

const terms = (patch: Partial<StandingOrderTerms> = {}): StandingOrderTerms => ({
  version: 'standing-orders-v1',
  orderId: 'o1',
  buyerId: 'buyer',
  sellerId: 'seller',
  commodity: 'Widget',
  triggerStockBelow: 2,
  targetQuantity: 5,
  maxUnitPrice: 10,
  dailyBudget: 100,
  totalBudget: 500,
  expiresAt: 1_000,
  due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 0, graceMs: 0 },
  ...patch,
});

const command = (payload: unknown, actorId = 'buyer'): StandingOrderCommand => ({
  id: 'cmd-1',
  simulationId: 'sim-1',
  issuedAt: 10,
  actorId,
  payload,
});

const context = (patch: Partial<StandingOrderContext> = {}): StandingOrderContext => ({
  at: 10,
  dayIndex: 1,
  buyerStock: 0,
  sellerOpen: true,
  sellerStock: 10,
  unitPrice: 4,
  ...patch,
});

describe('standing order world handler', () => {
  test('writes an active order, never let a caller spoof the buyer', () => {
    const result = handleAgentSetStandingOrderCommand({
      command: command({ action: 'set', terms: terms() }),
      ledger: createStandingOrderLedger(),
      nextSequence: 1,
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.events[0]?.type).toBe('StandingOrderChanged');
    expect(result.events[0]?.payload).toMatchObject({
      orderId: 'o1',
      status: 'active',
      revision: 1,
    });
    expect(result.next.orders.o1?.confirmedAt).toBe(10);
    const spoof = handleAgentSetStandingOrderCommand({
      command: command({ action: 'set', terms: terms({ buyerId: 'other' }) }),
      ledger: createStandingOrderLedger(),
      nextSequence: 1,
    });
    expect(spoof).toEqual({ accepted: false, reason: 'standing-order:buyer-mismatch' });
  });

  test('a seeded draft needs the person confirmation and replays from its facts', () => {
    const draft = createStandingOrderDraft(terms(), 0);
    const ledger = { version: 'standing-orders-v1' as const, orders: { o1: draft } };
    const write = handleAgentSetStandingOrderCommand({
      command: command({ action: 'confirm', orderId: 'o1', expectedRevision: 1 }),
      ledger,
      nextSequence: 1,
    });
    expect(write.accepted).toBe(true);
    if (!write.accepted) return;
    const replay = applyStandingOrderChanged(createStandingOrderLedger(), write.events[0]!);
    expect(replay.orders.o1).toMatchObject({ status: 'active', revision: 2, confirmedAt: 10 });
    expect(replay.orders.o1?.origin).toBe('founding-draft');
  });

  test('pause, resume, cancel and unknown actions use stable refusals', () => {
    const active = createActiveStandingOrder(terms(), 0);
    const ledger = { version: 'standing-orders-v1' as const, orders: { o1: active } };
    const pause = handleAgentSetStandingOrderCommand({
      command: command({ action: 'pause', orderId: 'o1' }),
      ledger,
      nextSequence: 1,
    });
    expect(pause.accepted && pause.next.orders.o1?.status).toBe('paused');
    expect(
      handleAgentSetStandingOrderCommand({
        command: command({ action: 'cancel', orderId: 'o1' }, 'someone-else'),
        ledger,
        nextSequence: 1,
      }),
    ).toEqual({ accepted: false, reason: 'standing-order-not-found' });
    expect(
      handleAgentSetStandingOrderCommand({
        command: command({ action: 'dance', orderId: 'o1' }),
        ledger,
        nextSequence: 1,
      }),
    ).toEqual({ accepted: false, reason: 'standing-order:unknown-action:dance' });
    expect(
      handleAgentSetStandingOrderCommand({
        command: command({ action: 'set' }),
        ledger,
        nextSequence: 1,
      }),
    ).toMatchObject({ accepted: false });
  });

  test('a checkpoint buys exactly the target and records one balanced movement', () => {
    const active = createActiveStandingOrder(terms(), 0);
    const result = handleStandingOrderCheckpoint({
      ledger: { version: 'standing-orders-v1', orders: { o1: active } },
      at: 10,
      simulationId: 'sim-1',
      requestId: 'checkpoint-1',
      nextSequence: 5,
      contexts: () => context(),
      accountOf: (partyId) => (partyId === 'seller' ? 'enterprise' : 'agent'),
    });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.type).toBe('StandingOrderExecuted');
    const executedEvent = result.events[0];
    if (executedEvent?.type !== 'StandingOrderExecuted') throw new Error('expected-executed');
    expect(result.transactions).toHaveLength(1);
    const transaction = result.transactions[0]!;
    expect(transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
    expect(transaction.entries.map((entry) => entry.account.accountId)).toEqual([
      'agent:buyer',
      'enterprise:seller',
    ]);
    expect(result.next.orders.o1).toMatchObject({ spentToday: 20, spentTotal: 20 });
    const replay = applyStandingOrderExecuted(
      { version: 'standing-orders-v1', orders: { o1: active } },
      executedEvent,
    );
    expect(replay.orders.o1).toMatchObject({ spentToday: 20, spentTotal: 20, spentDayIndex: 1 });
    expect(applyStandingOrderExecuted(replay, executedEvent).orders.o1?.spentTotal).toBe(40);
  });

  test('a stop is a fact with one closed-set reason and no movement', () => {
    const active = createActiveStandingOrder(terms(), 0);
    const result = handleStandingOrderCheckpoint({
      ledger: { version: 'standing-orders-v1', orders: { o1: active } },
      at: 10,
      simulationId: 'sim-1',
      requestId: 'checkpoint-2',
      nextSequence: 5,
      contexts: () => context({ sellerOpen: false }),
      accountOf: () => 'agent',
    });
    expect(result.events[0]?.type).toBe('StandingOrderStopped');
    expect(result.events[0]?.payload).toMatchObject({
      stoppedBecause: 'seller-closed',
      sellerId: 'seller',
    });
    expect(result.transactions).toEqual([]);
    expect(result.next.orders.o1?.spentTotal).toBe(0);
  });
});

describe('report period handler', () => {
  const enterpriseEntries: EnterpriseLedgerEntry[] = [
    {
      entryId: 'sale',
      enterpriseId: 'ent-1',
      at: 10,
      account: 'revenue',
      amount: 200,
    },
    {
      entryId: 'wage',
      enterpriseId: 'ent-1',
      at: 10,
      account: 'wages',
      amount: 50,
    },
  ];
  const householdEntries: HouseholdLedgerEntry[] = [
    { entryId: 'wage', householdId: 'h1', at: 10, category: 'wages', amount: 80 },
    { entryId: 'food', householdId: 'h1', at: 10, category: 'consumption', amount: 30 },
  ];
  const auth = (
    ownerId: string,
    extra: Partial<ReportAuthorization> = {},
  ): ReportAuthorization => ({
    ownerId,
    ...extra,
  });

  test('folds the period and records the closed fact', () => {
    const result = handleAgentCloseReportPeriodCommand({
      command: {
        id: 'cmd-report',
        simulationId: 'sim-1',
        issuedAt: 20,
        actorId: 'owner',
        payload: {
          period: 'day-1',
          from: 0,
          to: 20,
          enterpriseIds: ['ent-1'],
          householdIds: ['h1'],
        },
      },
      currency: 'CNY',
      enterpriseEntries,
      householdEntries,
      enterpriseAuthorizationOf: () => auth('owner'),
      householdAuthorizationOf: () => auth('owner'),
      nextSequence: 3,
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(result.enterprisePnl[0]).toMatchObject({ revenue: 200, wages: 50, net: 150 });
    expect(result.householdLedger[0]).toMatchObject({ net: 50 });
    expect(result.event.type).toBe('ReportPeriodClosed');
    expect(result.event.payload).toMatchObject({
      period: 'day-1',
      enterpriseIds: ['ent-1'],
      householdIds: ['h1'],
    });
  });

  test('only the owner and the explicitly authorised manager or accountant may read', () => {
    expect(reportVisibleTo(auth('owner'), 'owner')).toBe(true);
    expect(reportVisibleTo(auth('owner', { managerIds: ['m'] }), 'm')).toBe(true);
    expect(reportVisibleTo(auth('owner', { accountantIds: ['a'] }), 'a')).toBe(true);
    expect(reportVisibleTo(auth('owner'), 'stranger')).toBe(false);
    const result = handleAgentCloseReportPeriodCommand({
      command: {
        id: 'cmd-report',
        simulationId: 'sim-1',
        issuedAt: 20,
        actorId: 'stranger',
        payload: { period: 'day-1', from: 0, to: 20, enterpriseIds: ['ent-1'] },
      },
      currency: 'CNY',
      enterpriseEntries,
      householdEntries,
      enterpriseAuthorizationOf: () => auth('owner'),
      householdAuthorizationOf: () => auth('owner'),
      nextSequence: 3,
    });
    expect(result).toEqual({
      accepted: false,
      reason: 'report-not-authorized:enterprise:ent-1',
    });
  });

  test('an unauthorised household refuses the whole period so nothing leaks', () => {
    const result = handleAgentCloseReportPeriodCommand({
      command: {
        id: 'cmd-report',
        simulationId: 'sim-1',
        issuedAt: 20,
        actorId: 'owner',
        payload: { period: 'day-1', from: 0, to: 20, householdIds: ['h1', 'h2'] },
      },
      currency: 'CNY',
      enterpriseEntries,
      householdEntries,
      enterpriseAuthorizationOf: () => auth('owner'),
      householdAuthorizationOf: (id) => (id === 'h1' ? auth('owner') : auth('someone')),
      nextSequence: 3,
    });
    expect(result).toEqual({
      accepted: false,
      reason: 'report-not-authorized:household:h2',
    });
  });

  test('the closed period marker validates and leaves the projection unchanged', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 20, tickDurationMs: 1_000 },
      moneySupply: 0,
    });
    const result = handleAgentCloseReportPeriodCommand({
      command: {
        id: 'cmd-report',
        simulationId: 'sim-1',
        issuedAt: 20,
        actorId: 'owner',
        payload: { period: 'day-1', from: 0, to: 20 },
      },
      currency: 'CNY',
      enterpriseEntries: [],
      householdEntries: [],
      enterpriseAuthorizationOf: () => auth('owner'),
      householdAuthorizationOf: () => auth('owner'),
      nextSequence: 3,
    });
    expect(result.accepted).toBe(true);
    if (!result.accepted) return;
    expect(applyReportPeriodClosed(projection, result.event)).toBe(projection);
  });

  test('bad period terms are refused before any fold', () => {
    const result = handleAgentCloseReportPeriodCommand({
      command: {
        id: 'cmd-report',
        simulationId: 'sim-1',
        issuedAt: 20,
        actorId: 'owner',
        payload: { period: '', from: 10, to: 5 },
      },
      currency: 'CNY',
      enterpriseEntries,
      householdEntries,
      enterpriseAuthorizationOf: () => auth('owner'),
      householdAuthorizationOf: () => auth('owner'),
      nextSequence: 3,
    });
    expect(result).toMatchObject({ accepted: false });
  });
});

describe('dining world handler', () => {
  test('serves a meal through the real process-session port and refuses a second seat', () => {
    const port = createInMemoryProcessSessionPort();
    const terms = {
      version: 'dining-service-v1' as const,
      orderId: 'meal-1',
      sellerId: 'shop',
      customerId: 'customer',
      chefId: 'chef',
      processId: 'cook',
      outputCommodity: 'Meal',
      quantity: 1,
      unitPrice: 12,
      seatStationId: 'table',
      seatSlot: 0,
      kitchenStationId: 'kitchen',
      stoveSlot: 0,
      from: 100,
      to: 200,
      experience: { hot: true, freshlyMade: true, seated: true },
    };
    const first = handleDiningServiceCommand({
      command: {
        id: 'cmd-dining',
        simulationId: 'sim-1',
        issuedAt: 100,
        actorId: 'customer',
        terms,
      },
      port,
      nextSequence: 1,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    expect(first.event.type).toBe('DiningServiceServed');
    expect(first.event.payload.total).toBe(12);
    expect(port.activeSessions()).toHaveLength(2);
    const second = handleDiningServiceCommand({
      command: {
        id: 'cmd-dining-2',
        simulationId: 'sim-1',
        issuedAt: 100,
        actorId: 'customer-2',
        terms: { ...terms, orderId: 'meal-2', customerId: 'customer-2' },
      },
      port,
      nextSequence: 2,
    });
    expect(second).toEqual({ accepted: false, reason: 'dining-seat-taken' });
  });

  test('a customer cannot buy a meal recorded under another identity', () => {
    const port = createInMemoryProcessSessionPort();
    const result = handleDiningServiceCommand({
      command: {
        id: 'cmd-dining',
        simulationId: 'sim-1',
        issuedAt: 100,
        actorId: 'someone-else',
        terms: {
          version: 'dining-service-v1',
          orderId: 'meal-1',
          sellerId: 'shop',
          customerId: 'customer',
          chefId: 'chef',
          processId: 'cook',
          outputCommodity: 'Meal',
          quantity: 1,
          unitPrice: 12,
          seatStationId: 'table',
          seatSlot: 0,
          kitchenStationId: 'kitchen',
          stoveSlot: 0,
          from: 100,
          to: 200,
          experience: { hot: true, freshlyMade: true, seated: true },
        },
      },
      port,
      nextSequence: 1,
    });
    expect(result).toEqual({ accepted: false, reason: 'dining:customer-identity-mismatch' });
  });
});

describe('standing-order delivery and sequential checkpoint decisions', () => {
  const order = (orderId: string, buyerId: string, sellerId = 'seller') =>
    createActiveStandingOrder(
      terms({
        orderId,
        buyerId,
        sellerId,
        commodity: 'Widget',
        targetQuantity: 2,
        triggerStockBelow: 5,
        maxUnitPrice: 10,
      }),
      0,
    );

  const world = (balances: Record<string, number>, stock: Record<string, number>) =>
    createWorldProjection({
      agents: ['buyer', 'buyer-2', 'seller'].map((id) => ({
        agentId: asAgentId(id),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: balances[id] ?? 0,
        residentialTier: 1,
        job: null,
        inventory: id === 'seller' ? { Widget: stock.Widget ?? 0 } : {},
      })),
      moneySupply: Object.values(balances).reduce((sum, value) => sum + value, 0),
      clock: { now: 0, tickDurationMs: 1_000 },
    });

  test('an execution moves money and the goods in one fact', () => {
    const projection = world({ buyer: 30, seller: 10 }, { Widget: 2 });
    const result = handleStandingOrderCheckpoint({
      ledger: {
        version: 'standing-orders-v1',
        orders: { o1: order('o1', 'buyer') },
      },
      at: 10,
      simulationId: 'sim-1',
      requestId: 'delivery-1',
      nextSequence: 1,
      projection,
      accountOf: () => 'agent',
      unitPriceOf: () => 4,
    });
    expect(result.events).toHaveLength(1);
    const event = result.events[0];
    if (event?.type !== 'StandingOrderExecuted') throw new Error('expected-execution');
    expect(event.payload.delivery).toEqual({
      commodity: 'Widget',
      quantity: 2,
      sellerId: 'seller',
      buyerId: 'buyer',
    });
    const after = applyWorldEvent(projection, event);
    expect(after.agents.buyer?.balance).toBe(22);
    expect(after.agents.seller?.balance).toBe(18);
    expect(after.agents.buyer?.inventory.Widget).toBe(2);
    expect(after.agents.seller?.inventory.Widget).toBeUndefined();
  });

  test('the buyer cash bound stops an execution it cannot pay for', () => {
    const projection = world({ buyer: 3, seller: 10 }, { Widget: 2 });
    const result = handleStandingOrderCheckpoint({
      ledger: {
        version: 'standing-orders-v1',
        orders: { o1: order('o1', 'buyer') },
      },
      at: 10,
      simulationId: 'sim-1',
      requestId: 'delivery-2',
      nextSequence: 1,
      projection,
      accountOf: () => 'agent',
      unitPriceOf: () => 4,
    });
    expect(result.events[0]).toMatchObject({
      type: 'StandingOrderStopped',
      payload: { stoppedBecause: 'budget-exhausted', detail: 'buyer-cash' },
    });
  });

  test('two orders cannot buy the last stock in the same checkpoint', () => {
    const projection = world({ buyer: 30, 'buyer-2': 30, seller: 10 }, { Widget: 2 });
    const result = handleStandingOrderCheckpoint({
      ledger: {
        version: 'standing-orders-v1',
        orders: {
          o1: order('o1', 'buyer'),
          o2: order('o2', 'buyer-2'),
        },
      },
      at: 10,
      simulationId: 'sim-1',
      requestId: 'delivery-3',
      nextSequence: 1,
      projection,
      accountOf: () => 'agent',
      unitPriceOf: () => 4,
    });
    expect(result.events.map((event) => event.type)).toEqual([
      'StandingOrderExecuted',
      'StandingOrderStopped',
    ]);
    expect(result.events[1]).toMatchObject({
      type: 'StandingOrderStopped',
      payload: { stoppedBecause: 'out-of-stock', detail: 'seller' },
    });
  });
});

describe('standing-order wallet and batch-aware checkpoint decisions', () => {
  const order = (orderId: string, patch: Partial<StandingOrderTerms>) =>
    createActiveStandingOrder(
      terms({
        orderId,
        buyerId: 'buyer',
        sellerId: 'seller',
        targetQuantity: 2,
        triggerStockBelow: 5,
        maxUnitPrice: 10,
        ...patch,
      }),
      0,
    );
  const people = (
    rows: Record<string, { balance: number; inventory: Record<string, number> }>,
  ): WorldProjection =>
    createWorldProjection({
      agents: Object.entries(rows).map(([id, row]) => ({
        agentId: asAgentId(id),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: row.balance,
        residentialTier: 1,
        job: null,
        inventory: row.inventory,
      })),
      moneySupply: Object.values(rows).reduce((sum, row) => sum + row.balance, 0),
      clock: { now: 0, tickDurationMs: 1_000 },
    });
  const checkpoint = (
    projection: WorldProjection,
    orders: Record<string, ReturnType<typeof order>>,
    extra: Partial<Parameters<typeof handleStandingOrderCheckpoint>[0]> = {},
  ) =>
    handleStandingOrderCheckpoint({
      ledger: { version: 'standing-orders-v1', orders },
      at: 10,
      simulationId: 'sim-1',
      requestId: 'wallet',
      nextSequence: 1,
      projection,
      accountOf: () => 'agent',
      unitPriceOf: () => 4,
      ...extra,
    });
  const replay = (projection: WorldProjection, events: readonly WorldEvent[]) =>
    events.reduce((world, event) => applyWorldEvent(world, event), projection);

  test('two orders on different commodities cannot spend the same wallet', () => {
    // 12 covers one purchase of 8, not two: the second must stop instead of overdrawing.
    const projection = people({
      buyer: { balance: 12, inventory: {} },
      seller: { balance: 0, inventory: { Rice: 2, Flour: 2 } },
    });
    const result = checkpoint(projection, {
      a: order('a', { commodity: 'Rice' }),
      b: order('b', { commodity: 'Flour' }),
    });
    expect(result.events.map((event) => event.type)).toEqual([
      'StandingOrderExecuted',
      'StandingOrderStopped',
    ]);
    expect(result.events[1]).toMatchObject({
      payload: { stoppedBecause: 'budget-exhausted', detail: 'buyer-cash' },
    });
    const after = replay(projection, result.events);
    expect(after.agents.buyer?.balance).toBe(4);
  });

  test("a sale earlier in the checkpoint funds the same party's later purchase", () => {
    // `middle` has 0 cash: it first sells Rice to `buyer` (order a), then buys Flour (order b).
    const projection = people({
      buyer: { balance: 8, inventory: {} },
      middle: { balance: 0, inventory: { Rice: 2 } },
      seller: { balance: 0, inventory: { Flour: 2 } },
    });
    const result = checkpoint(projection, {
      a: order('a', { commodity: 'Rice', sellerId: 'middle' }),
      b: order('b', { commodity: 'Flour', buyerId: 'middle' }),
    });
    expect(result.events.map((event) => event.type)).toEqual([
      'StandingOrderExecuted',
      'StandingOrderExecuted',
    ]);
    const after = replay(projection, result.events);
    expect(after.agents.middle).toMatchObject({ balance: 0, inventory: { Flour: 2 } });
  });

  test('the daily budget resets on the next simulated day', () => {
    const DAY = 86_400_000;
    const record = order('a', {
      commodity: 'Rice',
      dailyBudget: 8,
      totalBudget: 100,
      expiresAt: 10 * DAY,
      triggerStockBelow: 10,
    });
    const projection = people({
      buyer: { balance: 100, inventory: {} },
      seller: { balance: 0, inventory: { Rice: 10 } },
    });
    const first = checkpoint(projection, { a: record }, { at: 1_000 });
    expect(first.events[0]).toMatchObject({
      type: 'StandingOrderExecuted',
      payload: { dayIndex: 0 },
    });
    const sameDay = checkpoint(replay(projection, first.events), first.next.orders, { at: 2_000 });
    expect(sameDay.events[0]).toMatchObject({ payload: { stoppedBecause: 'budget-exhausted' } });
    const nextDay = checkpoint(replay(projection, first.events), first.next.orders, {
      at: DAY + 1_000,
    });
    expect(nextDay.events[0]).toMatchObject({
      type: 'StandingOrderExecuted',
      payload: { dayIndex: 1 },
    });
    expect(nextDay.next.orders.a).toMatchObject({ spentToday: 8, spentDayIndex: 1 });
  });

  describe('perishable deliveries move the seller batches', () => {
    const policy = {
      version: 'production-process-v2' as const,
      recipes: { version: 'production-process-v2' as const, recipes: [] },
      maxOpenSessions: 8,
      spoilageCheckpointMs: 1_000,
    };
    const withBatch = (expiresAt: number): WorldProjection => {
      const enabled = applyProcessV2Event(undefined, {
        type: 'MaterialProcessV2Enabled',
        policy,
      });
      const processV2 = applyProcessV2Event(enabled, {
        type: 'PerishableBatchAdded',
        batch: {
          batchId: 'tofu-batch',
          commodity: 'Tofu',
          quantity: 2,
          producedAt: 0,
          expiresAt,
          ownerId: 'seller',
        },
      });
      const base = people({
        buyer: { balance: 30, inventory: {} },
        seller: { balance: 0, inventory: { Tofu: 2 } },
      });
      return {
        ...base,
        materials: { processV2 } as unknown as NonNullable<WorldProjection['materials']>,
      };
    };

    test('a delivered batch becomes the buyer batch and spoils with the buyer, once', () => {
      const projection = withBatch(5_000);
      const result = checkpoint(projection, { a: order('a', { commodity: 'Tofu' }) });
      const event = result.events[0];
      if (event?.type !== 'StandingOrderExecuted') throw new Error(JSON.stringify(result.events));
      expect(event.payload.delivery?.batchMovements).toHaveLength(1);
      expect(event.payload.delivery?.batchMovements?.[0]).toMatchObject({
        type: 'PerishableBatchConsumed',
        batchId: 'tofu-batch',
        quantity: 2,
        received: { producedAt: 0, expiresAt: 5_000 },
      });
      const after = replay(projection, result.events);
      const batches = Object.values(after.materials!.processV2!.perishableBatches);
      expect(batches).toEqual([expect.objectContaining({ ownerId: 'buyer', quantity: 2 })]);
      expect(after.agents.seller?.inventory.Tofu).toBeUndefined();
      expect(after.agents.buyer?.inventory.Tofu).toBe(2);
      // The next spoilage settles the buyer's batch against the buyer's own stock.
      expect(perishableSpoilageAt(after.materials!.processV2!, 0, 10_000)).toEqual([
        expect.objectContaining({ ownerId: 'buyer', quantity: 2 }),
      ]);
    });

    test('a pledged seller batch stops the order instead of moving', () => {
      const projection = withBatch(5_000);
      const lien = createInMemoryLienPort([
        {
          pledgeId: 'p-tofu',
          assetId: 'tofu-batch',
          debtorId: 'seller',
          lenderId: 'bank',
          value: 1,
        },
      ]);
      const result = checkpoint(projection, { a: order('a', { commodity: 'Tofu' }) }, { lien });
      expect(result.events).toHaveLength(1);
      expect(result.events[0]).toMatchObject({
        type: 'StandingOrderStopped',
        payload: { stoppedBecause: 'out-of-stock', detail: 'pledged:tofu-batch' },
      });
    });

    test('a batch expired at the touch is the seller loss, and the order finds no stock', () => {
      const projection = withBatch(5);
      const result = checkpoint(projection, { a: order('a', { commodity: 'Tofu' }) });
      expect(result.events[0]).toMatchObject({
        type: 'StandingOrderStopped',
        payload: { stoppedBecause: 'out-of-stock' },
      });
    });
  });
});

describe('standing-order consent state machine', () => {
  test('a historical resident set fact without confirmedAt still replays', () => {
    // The first standing-orders-v1 writer emitted this shape for a resident's own `set`.
    const payload: StandingOrderChangedPayload = {
      orderId: 'o1',
      at: 7,
      status: 'active',
      revision: 1,
      origin: 'resident',
      terms: terms(),
    };
    const legacy = createEventEnvelope({
      id: 'old',
      simulationId: 'sim-1',
      type: 'StandingOrderChanged' as const,
      occurredAt: 7,
      sequence: 1,
      payload,
    });
    const replayed = applyStandingOrderChanged(createStandingOrderLedger(), legacy);
    expect(replayed.orders.o1).toMatchObject({ status: 'active', confirmedAt: 7 });
    // A founding draft never gains consent from the same fallback.
    expect(() =>
      applyStandingOrderChanged(createStandingOrderLedger(), {
        ...legacy,
        payload: { ...legacy.payload, origin: 'founding-draft' as const },
      }),
    ).toThrow('standing-order-change-active-without-consent');
    const draft = createStandingOrderDraft(terms(), 5);
    expect(() =>
      applyStandingOrderChanged(
        { version: 'standing-orders-v1', orders: { o1: draft } },
        {
          ...legacy,
          payload: { ...legacy.payload, origin: 'founding-draft' as const, revision: 2 },
        },
      ),
    ).toThrow('standing-order-change-active-without-consent');
  });

  test('a founding draft cannot be resumed into active', () => {
    const draft = createStandingOrderDraft(terms(), 5);
    const result = handleAgentSetStandingOrderCommand({
      command: command({ action: 'resume', orderId: 'o1' }),
      ledger: { version: 'standing-orders-v1', orders: { o1: draft } },
      nextSequence: 1,
    });
    expect(result).toEqual({ accepted: false, reason: 'standing-order-not-paused' });
  });

  test('confirm, pause and resume agree with the replay of their facts', () => {
    const draft = createStandingOrderDraft(terms(), 5);
    let ledger: StandingOrderLedger = { version: 'standing-orders-v1', orders: { o1: draft } };
    const confirmed = handleAgentSetStandingOrderCommand({
      command: {
        ...command({ action: 'confirm', orderId: 'o1', expectedRevision: 1 }),
        issuedAt: 10,
      },
      ledger,
      nextSequence: 1,
    });
    expect(confirmed.accepted).toBe(true);
    if (!confirmed.accepted) return;
    ledger = confirmed.next;
    const paused = handleAgentSetStandingOrderCommand({
      command: { ...command({ action: 'pause', orderId: 'o1' }), issuedAt: 20 },
      ledger,
      nextSequence: 2,
    });
    expect(paused.accepted).toBe(true);
    if (!paused.accepted) return;
    ledger = paused.next;
    const resumed = handleAgentSetStandingOrderCommand({
      command: { ...command({ action: 'resume', orderId: 'o1' }), issuedAt: 30 },
      ledger,
      nextSequence: 3,
    });
    expect(resumed.accepted).toBe(true);
    if (!resumed.accepted) return;
    expect(resumed.next.orders.o1).toMatchObject({ status: 'active', confirmedAt: 10 });
    const initial: StandingOrderLedger = {
      version: 'standing-orders-v1',
      orders: { o1: draft },
    };
    const replayed = [...confirmed.events, ...paused.events, ...resumed.events].reduce(
      applyStandingOrderChanged,
      initial,
    );
    expect(replayed.orders.o1).toEqual(resumed.next.orders.o1);
  });
});

describe('served-meal occupancy survives a port rebuild', () => {
  test('a rebuilt calendar sees the seat and the kitchen lane a committed meal holds', () => {
    const served = handleDiningServiceCommand({
      command: {
        id: 'meal-1',
        simulationId: 'sim-1',
        issuedAt: 1_000,
        actorId: 'customer',
        terms: {
          version: 'dining-service-v1',
          orderId: 'meal-1',
          sellerId: 'shop',
          customerId: 'customer',
          chefId: 'chef',
          processId: 'cook',
          outputCommodity: 'Meal',
          quantity: 1,
          unitPrice: 10,
          seatStationId: 'seat-1',
          seatSlot: 0,
          kitchenStationId: 'kitchen-1',
          stoveSlot: 0,
          from: 1_000,
          to: 2_000,
          experience: { hot: true, freshlyMade: true, seated: true },
        },
      },
      port: createInMemoryProcessSessionPort(),
      nextSequence: 1,
    });
    expect(served.accepted).toBe(true);
    if (!served.accepted) return;
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 1_000, tickDurationMs: 1_000 },
      moneySupply: 0,
    });
    const after = applyWorldEvent(projection, served.event);
    const rebuilt = processSessionPortForWorld(after);
    expect(
      rebuilt.request({
        sessionId: 'process-1',
        processId: 'cook',
        stationId: 'seat-1',
        actorId: 'other',
        slot: 0,
        from: 1_500,
        to: 1_800,
      }),
    ).toEqual({ accepted: false, reason: 'station-slot-taken' });
    expect(
      rebuilt.request({
        sessionId: 'process-2',
        processId: 'cook',
        stationId: 'kitchen-1',
        actorId: 'other-chef',
        slot: 0,
        from: 1_500,
        to: 1_800,
      }),
    ).toEqual({ accepted: false, reason: 'station-slot-taken' });
  });
});
