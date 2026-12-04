import { expect, test } from 'vitest';
import type { AccountingTransaction } from '@aivilization/economy';
import { decideCommerce } from './aggregate';
import {
  applyCommerceEvent,
  commerceEscrowBalance,
  emptyCommerceState,
  enableOrderSettlement,
  ORDER_SETTLEMENT_POLICY,
  type CommerceCommand,
  type CommercePorts,
  type CommerceState,
} from './model';
import {
  nextOrderConfirmationDue,
  orderConfirmationDueAt,
  settleExpiredDeliveredOrders,
} from './orderSettlement';
import { decideOrderShipment, shippedOrderCollected } from './shipping';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ports = (over: Partial<CommercePorts> = {}): CommercePorts => ({
  exists: () => true,
  balance: () => 1000,
  stock: () => 100,
  coLocated: () => true,
  commodityExists: () => true,
  pickupPoint: (id) => id === 'market',
  shipmentReturned: () => false,
  ...over,
});
function run(s: CommerceState, actor: string, at: number, c: CommerceCommand, p = ports()) {
  const d = decideCommerce(s, actor, at, c, p, `tx-${at}`);
  if (!d.accepted) throw Error(d.reason);
  return d.events.reduce(applyCommerceEvent, s);
}
const v2 = () => emptyCommerceState(undefined, undefined, ORDER_SETTLEMENT_POLICY);
/** An in-person order of 3 apples at 10, paid and handed over at `deliveredAt`. */
function delivered(
  s: CommerceState,
  id = 'x',
  deliveredAt = 100,
  offer: Partial<Extract<CommerceCommand, { type: 'offers.publish' }>> = {},
) {
  s = run(s, 'seller', 1, {
    type: 'offers.publish',
    id: `offer-${id}`,
    kind: 'goods',
    deliveryMode: 'in-person',
    commodity: 'Apple',
    description: 'apples',
    unitPrice: 10,
    maxQuantity: 5,
    ...offer,
  });
  s = run(s, 'buyer', 2, {
    type: 'orders.create',
    id,
    offerId: `offer-${id}`,
    offerRevision: 1,
    quantity: 3,
  });
  s = run(s, 'seller', 3, { type: 'orders.accept', id, expectedRevision: 1 });
  s = run(s, 'buyer', 4, { type: 'orders.pay', id, expectedRevision: 2 });
  return run(s, 'seller', deliveredAt, {
    type: 'orders.deliver',
    id,
    expectedRevision: 3,
    content: 'handed over',
  });
}
/** Money each account gains, summed over transactions. */
function moved(transactions: readonly AccountingTransaction[]) {
  const net: Record<string, number> = {};
  for (const t of transactions)
    for (const e of t.entries) {
      const key = e.account.accountId;
      net[key] = (net[key] ?? 0) + e.amount;
    }
  return net;
}

test('v1 reproduces the black hole: a delivered order the buyer ignores holds its escrow forever', () => {
  const s = delivered(emptyCommerceState());
  expect(s.orders.x).toMatchObject({ status: 'delivered', escrow: 30 });
  expect(s.orders.x).not.toHaveProperty('deliveredAt');
  expect(s.orders.x).not.toHaveProperty('confirmationTimeoutMs');
  expect(nextOrderConfirmationDue(s)).toBeUndefined();
  expect(
    settleExpiredDeliveredOrders(s, 365 * DAY, { hasOpenCase: () => false, transactionId: 't' }),
  ).toBeUndefined();
});

test('v2: no release before the window; a pending court case holds it; then the seller is paid', () => {
  const s = delivered(v2());
  expect(s.orders.x).toMatchObject({
    status: 'delivered',
    deliveredAt: 100,
    confirmationTimeoutMs: DAY,
  });
  expect(orderConfirmationDueAt(s, s.orders.x!)).toBe(100 + DAY);
  expect(nextOrderConfirmationDue(s)).toBe(100 + DAY);
  const none = { hasOpenCase: () => false, transactionId: 'auto' };
  expect(settleExpiredDeliveredOrders(s, 100 + DAY - 1, none)).toBeUndefined();
  expect(
    settleExpiredDeliveredOrders(s, 100 + 30 * DAY, {
      hasOpenCase: (id) => id === 'x',
      transactionId: 'auto',
    }),
  ).toBeUndefined();
  const r = settleExpiredDeliveredOrders(s, 100 + DAY, none)!;
  expect(r.orderIds).toEqual(['x']);
  expect(r.stockTransfers).toEqual([]);
  expect(moved(r.transactions)).toEqual({
    'public-service:resident-commerce': -30,
    'agent:seller': 30,
  });
  const after = r.events.reduce(applyCommerceEvent, s);
  expect(after.orders.x).toMatchObject({ status: 'completed', escrow: 0, revision: 5 });
  expect(after.orders.x?.statements.at(-1)).toMatchObject({
    authorId: 'order-settlement-v2',
    kind: 'auto-confirmed',
    at: 100 + DAY,
  });
  // Accounting is conserved: what escrow lost is exactly what the seller gained.
  expect(commerceEscrowBalance(s) - commerceEscrowBalance(after)).toBe(30);
  expect(nextOrderConfirmationDue(after)).toBeUndefined();
  expect(settleExpiredDeliveredOrders(after, 100 + 2 * DAY, none)).toBeUndefined();
});

test('v2: a disputed order is not confirmed; orders settle in due order with the seller window', () => {
  let s = delivered(v2(), 'a', 100, { confirmationTimeoutMs: 2 * HOUR });
  s = delivered(s, 'b', 50);
  s = delivered(s, 'c', 10, { confirmationTimeoutMs: HOUR });
  s = run(s, 'buyer', 200, {
    type: 'orders.dispute',
    id: 'b',
    expectedRevision: 4,
    content: 'rotten',
  });
  const r = settleExpiredDeliveredOrders(s, 365 * DAY, {
    hasOpenCase: () => false,
    transactionId: 'auto',
  })!;
  expect(r.orderIds).toEqual(['c', 'a']);
  const after = r.events.reduce(applyCommerceEvent, s);
  expect(after.orders.b?.status).toBe('disputed');
  expect(commerceEscrowBalance(s) - commerceEscrowBalance(after)).toBe(60);
  expect(moved(r.transactions)['agent:seller']).toBe(60);
});

test('v2: the window is the seller’s within bounds, and only once v2 is enabled', () => {
  const offer: CommerceCommand = {
    type: 'offers.publish',
    id: 'o',
    kind: 'service',
    deliveryMode: 'remote',
    commodity: 'lesson',
    description: 'a lesson',
    unitPrice: 5,
    maxQuantity: 1,
    confirmationTimeoutMs: 2 * DAY,
  };
  expect(decideCommerce(emptyCommerceState(), 'seller', 1, offer, ports(), 't')).toEqual({
    accepted: false,
    reason: 'order-settlement-v2-not-enabled',
  });
  for (const bad of [HOUR - 1, 8 * DAY, 1.5 * HOUR + 0.5])
    expect(
      decideCommerce(v2(), 'seller', 1, { ...offer, confirmationTimeoutMs: bad }, ports(), 't'),
    ).toEqual({ accepted: false, reason: 'invalid-confirmation-timeout:3600000-604800000' });
  expect(run(v2(), 'seller', 1, offer).offers.o?.confirmationTimeoutMs).toBe(2 * DAY);
  // An existing town opts in; orders made before keep no window of their own and use the default.
  const old = delivered(emptyCommerceState());
  const enabled = enableOrderSettlement(old);
  expect(() => enableOrderSettlement(enabled)).toThrow('order-settlement-already-enabled');
  expect(orderConfirmationDueAt(enabled, enabled.orders.x!)).toBe(100 + DAY);
});

test('v2: goods default to shipped where parcels run; a shipped order’s window runs from collection', () => {
  const goods: CommerceCommand = {
    type: 'offers.publish',
    id: 'o',
    kind: 'goods',
    commodity: 'Apple',
    description: 'apples',
    unitPrice: 10,
    maxQuantity: 5,
  };
  expect(run(v2(), 'seller', 1, goods).offers.o?.deliveryMode).toBe('shipped');
  expect(run(emptyCommerceState(), 'seller', 1, goods).offers.o).not.toHaveProperty('deliveryMode');
  const { pickupPoint: _p, ...noParcels } = ports();
  void _p;
  expect(run(v2(), 'seller', 1, goods, noParcels).offers.o).not.toHaveProperty('deliveryMode');
  expect(
    run(v2(), 'seller', 1, { ...goods, deliveryMode: 'in-person' }).offers.o?.deliveryMode,
  ).toBe('in-person');

  let s = run(v2(), 'seller', 1, goods);
  s = run(s, 'buyer', 2, {
    type: 'orders.create',
    id: 'x',
    offerId: 'o',
    offerRevision: 1,
    quantity: 2,
    pickupPointId: 'market',
  });
  s = run(s, 'seller', 3, { type: 'orders.accept', id: 'x', expectedRevision: 1 });
  s = run(s, 'buyer', 4, { type: 'orders.pay', id: 'x', expectedRevision: 2 });
  const shipped = decideOrderShipment(s, 'seller', 5, {
    id: 'x',
    expectedRevision: 3,
    parcelId: 'p',
  });
  if (!shipped.accepted) throw Error(shipped.reason);
  const collected = shippedOrderCollected(shipped.order, { parcelId: 'p', by: 'buyer', at: 500 })!;
  expect(collected).toMatchObject({ status: 'delivered', deliveredAt: 500 });
  s = { ...s, orders: { ...s.orders, x: collected } };
  expect(nextOrderConfirmationDue(s)).toBe(500 + DAY);
});

test('v2: an in-person hand-over that cannot happen says how it could (v1 refusal unchanged)', () => {
  const paid = (s: CommerceState, kind: 'goods' | 'service') => {
    s = run(s, 'seller', 1, {
      type: 'offers.publish',
      id: 'o',
      kind,
      deliveryMode: 'in-person',
      commodity: 'Apple',
      description: 'apples',
      unitPrice: 10,
      maxQuantity: 5,
    });
    s = run(s, 'buyer', 2, {
      type: 'orders.create',
      id: 'x',
      offerId: 'o',
      offerRevision: 1,
      quantity: 1,
    });
    s = run(s, 'seller', 3, { type: 'orders.accept', id: 'x', expectedRevision: 1 });
    return run(s, 'buyer', 4, { type: 'orders.pay', id: 'x', expectedRevision: 2 });
  };
  const deliver: CommerceCommand = {
    type: 'orders.deliver',
    id: 'x',
    expectedRevision: 3,
    content: 'here',
  };
  const apart = ports({ coLocated: () => false });
  expect(
    decideCommerce(paid(emptyCommerceState(), 'goods'), 'seller', 5, deliver, apart, 't'),
  ).toEqual({
    accepted: false,
    reason: 'participants-must-be-idle-and-colocated',
  });
  expect(decideCommerce(paid(v2(), 'goods'), 'seller', 5, deliver, apart, 't')).toMatchObject({
    accepted: false,
    reason: 'participants-must-be-idle-and-colocated',
    guidance: { code: 'in-person-delivery-unavailable', suggestedDeliveryModes: ['shipped'] },
  });
  expect(decideCommerce(paid(v2(), 'service'), 'seller', 5, deliver, apart, 't')).toMatchObject({
    guidance: { suggestedDeliveryModes: ['remote'] },
  });
});
