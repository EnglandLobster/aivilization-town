import {
  COMMERCE_POLICY,
  COUNTER_POLICY,
  ENTERPRISE_SELLERS_POLICY,
  MARKET_STREET_POLICY,
  closeCommerceOfDeceased,
  closeCommerceOfEnterprise,
  emptyCommerceState,
  type CommerceState,
  type Offer,
  type Order,
} from '@aivilization/commerce';
import { expect, test } from 'vitest';
import { createWorldProjection, type WorldProjection } from './projection';
import { shipmentReturned } from './residentLogistics';

/**
 * P1-9 review: a dead buyer's escrow does not go to a seller enterprise that already stopped
 * operating, and a closing enterprise's own counter shelf and open orders settle into its
 * inventory or back to buyers. Scripted domain evidence only (`脚本`).
 */
function state(order: Order, offer: Offer): CommerceState {
  return {
    ...emptyCommerceState(COMMERCE_POLICY, MARKET_STREET_POLICY, undefined, {
      enterpriseSellers: ENTERPRISE_SELLERS_POLICY,
      counter: COUNTER_POLICY,
    }),
    orders: { [order.id]: order },
    offers: { [offer.id]: offer },
  };
}
function offer(): Offer {
  return {
    id: 'counter',
    sellerId: 'publisher',
    sellerAccount: { kind: 'enterprise', id: 'ent' },
    kind: 'goods',
    commodity: 'Apple',
    description: 'counter',
    unitPrice: 10,
    maxQuantity: 10,
    revision: 1,
    active: true,
    at: 0,
    placeId: 'shop',
    counter: true,
    shelf: 2,
  };
}
function order(status: Order['status'], over: Partial<Order> = {}): Order {
  return {
    id: 'o',
    offerId: 'counter',
    offerRevision: 1,
    sellerId: 'publisher',
    sellerAccount: { kind: 'enterprise', id: 'ent' },
    buyerId: 'buyer',
    kind: 'goods',
    commodity: 'Apple',
    terms: 'terms',
    quantity: 2,
    total: 20,
    revision: 1,
    status,
    escrow: 20,
    stockHeld: 0,
    paid: 20,
    refunded: 0,
    delivered: status === 'delivered',
    at: 0,
    statements: [],
    ...over,
  };
}

test('P1-9: a stopped seller enterprise cannot receive a dead buyer’s escrow', () => {
  const s = state(order('delivered'), offer());
  const paidEnterprise = closeCommerceOfDeceased(
    s,
    'buyer',
    10,
    () => false,
    () => true,
  );
  expect(paidEnterprise.cash).toContainEqual({
    to: 'ent',
    amount: 20,
    kind: 'enterprise',
  });
  const refund = closeCommerceOfDeceased(
    s,
    'buyer',
    10,
    () => false,
    () => false,
  );
  expect(refund.cash).toContainEqual({ to: 'buyer', amount: 20 });
  expect(refund.cash.some((m) => m.kind === 'enterprise')).toBe(false);
});

test('P1-9: a closing enterprise settles its open orders and counter shelf first', () => {
  const s = state(order('paid', { stockHeld: 2 }), offer());
  const closure = closeCommerceOfEnterprise(s, 'ent', 10);
  expect(closure.cash).toContainEqual({ to: 'buyer', amount: 20 });
  expect(closure.goods).toContainEqual(
    expect.objectContaining({
      to: 'ent',
      kind: 'enterprise',
      commodity: 'Apple',
      quantity: 2,
    }),
  );
  const changed = closure.events.find((e) => e.type === 'OrderChanged');
  if (changed?.type !== 'OrderChanged') throw Error('no order event');
  expect(changed.order).toMatchObject({ status: 'refunded', escrow: 0, stockHeld: 0 });
  const shelf = closure.events.find((e) => e.type === 'OfferChanged');
  if (shelf?.type !== 'OfferChanged') throw Error('no shelf event');
  expect(shelf.offer).toMatchObject({ active: false, shelf: 0 });
  expect(closure.goods.filter((g) => g.to === 'ent')).toHaveLength(2);
});

test('P1-6: an old snapshot without returnedToSender is derived as a returned personal parcel', () => {
  const base = createWorldProjection({
    agents: [],
    clock: { now: 2_000, tickDurationMs: 1_000 },
  });
  const parcel = {
    id: 'parcel-1',
    revision: 2,
    senderId: 'sender',
    recipientId: 'buyer',
    tier: 'standard',
    commodity: 'Apple',
    quantity: 1,
    originId: 'market',
    destinationId: 'workshop',
    travelSeconds: 100,
    fee: 1,
    termsRevision: 1,
    sentAt: 0,
    arrivesAt: 100,
    holdUntil: 1_000,
    returnsAt: 1_100,
    status: 'collected',
    collectedAt: 1_500,
    collectedBy: 'sender',
  };
  const world = {
    ...base,
    residentLogistics: { parcels: { 'parcel-1': parcel } },
  } as unknown as WorldProjection;
  expect(shipmentReturned(world, 'parcel-1')).toBe(true);
  const enterpriseParcel = {
    ...parcel,
    senderAccount: { kind: 'enterprise', id: 'ent' },
    collectedBy: 'manager',
  };
  expect(
    shipmentReturned(
      {
        ...base,
        residentLogistics: { parcels: { 'parcel-1': enterpriseParcel } },
      } as unknown as WorldProjection,
      'parcel-1',
    ),
  ).toBe(true);
  expect(
    shipmentReturned(
      {
        ...base,
        residentLogistics: {
          parcels: {
            'parcel-1': { ...parcel, collectedAt: 1_050, collectedBy: 'sender' },
          },
        },
      } as unknown as WorldProjection,
      'parcel-1',
    ),
  ).toBe(false);
});

test('P1-9: a dead buyer’s shipped order with a stopped seller is cancelled, not refunded-in-flight', () => {
  const s = state(order('shipped'), offer());
  const closure = closeCommerceOfDeceased(
    s,
    'buyer',
    10,
    () => false,
    () => false,
  );
  const changed = closure.events.find((e) => e.type === 'OrderChanged');
  if (changed?.type !== 'OrderChanged') throw Error('no order event');
  expect(changed.order).toMatchObject({ status: 'cancelled', escrow: 0, stockHeld: 0 });
  expect(closure.cash).toContainEqual({ to: 'buyer', amount: 20 });
});

test('P1-9: a kept-disputed enterprise order with a stopped seller settles to the buyer', () => {
  const s = state(order('disputed', { delivered: false }), offer());
  const closure = closeCommerceOfDeceased(
    s,
    'buyer',
    10,
    () => false,
    () => false,
  );
  const changed = closure.events.find((e) => e.type === 'OrderChanged');
  if (changed?.type !== 'OrderChanged') throw Error('no order event');
  expect(changed.order).toMatchObject({ status: 'settled', escrow: 0 });
  expect(closure.cash).toContainEqual({ to: 'buyer', amount: 20 });
});
