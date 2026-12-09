import { describe, expect, test } from 'vitest';
import type { StandingOrderTerms } from '../standingOrders';
import {
  assertStandingOrderLedger,
  applyStandingOrderExecution,
  confirmStandingOrder,
  createActiveStandingOrder,
  createStandingOrderDraft,
  createStandingOrderLedger,
  decideStandingOrder,
  setStandingOrderStatus,
  settleStandingOrders,
  standingOrderRemainingBudget,
  type StandingOrderContext,
  type StandingOrderRecord,
} from './executor';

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

const context = (patch: Partial<StandingOrderContext> = {}): StandingOrderContext => ({
  at: 10,
  dayIndex: 1,
  buyerStock: 0,
  sellerOpen: true,
  sellerStock: 10,
  unitPrice: 4,
  ...patch,
});

const active = (patch: Partial<StandingOrderTerms> = {}): StandingOrderRecord =>
  createActiveStandingOrder(terms(patch), 0);

describe('standing order records', () => {
  test('a founding draft never runs and confirmation needs the exact revision', () => {
    const draft = createStandingOrderDraft(terms(), 0);
    expect(draft.status).toBe('draft');
    expect(decideStandingOrder(draft, context())).toEqual({
      kind: 'not-running',
      orderId: 'o1',
      status: 'draft',
    });
    expect(() => confirmStandingOrder(draft, 2, 1)).toThrow('standing-order-revision-conflict');
    const confirmed = confirmStandingOrder(draft, 1, 1);
    expect(confirmed).toMatchObject({ status: 'active', revision: 2, confirmedAt: 1 });
    expect(decideStandingOrder(confirmed, context()).kind).toBe('execute');
  });

  test('pausing and cancelling change only future checkpoints', () => {
    const paused = setStandingOrderStatus(active(), 'paused');
    expect(decideStandingOrder(paused, context())).toEqual({
      kind: 'not-running',
      orderId: 'o1',
      status: 'paused',
    });
    const cancelled = setStandingOrderStatus(paused, 'cancelled');
    expect(decideStandingOrder(cancelled, context())).toMatchObject({
      kind: 'stop',
      reason: 'cancelled',
    });
    expect(() => setStandingOrderStatus(cancelled, 'active')).toThrow(
      'standing-order-already-cancelled',
    );
  });

  test('the ledger refuses an active order without a consent fact and an id mismatch', () => {
    const record = active();
    const ledger = { version: 'standing-orders-v1' as const, orders: { o1: record } };
    expect(() => assertStandingOrderLedger(ledger)).not.toThrow();
    const { confirmedAt: _confirmedAt, ...withoutConsent } = record;
    void _confirmedAt;
    expect(() =>
      assertStandingOrderLedger({
        ...ledger,
        orders: { o1: withoutConsent },
      }),
    ).toThrow('active-without-consent');
    expect(() =>
      assertStandingOrderLedger({
        ...ledger,
        orders: { o2: record },
      }),
    ).toThrow('id-mismatch:o2');
  });
});

describe('standing order trigger and closed-set stops', () => {
  test('no trigger while stock is above the line, execute exactly the target when below', () => {
    expect(decideStandingOrder(active(), context({ buyerStock: 3 }))).toEqual({
      kind: 'no-trigger',
      orderId: 'o1',
    });
    expect(decideStandingOrder(active(), context({ buyerStock: 2 }))).toEqual({
      kind: 'execute',
      orderId: 'o1',
      quantity: 5,
      unitPrice: 4,
      total: 20,
    });
  });

  test('expired is decided before the stock trigger', () => {
    expect(decideStandingOrder(active(), context({ at: 1_000 }))).toMatchObject({
      kind: 'stop',
      reason: 'expired',
    });
  });

  test('seller closed, qualification missing and tool missing each stop', () => {
    expect(decideStandingOrder(active(), context({ sellerOpen: false }))).toMatchObject({
      reason: 'seller-closed',
      detail: 'seller',
    });
    expect(decideStandingOrder(active(), context({ qualificationHeld: false }))).toMatchObject({
      reason: 'qualification-missing',
    });
    expect(decideStandingOrder(active(), context({ toolPresent: false }))).toMatchObject({
      reason: 'tool-missing',
    });
  });

  test('short stock and a price above the ceiling stop instead of buying less or paying more', () => {
    expect(decideStandingOrder(active(), context({ sellerStock: 4 }))).toMatchObject({
      reason: 'out-of-stock',
    });
    expect(decideStandingOrder(active(), context({ unitPrice: 11 }))).toMatchObject({
      reason: 'price-above-limit',
    });
  });

  test('daily and total budgets stop without a partial purchase', () => {
    const daily = { ...active(), spentToday: 90, spentTotal: 90, spentDayIndex: 1 };
    expect(decideStandingOrder(daily, context())).toMatchObject({ reason: 'budget-exhausted' });
    const total = { ...active(), spentToday: 0, spentTotal: 490, spentDayIndex: 1 };
    expect(decideStandingOrder(total, context())).toMatchObject({ reason: 'budget-exhausted' });
    const yesterday = { ...active(), spentToday: 90, spentTotal: 90, spentDayIndex: 0 };
    expect(decideStandingOrder(yesterday, context({ dayIndex: 1 })).kind).toBe('execute');
  });

  test('the remaining budget resets daily but not the lifetime total', () => {
    const record = { ...active(), spentToday: 30, spentTotal: 80, spentDayIndex: 2 };
    expect(standingOrderRemainingBudget(record, context({ dayIndex: 2 }))).toEqual({
      daily: 70,
      total: 420,
    });
    expect(standingOrderRemainingBudget(record, context({ dayIndex: 3 }))).toEqual({
      daily: 100,
      total: 420,
    });
  });

  test('pays exactly the seller price when it is at the written ceiling, never above', () => {
    expect(decideStandingOrder(active(), context({ unitPrice: 10 }))).toEqual({
      kind: 'execute',
      orderId: 'o1',
      quantity: 5,
      unitPrice: 10,
      total: 50,
    });
    expect(decideStandingOrder(active(), context({ unitPrice: 10.01 }))).toMatchObject({
      reason: 'price-above-limit',
    });
  });

  test('only the named seller is ever consulted', () => {
    const seen: string[] = [];
    const settled = settleStandingOrders({
      ledger: { version: 'standing-orders-v1', orders: { o1: active() } },
      contexts: (record) => {
        seen.push(record.terms.sellerId);
        return context({ sellerOpen: false });
      },
    });
    expect(seen).toEqual(['seller']);
    expect(settled.decisions[0]).toMatchObject({ reason: 'seller-closed', detail: 'seller' });
    expect(settled.next.orders.o1?.terms.sellerId).toBe('seller');
  });

  test('an invalid checkpoint is a breach fact, not a silent skip', () => {
    expect(decideStandingOrder(active(), { ...context(), dayIndex: -1 })).toMatchObject({
      kind: 'stop',
      reason: 'breached',
      detail: 'invalid-checkpoint',
    });
  });
});

describe('checkpoint merge', () => {
  test('applies one execution per active order and keeps the named seller', () => {
    const record = active();
    const settled = settleStandingOrders({
      ledger: { version: 'standing-orders-v1', orders: { o1: record } },
      contexts: () => context({ at: 10 }),
    });
    expect(settled.decisions).toEqual([
      { kind: 'execute', orderId: 'o1', quantity: 5, unitPrice: 4, total: 20 },
    ]);
    expect(settled.next.orders.o1).toMatchObject({
      spentToday: 20,
      spentTotal: 20,
      spentDayIndex: 1,
      terms: { sellerId: 'seller' },
      status: 'active',
    });
  });

  test('a closed seller records one stop and moves no spend', () => {
    const settled = settleStandingOrders({
      ledger: { version: 'standing-orders-v1', orders: { o1: active() } },
      contexts: () => context({ sellerOpen: false }),
    });
    expect(settled.decisions).toEqual([
      { kind: 'stop', orderId: 'o1', reason: 'seller-closed', detail: 'seller' },
    ]);
    expect(settled.next.orders.o1?.spentTotal).toBe(0);
  });

  test('decisions run in id order so two ids never race', () => {
    const second = createActiveStandingOrder(terms({ orderId: 'o2' }), 0);
    const settled = settleStandingOrders({
      ledger: {
        version: 'standing-orders-v1',
        orders: { o2: second, o1: active() },
      },
      contexts: () => context(),
    });
    expect(settled.decisions.map((decision) => decision.orderId)).toEqual(['o1', 'o2']);
  });

  test('the execution bookkeeping accumulates and only advances the day bucket', () => {
    const decision = {
      kind: 'execute',
      orderId: 'o1',
      quantity: 5,
      unitPrice: 4,
      total: 20,
    } as const;
    const once = applyStandingOrderExecution(active(), decision, 1);
    const twice = applyStandingOrderExecution(once, decision, 1);
    expect(twice).toMatchObject({ spentToday: 40, spentTotal: 40, spentDayIndex: 1 });
    const nextDay = applyStandingOrderExecution(twice, decision, 2);
    expect(nextDay).toMatchObject({ spentToday: 20, spentTotal: 60, spentDayIndex: 2 });
  });

  test('an empty ledger yields no decisions', () => {
    expect(
      settleStandingOrders({ ledger: createStandingOrderLedger(), contexts: () => context() }),
    ).toEqual({ decisions: [], next: createStandingOrderLedger() });
  });
});
