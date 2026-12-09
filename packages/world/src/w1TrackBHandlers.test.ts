import {
  createActiveStandingOrder,
  createStandingOrderDraft,
  createStandingOrderLedger,
  type StandingOrderContext,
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
  type ReportAuthorization,
  type StandingOrderCommand,
} from './index';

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
