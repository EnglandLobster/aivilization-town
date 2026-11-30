import { expect, it } from 'vitest';
import { decideCommerce } from './aggregate';
import { MARKET_STREET_POLICY } from './marketStreet';
import {
  applyCommerceEvent,
  COMMERCE_POLICY,
  emptyCommerceState,
  type CommerceCommand,
  type CommercePorts,
  type CommerceState,
} from './model';

const ports = (over: Partial<CommercePorts> = {}): CommercePorts => ({
  exists: () => true,
  balance: () => 100,
  stock: () => 10,
  commodityExists: () => true,
  coLocated: () => true,
  placeOfSale: (_a, place) =>
    place === 'kitchen' ? undefined : place === 'shed' ? 'may-not-sell-here' : 'unknown-place',
  isAt: () => true,
  edible: (c) => c === 'Rice',
  ...over,
});
function run(s: CommerceState, actor: string, c: CommerceCommand, p = ports()) {
  const d = decideCommerce(s, actor, 1, c, p, 'tx');
  return d.accepted ? { s: d.events.reduce(applyCommerceEvent, s), d } : { s, d };
}
const publish = (over: Record<string, unknown>) =>
  ({
    type: 'offers.publish',
    id: 'o',
    kind: 'goods',
    commodity: 'Rice',
    description: '饭',
    unitPrice: 2,
    maxQuantity: 3,
    ...over,
  }) as CommerceCommand;

it('a place of sale is one the seller may sell at; on-site goods must be food', () => {
  const s = emptyCommerceState(COMMERCE_POLICY, MARKET_STREET_POLICY);
  expect(run(s, 'a', publish({ placeId: 'shed' })).d).toEqual({
    accepted: false,
    reason: 'may-not-sell-here:shed',
  });
  expect(
    run(s, 'a', publish({ placeId: 'kitchen', commodity: 'Wood', servedOnSite: true })).d,
  ).toMatchObject({ reason: 'served-on-site-goods-must-be-food' });
  const listed = run(s, 'a', publish({ placeId: 'kitchen', servedOnSite: true })).s;
  expect(listed.offers.o).toMatchObject({ placeId: 'kitchen', servedOnSite: true });
  expect(listed.market!.listed).toEqual(['o']);
  const withdrawn = run(listed, 'a', { type: 'offers.withdraw', id: 'o', expectedRevision: 1 }).s;
  expect(withdrawn.market!.listed).toEqual([]);
  expect(withdrawn.market!.sellerOffers.a).toEqual([]);
  // Without the policy, neither field is accepted.
  expect(run(emptyCommerceState(), 'a', publish({ placeId: 'kitchen' })).d).toMatchObject({
    reason: 'market-street-not-enabled',
  });
});

it('reviews: only the buyer of a completed order, once, citing its register line; one reply by the seller; nothing moves', () => {
  let s = emptyCommerceState(COMMERCE_POLICY, MARKET_STREET_POLICY);
  s = run(s, 'a', publish({ kind: 'service', commodity: 'service', deliveryMode: 'remote' })).s;
  const step = (actor: string, type: string, revision: number, content?: string) => {
    const r = run(s, actor, {
      type,
      id: 'x',
      expectedRevision: revision,
      ...(content ? { content } : {}),
    } as CommerceCommand);
    expect(r.d.accepted).toBe(true);
    s = r.s;
  };
  s = run(s, 'b', {
    type: 'orders.create',
    id: 'x',
    offerId: 'o',
    offerRevision: 1,
    quantity: 1,
  }).s;
  step('a', 'orders.accept', 1);
  step('b', 'orders.pay', 2);
  step('a', 'orders.deliver', 3, 'done');
  const line = {
    id: 'commerce-1',
    kind: 'order-completed',
    orderId: 'x',
    buyerId: 'b',
    sellerId: 'a',
  };
  const p = ports({ registerLine: (id) => (id === 'commerce-1' ? line : undefined) });
  const review = (actor: string, extra: Record<string, unknown> = {}) =>
    run(
      s,
      actor,
      {
        type: 'reviews.post',
        orderId: 'x',
        registerLineId: 'commerce-1',
        content: '好',
        ...extra,
      },
      p,
    );
  expect(review('b', { registerLineId: 'commerce-9' }).d).toMatchObject({
    reason: 'order-not-completed-in-the-register',
  });
  expect(review('c').d).toMatchObject({ reason: 'only-the-buyer-of-this-order-may-review-it' });
  step('b', 'orders.confirm', 4);
  expect(review('b', { stars: 0 }).d).toMatchObject({ reason: 'stars-must-be-1-to-5' });
  expect(review('b', { content: ' ' }).d).toMatchObject({
    reason: 'review-text-required-within-limit',
  });
  const posted = review('b', { stars: 2 });
  expect(posted.d).toMatchObject({ accepted: true, transactions: [], stockTransfers: [] });
  s = posted.s;
  expect(review('b').d).toMatchObject({ reason: 'order-already-reviewed' });
  expect(s.market!.bySeller.a).toEqual({ reviews: [1], stars: [0, 1, 0, 0, 0], withoutStars: 0 });
  const reply = (actor: string) =>
    run(s, actor, { type: 'reviews.reply', reviewId: 'review-1', content: '抱歉' }, p);
  expect(reply('b').d).toMatchObject({ reason: 'only-the-seller-may-reply' });
  s = reply('a').s;
  expect(s.market!.reviews['review-1']!.reply).toEqual({ content: '抱歉', at: 1 });
  expect(reply('a').d).toMatchObject({ reason: 'review-already-replied' });
  expect(s.orders.x!.revision).toBe(5);
});
