import { expect, test } from 'vitest';
import { decideCommerce } from './aggregate';
import { closeCommerceOfDeceased } from './estate';
import {
  applyCommerceEvent,
  emptyCommerceState,
  type CommercePorts,
  type CommerceState,
} from './model';
import { decideOrderShipment, shippedOrderCollected } from './shipping';

const ports = (over: Partial<CommercePorts> = {}): CommercePorts => ({
  exists: () => true,
  balance: () => 1000,
  stock: () => 100,
  coLocated: () => false,
  commodityExists: () => true,
  pickupPoint: (id) => ['market', 'workshop'].includes(id),
  shipmentReturned: () => false,
  ...over,
});
function run(
  s: CommerceState,
  actor: string,
  c: Parameters<typeof decideCommerce>[3],
  p = ports(),
) {
  const d = decideCommerce(s, actor, 10, c, p, 'tx');
  if (!d.accepted) throw Error(d.reason);
  return d.events.reduce(applyCommerceEvent, s);
}
function paidShippedOrder() {
  let s = emptyCommerceState();
  s = run(s, 'seller', {
    type: 'offers.publish',
    id: 'o',
    kind: 'goods',
    deliveryMode: 'shipped',
    commodity: 'Apple',
    description: 'apples by parcel',
    unitPrice: 10,
    maxQuantity: 5,
  });
  s = run(s, 'buyer', {
    type: 'orders.create',
    id: 'x',
    offerId: 'o',
    offerRevision: 1,
    quantity: 3,
    pickupPointId: 'market',
  });
  s = run(s, 'seller', { type: 'orders.accept', id: 'x', expectedRevision: 1 });
  return run(s, 'buyer', { type: 'orders.pay', id: 'x', expectedRevision: 2 });
}

test('shipped delivery needs the parcel network, goods, and a pickup point named by the buyer', () => {
  const s = emptyCommerceState();
  const offer = {
    type: 'offers.publish' as const,
    id: 'o',
    kind: 'goods' as const,
    deliveryMode: 'shipped' as const,
    commodity: 'Apple',
    description: 'apples',
    unitPrice: 10,
    maxQuantity: 5,
  };
  const { pickupPoint: _p, ...off } = ports();
  void _p;
  expect(decideCommerce(s, 'seller', 1, offer, off, 't')).toEqual({
    accepted: false,
    reason: 'logistics-not-enabled',
  });
  expect(decideCommerce(s, 'seller', 1, { ...offer, kind: 'service' }, ports(), 't')).toEqual({
    accepted: false,
    reason: 'invalid-delivery-mode',
  });
  const listed = run(s, 'seller', offer);
  const order = {
    type: 'orders.create' as const,
    id: 'x',
    offerId: 'o',
    offerRevision: 1,
    quantity: 1,
  };
  expect(decideCommerce(listed, 'buyer', 1, order, ports(), 't')).toMatchObject({
    reason: 'shipped-order-needs-pickup-point-id',
  });
  expect(
    decideCommerce(listed, 'buyer', 1, { ...order, pickupPointId: 'moon' }, ports(), 't'),
  ).toMatchObject({ reason: 'not-a-pickup-point:moon' });
});

test('the seller ships a paid order; collection by the buyer delivers it; then the existing flow', () => {
  const s = paidShippedOrder();
  expect(
    decideOrderShipment(s, 'buyer', 11, { id: 'x', expectedRevision: 3, parcelId: 'parcel-1' }),
  ).toMatchObject({ reason: 'only-the-seller-ships' });
  const shipped = decideOrderShipment(s, 'seller', 11, {
    id: 'x',
    expectedRevision: 3,
    parcelId: 'parcel-1',
  });
  if (!shipped.accepted) throw Error(shipped.reason);
  expect(shipped).toMatchObject({ commodity: 'Apple', quantity: 3, destinationId: 'market' });
  expect(shipped.order).toMatchObject({ status: 'shipped', stockHeld: 0, escrow: 30 });
  const t = applyCommerceEvent(s, { type: 'OrderChanged', order: shipped.order });
  // Not cancellable while the parcel can still reach the buyer.
  expect(
    decideCommerce(
      t,
      'buyer',
      12,
      { type: 'orders.cancel', id: 'x', expectedRevision: 4 },
      ports(),
      'c',
    ),
  ).toMatchObject({ reason: 'shipped-order-parcel-still-on-its-way' });
  expect(
    shippedOrderCollected(t.orders.x!, { parcelId: 'parcel-2', by: 'buyer', at: 13 }),
  ).toBeUndefined();
  const delivered = shippedOrderCollected(t.orders.x!, {
    parcelId: 'parcel-1',
    by: 'buyer',
    at: 13,
  })!;
  expect(delivered).toMatchObject({ status: 'delivered', delivered: true, revision: 5 });
  const u = applyCommerceEvent(t, { type: 'OrderChanged', order: delivered });
  const confirmed = run(u, 'buyer', { type: 'orders.confirm', id: 'x', expectedRevision: 5 });
  expect(confirmed.orders.x).toMatchObject({ status: 'completed', escrow: 0 });
});

test('once the parcel went back, either side may cancel: the escrow returns to the buyer', () => {
  const s = paidShippedOrder();
  const shipped = decideOrderShipment(s, 'seller', 11, {
    id: 'x',
    expectedRevision: 3,
    parcelId: 'p',
  });
  if (!shipped.accepted) throw Error(shipped.reason);
  const t = applyCommerceEvent(s, { type: 'OrderChanged', order: shipped.order });
  const d = decideCommerce(
    t,
    'seller',
    99,
    { type: 'orders.cancel', id: 'x', expectedRevision: 4 },
    ports({ shipmentReturned: () => true }),
    'c',
  );
  if (!d.accepted) throw Error(d.reason);
  expect(d.events[0]).toMatchObject({ order: { status: 'cancelled', escrow: 0, refunded: 30 } });
  expect(d.stockTransfers).toEqual([]);
  expect(d.transactions[0]!.entries.find((e) => e.amount > 0)!.account.accountId).toBe(
    'agent:buyer',
  );
});

test('estate of a party to a shipped order: a dead seller performed, a dead buyer did not', () => {
  const s = paidShippedOrder();
  const shipped = decideOrderShipment(s, 'seller', 11, {
    id: 'x',
    expectedRevision: 3,
    parcelId: 'p',
  });
  if (!shipped.accepted) throw Error(shipped.reason);
  const t = applyCommerceEvent(s, { type: 'OrderChanged', order: shipped.order });
  const alive = () => true;
  expect(closeCommerceOfDeceased(t, 'seller', 20, alive)).toMatchObject({
    cash: [{ to: 'seller', amount: 30 }],
    goods: [],
    events: [{ order: { status: 'settled', escrow: 0 } }],
  });
  expect(closeCommerceOfDeceased(t, 'buyer', 20, alive)).toMatchObject({
    cash: [{ to: 'buyer', amount: 30 }],
    goods: [],
    events: [{ order: { status: 'cancelled', escrow: 0, refunded: 30 } }],
  });
});
